import { create } from 'zustand';

export interface TitleKey {
  key: string;
  isComposing: boolean;
  keyCode: number;
}

/**
 * What a key does in the inline title field. While an input method is composing (Chinese input),
 * Enter and Escape belong to it. Safari reports the confirming Enter after composition has ended,
 * recognisable only by key code 229.
 */
export function titleKeyAction(event: TitleKey): 'save' | 'cancel' | null {
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === 'Enter') return 'save';
  if (event.key === 'Escape') return 'cancel';
  return null;
}

interface TitleDraft {
  /** The title the section had when the draft was typed. */
  base: string;
  value: string;
}

interface TitleDraftState {
  drafts: Readonly<Record<string, TitleDraft>>;
  keep: (nodeId: string, base: string, value: string) => void;
  discard: (nodeId: string) => void;
}

/** Titles whose save failed, kept until the writer retries or gives up (TREE-13). */
export const useTitleDrafts = create<TitleDraftState>((set) => ({
  drafts: {},
  keep: (nodeId, base, value) =>
    set((state) => ({ drafts: { ...state.drafts, [nodeId]: { base, value } } })),
  discard: (nodeId) =>
    set((state) => ({
      drafts: Object.fromEntries(Object.entries(state.drafts).filter(([id]) => id !== nodeId)),
    })),
}));

/** What the field starts with: the unsaved draft, unless the title has changed since. */
export function initialTitle(
  drafts: TitleDraftState['drafts'],
  nodeId: string,
  title: string,
): string {
  const draft = drafts[nodeId];
  return draft && draft.base === title ? draft.value : title;
}
