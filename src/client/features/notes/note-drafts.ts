import { create } from 'zustand';

/** Note text that the server does not have yet. It outlives the editor and the panel (ED-12). */
export interface NoteDraft {
  nodeId: string;
  /** null while the note does not exist yet. */
  noteId: string | null;
  body: string;
  /** The stored text the draft started from ('' for a new note). */
  base: string;
  noteRev: number;
}

export const draftKey = (nodeId: string, noteId: string | null): string =>
  noteId ?? `new:${nodeId}`;

interface DraftState {
  drafts: Readonly<Record<string, NoteDraft>>;
  put: (draft: NoteDraft) => void;
  discard: (key: string) => void;
}

export const useNoteDrafts = create<DraftState>((set) => ({
  drafts: {},
  put: (draft) =>
    set((s) => ({ drafts: { ...s.drafts, [draftKey(draft.nodeId, draft.noteId)]: draft } })),
  discard: (key) =>
    set((s) => ({
      drafts: Object.fromEntries(Object.entries(s.drafts).filter(([k]) => k !== key)),
    })),
}));

export const isUnsavedDraft = (draft: NoteDraft): boolean =>
  draft.body.trim() !== '' && draft.body !== draft.base;

export const hasNoteDrafts = (): boolean =>
  Object.values(useNoteDrafts.getState().drafts).some(isUnsavedDraft);
