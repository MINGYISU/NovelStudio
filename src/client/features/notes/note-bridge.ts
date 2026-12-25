import { create } from 'zustand';
import type { Note } from '../../../shared/schemas/note.ts';

/** What the open editor can do for the note panel. */
export interface NoteEditor {
  nodeId: string;
  /** Selects and shows the note's passage. */
  jumpTo(noteId: string): void;
  /** Anchors a missing note to the selected text. */
  reattach(note: Note): Promise<void>;
  remove(note: Note): Promise<void>;
}

interface NoteBridgeState {
  editor: NoteEditor | null;
  /** Ids of the notes anchored in the open text, in passage order. */
  order: readonly string[];
  hasSelection: boolean;
  /** True while the new-note dialog is open. */
  composing: boolean;
}

/** Links the right panel to the editor; both show the same section. */
export const useNoteBridge = create<NoteBridgeState>(() => ({
  editor: null,
  order: [],
  hasSelection: false,
  composing: false,
}));
