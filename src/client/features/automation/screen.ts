import type { QueryClient } from '@tanstack/react-query';
import { passagePositions, projectDoc } from '../../../shared/passage.ts';
import type { ContentDoc } from '../../../shared/schemas/content.ts';
import type { WindowCommand, WindowState } from '../../../shared/schemas/window-control.ts';
import { useControlStore, WINDOW_ID } from '../../stores/window-control.ts';
import { useWorkspaceStore } from '../../stores/workspace.ts';
import { showHighlight } from '../editor/highlight-extension.ts';
import { saverRegistry } from '../editor/save-registry.ts';
import { hasUnsavedWork } from '../editor/unsaved-work.ts';
import { useTitleDrafts } from '../manuscript/title-edit.ts';
import { mapSavers } from '../maps/map-saver.ts';
import { hasNoteDrafts } from '../notes/note-drafts.ts';
import { useGuardStore } from './guard-store.ts';
import { describePath } from './location.ts';
import { openEditor } from './open-editors.ts';
import { goTo } from './router.ts';
import { anyHeld } from './unsaved-registry.ts';
import type { Screen } from './window-actions.ts';

type TextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Many fields keep what is typed until they lose focus, and moving away would drop it. So a focused
 * field whose text changed counts as work in progress, unless it is marked `data-safe-to-leave`
 * because its draft is watched elsewhere or is nothing to lose.
 */
function trackFieldEdits(): () => boolean {
  let field: TextField | null = null;
  let before = '';
  if (typeof document !== 'undefined') {
    document.addEventListener('focusin', ({ target }) => {
      if (target === field) return;
      const holdsText =
        (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
        target.dataset.safeToLeave === undefined;
      field = holdsText ? target : null;
      before = field?.value ?? '';
    });
    // Leaving the field commits it; leaving the window does not count as leaving the field.
    document.addEventListener('focusout', ({ relatedTarget }) => {
      if (relatedTarget === null && document.hasFocus()) field = null;
    });
  }
  return () => !!field && document.activeElement === field && field.value !== before;
}

/** Resolves with what `look` finds, or null at the deadline. Also works in a background tab. */
function waitFor<T>(look: () => T | null | undefined, deadline: number): Promise<T | null> {
  return new Promise((resolve) => {
    const done = (found: T | null) => {
      observer.disconnect();
      clearInterval(timer);
      resolve(found);
    };
    const check = () => {
      const found = look();
      if (found) done(found);
      else if (Date.now() >= deadline) done(null);
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    const timer = setInterval(check, 100);
    check();
  });
}

const here = () => describePath(window.location.pathname);

const workspace = (bookId: string, view: string, extra = '') =>
  document.querySelector(`[data-book="${CSS.escape(bookId)}"][data-view="${view}"]${extra}`);

function readyEditor(sectionId: string) {
  const open = openEditor(sectionId);
  return open && !open.editor.isDestroyed && open.editor.view.dom.isConnected ? open : null;
}

async function showSection(bookId: string, sectionId: string, deadline: number) {
  const place = here();
  if (place.bookId !== bookId || place.sectionId !== sectionId) {
    goTo(`/book/${bookId}/manuscript/${sectionId}`);
  }
  return waitFor(() => (workspace(bookId, 'manuscript') ? readyEditor(sectionId) : null), deadline);
}

async function show(command: WindowCommand, deadline: number, reopen: (id: string) => void) {
  switch (command.type) {
    case 'open': {
      const { bookId } = command;
      if (here().bookId !== bookId || here().page !== 'manuscript') {
        goTo(`/book/${bookId}/manuscript`);
      }
      return (await waitFor(() => workspace(bookId, 'manuscript'), deadline))
        ? 'done'
        : 'not_shown';
    }
    case 'navigate':
      return (await showSection(command.bookId, command.sectionId, deadline))
        ? 'done'
        : 'not_shown';
    case 'highlight': {
      const { bookId, sectionId, rev, start, end, text } = command;
      let open = await showSection(bookId, sectionId, deadline);
      if (open && open.saver.rev < rev) {
        // This window still shows an older copy.
        reopen(sectionId);
        open = await waitFor(() => {
          const next = readyEditor(sectionId);
          return next && next.saver.rev >= rev ? next : null;
        }, deadline);
      }
      if (!open) return 'not_shown';
      if (open.saver.rev !== rev) return 'stale';
      if (open.saver.state !== 'saved') return 'busy';
      const doc = open.editor.getJSON() as ContentDoc;
      const range = passagePositions(doc, start, end);
      if (!range || projectDoc(doc).text.slice(start, end) !== text) return 'stale';
      showHighlight(open.editor, range.from, range.to);
      return open.editor.view.dom.querySelector('.cli-highlight') ? 'done' : 'not_shown';
    }
    case 'view': {
      const { bookId } = here();
      if (!bookId) return 'wrong_view';
      const { view } = command;
      const { lastMapByBook, setFocusMode } = useWorkspaceStore.getState();
      // Focus mode has no view tabs; it belongs to the manuscript.
      if (view !== 'manuscript') setFocusMode(false);
      if (here().page !== view) {
        const map = view === 'maps' ? lastMapByBook[bookId] : undefined;
        goTo(`/book/${bookId}/${view}${map ? `/${map}` : ''}`);
      }
      return (await waitFor(() => workspace(bookId, view), deadline)) ? 'done' : 'not_shown';
    }
    case 'focus': {
      const { bookId, page } = here();
      if (!bookId || page !== 'manuscript') return 'wrong_view';
      useWorkspaceStore.getState().setFocusMode(command.on);
      const state = `[data-focus="${command.on ? 'on' : 'off'}"]`;
      return (await waitFor(() => workspace(bookId, 'manuscript', state), deadline))
        ? 'done'
        : 'not_shown';
    }
  }
}

export function createScreen(
  client: QueryClient,
  composing: () => boolean,
  reopen: (sectionId: string) => void,
): Screen {
  const editingField = trackFieldEdits();
  return {
    enabled: () => useControlStore.getState().enabled,
    busy: () =>
      composing() ||
      editingField() ||
      document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null ||
      Object.keys(useTitleDrafts.getState().drafts).length > 0 ||
      anyHeld() ||
      hasNoteDrafts() ||
      client.isMutating() > 0 ||
      // A change from the command line is still being made.
      Object.keys(useGuardStore.getState().guards).length > 0,
    async save(deadline) {
      await Promise.race([
        Promise.all([saverRegistry.flushAll(), ...mapSavers().map((saver) => saver.flush())]),
        new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now()))),
      ]);
      return !hasUnsavedWork(saverRegistry.all(), mapSavers(), hasNoteDrafts());
    },
    show: (command, deadline) => show(command, deadline, reopen),
    visible: () => document.visibilityState === 'visible',
  };
}

/** What this window tells the command line about itself; without control, only that it exists. */
export function describeWindow(): WindowState {
  if (!useControlStore.getState().enabled) return { windowId: WINDOW_ID, control: false };
  const place = here();
  return {
    windowId: WINDOW_ID,
    control: true,
    ...place,
    focusMode: place.page === 'manuscript' && useWorkspaceStore.getState().focusMode,
    visible: document.visibilityState === 'visible',
    focused: document.hasFocus(),
  };
}
