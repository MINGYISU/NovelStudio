import type { Editor } from '@tiptap/react';
import type { SectionSaver } from '../editor/autosave.ts';

export interface OpenEditor {
  editor: Editor;
  saver: SectionSaver;
}

/** The section editors on screen, so a passage can be shown in one. */
const editors = new Map<string, OpenEditor>();

export function registerOpenEditor(nodeId: string, open: OpenEditor): () => void {
  editors.set(nodeId, open);
  return () => {
    if (editors.get(nodeId) === open) editors.delete(nodeId);
  };
}

export const openEditor = (nodeId: string): OpenEditor | undefined => editors.get(nodeId);
