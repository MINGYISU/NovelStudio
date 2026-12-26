import type { QueryClient } from '@tanstack/react-query';
import type { Affected, Change, ServerMessage } from '../../../shared/schemas/automation.ts';
import type { CodexData } from '../../../shared/schemas/codex.ts';
import { codexKey } from '../../api/codex.ts';
import { snapshotsKey } from '../../api/content.ts';
import { threadsKey } from '../../api/foreshadows.ts';
import { treeKey } from '../../api/nodes.ts';
import { notesKey } from '../../api/notes.ts';
import { WINDOW_ID } from '../../stores/window-control.ts';
import { saverRegistry } from '../editor/save-registry.ts';
import { useTitleDrafts } from '../manuscript/title-edit.ts';
import { isUnsavedDraft, useNoteDrafts } from '../notes/note-drafts.ts';
import { isBusy, type WindowWork } from './busy.ts';
import { useGuardStore } from './guard-store.ts';
import { createScreen, describeWindow } from './screen.ts';
import { entryHold, isHeld } from './unsaved-registry.ts';
import { createActionRunner } from './window-actions.ts';
import { apiRequest } from '../../api/http.ts';

/** A held window lets go by itself after this long, in case the release never arrives. */
export const GUARD_EXPIRY_MS = 10_000;

export function sectionUnsaved(nodeId: string): boolean {
  const saver = saverRegistry.get(nodeId);
  return !!saver && (saver.state !== 'saved' || saver.unsavedContent() !== null);
}

/** Forgets the loaded copy of a section so it is read again; unsaved text is never dropped. */
export function reopenSection(nodeId: string): void {
  if (sectionUnsaved(nodeId)) return;
  saverRegistry.drop(nodeId);
  useGuardStore.getState().reload(nodeId);
}

function trackComposition(): () => boolean {
  let composing = false;
  if (typeof document !== 'undefined') {
    document.addEventListener('compositionstart', () => (composing = true), true);
    document.addEventListener('compositionend', () => (composing = false), true);
  }
  return () => composing;
}

const codexEntries = (client: QueryClient) =>
  new Map(
    client
      .getQueriesData<CodexData>({ queryKey: ['codex'] })
      .flatMap(([, data]) => data?.entries ?? [])
      .map((e) => [e.id, e.updatedAt]),
  );

/**
 * What one window does when something outside the app is about to change, or has changed, a book,
 * or asks to be shown something.
 */
export function createWindowAgent(client: QueryClient) {
  const composing = trackComposition();
  const work: WindowWork = {
    sectionUnsaved,
    noteDraft: (nodeId) =>
      Object.values(useNoteDrafts.getState().drafts).some(
        (d) => d.nodeId === nodeId && isUnsavedDraft(d),
      ),
    titleDraft: (nodeId) => nodeId in useTitleDrafts.getState().drafts,
    held: isHeld,
    treeBusy: (bookId) => client.isMutating({ mutationKey: ['tree-write', bookId] }) > 0,
    composing,
  };
  // Changes are applied in the order they arrive, and a release only after them.
  let queue: Promise<void> = Promise.resolve();
  const then = (step: () => void | Promise<void>) => {
    queue = queue.then(step).catch((error: unknown) => console.error(error));
  };

  async function refreshCodex(changed: readonly string[]): Promise<void> {
    // A cached list that is not on screen would be shown once before it refreshes, and an entry
    // editor keeps what it was first given.
    client.removeQueries({ queryKey: ['codex'], type: 'inactive' });
    await client.invalidateQueries({ queryKey: ['codex'] });
    for (const id of changed) {
      if (!isHeld(entryHold(id))) useGuardStore.getState().reload(id);
    }
  }

  async function apply({ bookId, sections, entries }: Change): Promise<void> {
    void client.invalidateQueries({ queryKey: ['books'] });
    if (!bookId) return;
    void client.invalidateQueries({ queryKey: treeKey(bookId) });
    void client.invalidateQueries({ queryKey: threadsKey(bookId) });
    for (const id of sections) {
      reopenSection(id);
      for (const key of [snapshotsKey(id), notesKey(id), ['section-text', id]]) {
        void client.invalidateQueries({ queryKey: key });
      }
    }
    if (entries.length > 0) await refreshCodex(entries);
    else void client.invalidateQueries({ queryKey: codexKey(bookId) });
  }

  const act = createActionRunner({
    windowId: WINDOW_ID,
    screen: createScreen(client, composing, reopenSection),
    report: (result) => {
      // A lost report leaves the command line not knowing, which it says.
      void apiRequest('/api/server/automation/results', { method: 'POST', json: result }).catch(
        (error: unknown) => console.error(error),
      );
    },
  });

  return {
    describe: describeWindow,
    check(requestId: string, affected: Affected) {
      if (isBusy(affected, work)) return 'busy' as const;
      useGuardStore.getState().hold(requestId, affected);
      setTimeout(() => useGuardStore.getState().release(requestId), GUARD_EXPIRY_MS);
      return 'ok' as const;
    },
    receive(message: Extract<ServerMessage, { type: 'release' | 'changed' | 'act' }>): void {
      if (message.type === 'act') {
        // After the changes already announced, without holding up those still to come.
        void queue.then(() => act(message));
      } else if (message.type === 'release') {
        then(() => useGuardStore.getState().release(message.requestId));
      } else {
        then(() => apply(message.change));
      }
    },
    /** After a reconnect: read again whatever may have changed meanwhile, keeping drafts. */
    resync(): void {
      then(async () => {
        useGuardStore.getState().releaseAll();
        // Maps keep their newest state in the cache and are never refetched.
        void client.invalidateQueries({
          predicate: (q) => q.queryKey[0] !== 'maps' && q.queryKey[0] !== 'codex',
        });
        const before = codexEntries(client);
        await refreshCodex([]);
        const changed = [...codexEntries(client)].filter(
          ([id, at]) => before.has(id) && before.get(id) !== at,
        );
        for (const [id] of changed) {
          if (!isHeld(entryHold(id))) useGuardStore.getState().reload(id);
        }
        useGuardStore.getState().resynced();
      });
    },
  };
}
export type WindowAgent = ReturnType<typeof createWindowAgent>;
