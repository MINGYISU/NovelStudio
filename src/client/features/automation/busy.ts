import type { Affected } from '../../../shared/schemas/automation.ts';
import { entryHold, synopsisHold, titleHold } from './unsaved-registry.ts';

export interface WindowWork {
  /** The section's text has changes that are not saved, are being saved, or could not be. */
  sectionUnsaved(nodeId: string): boolean;
  noteDraft(nodeId: string): boolean;
  titleDraft(nodeId: string): boolean;
  held(key: string): boolean;
  /** A move, rename or other tree change of this window has not come back yet. */
  treeBusy(bookId: string): boolean;
  /** An input method is composing, so what is typed is not in any draft yet. */
  composing(): boolean;
}

/** True when this window has unsaved work on what is about to be changed (CLI-07). */
export function isBusy(affected: Affected, work: WindowWork): boolean {
  const { bookId, text, titles, entries, tree } = affected;
  if (text.length + titles.length + entries.length > 0 && work.composing()) return true;
  if (tree && work.treeBusy(bookId)) return true;
  return (
    text.some((id) => work.sectionUnsaved(id) || work.noteDraft(id)) ||
    titles.some(
      (id) => work.titleDraft(id) || work.held(titleHold(id)) || work.held(synopsisHold(id)),
    ) ||
    entries.some((id) => work.held(entryHold(id)))
  );
}
