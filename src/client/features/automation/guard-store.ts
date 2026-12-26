import { create } from 'zustand';
import type { Affected } from '../../../shared/schemas/automation.ts';

interface GuardState {
  /** Writes from outside the app that are in progress, by request id. */
  guards: Readonly<Record<string, Affected>>;
  /** Bumped when a section or codex entry was changed from outside and must be read again. */
  reloads: Readonly<Record<string, number>>;
  /** Bumped after a reconnect, when changes may have been missed. */
  resyncs: number;
  hold: (requestId: string, affected: Affected) => void;
  release: (requestId: string) => void;
  releaseAll: () => void;
  reload: (id: string) => void;
  resynced: () => void;
}

export const useGuardStore = create<GuardState>((set) => ({
  guards: {},
  reloads: {},
  resyncs: 0,
  hold: (requestId, affected) => set((s) => ({ guards: { ...s.guards, [requestId]: affected } })),
  release: (requestId) =>
    set((s) => ({
      guards: Object.fromEntries(Object.entries(s.guards).filter(([id]) => id !== requestId)),
    })),
  releaseAll: () => set({ guards: {} }),
  reload: (id) => set((s) => ({ reloads: { ...s.reloads, [id]: (s.reloads[id] ?? 0) + 1 } })),
  resynced: () => set((s) => ({ resyncs: s.resyncs + 1 })),
}));

type Part = 'text' | 'titles' | 'entries';

const holds = (guards: GuardState['guards'], part: Part, id: string): boolean =>
  Object.values(guards).some((g) => g[part].includes(id));

/** True while a write from outside is changing this; the field stays read-only meanwhile. */
export const useGuarded = (part: Part, id: string): boolean =>
  useGuardStore((s) => holds(s.guards, part, id));

export function whenTextReleased(nodeId: string): Promise<void> {
  if (!holds(useGuardStore.getState().guards, 'text', nodeId)) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useGuardStore.subscribe((state) => {
      if (holds(state.guards, 'text', nodeId)) return;
      stop();
      resolve();
    });
  });
}
