import type { Slice } from '@tiptap/pm/model';
import { Slice as PmSlice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { filterNoteMarks, noteIdsIn } from './note-marks.ts';

/**
 * NOTE-04, NOTE-05. The clipboard only ever holds prose. A cut of annotated text also carries a
 * random token; what it stands for stays in this page's memory and can be used once, in the same
 * book. Nothing a pasted document says can name a note.
 */
export const TRANSFER_TYPE = 'application/x-novelstudio-transfer';
const TRANSFER_MS = 10 * 60 * 1000;

interface Transfer {
  token: string;
  bookId: string;
  nodeId: string;
  /** The cut passage with its note marks, as JSON: each editor has its own schema. */
  slice: unknown;
  notes: { id: string; noteRev: number }[];
  expires: number;
}

let pending: Transfer | null = null;

export interface ClipboardContext {
  bookId: string;
  nodeId: string;
  /** Revisions of the section's notes that are not deleted. */
  noteRevs: () => ReadonlyMap<string, number>;
  /** Notes were pasted here from another section and have to move with their passage. */
  moveHere: (view: EditorView, fromNodeId: string, notes: Transfer['notes']) => void;
  omitted: () => void;
}

function handleCut(view: EditorView, event: ClipboardEvent, context: ClipboardContext): boolean {
  pending = null;
  const { selection } = view.state;
  const data = event.clipboardData;
  if (selection.empty || !data || !view.editable) return false;
  const slice = selection.content();
  const revs = context.noteRevs();
  // A note moves only when its whole passage leaves; otherwise it stays with what remains.
  const remaining = new Set(noteIdsIn(view.state.tr.deleteSelection().doc));
  const moving = noteIdsIn(slice.content).filter((id) => revs.has(id) && !remaining.has(id));
  if (moving.length === 0) return false;

  const { dom, text } = view.serializeForClipboard(slice);
  const token = crypto.randomUUID();
  data.clearData();
  data.setData('text/html', dom.innerHTML);
  data.setData('text/plain', text);
  data.setData(TRANSFER_TYPE, token);
  event.preventDefault();
  pending = {
    token,
    bookId: context.bookId,
    nodeId: context.nodeId,
    slice: filterNoteMarks(slice, (id) => moving.includes(id)).toJSON(),
    notes: moving.map((id) => ({ id, noteRev: revs.get(id)! })),
    expires: Date.now() + TRANSFER_MS,
  };
  view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
  return true;
}

function handlePaste(view: EditorView, event: ClipboardEvent, context: ClipboardContext): boolean {
  const token = event.clipboardData?.getData(TRANSFER_TYPE);
  if (!token) return false;
  const transfer = pending;
  if (
    !transfer ||
    transfer.token !== token ||
    transfer.bookId !== context.bookId ||
    transfer.expires < Date.now()
  ) {
    context.omitted();
    return false;
  }
  pending = null;
  // Undo may have brought the passage back; a note is never anchored twice by a paste.
  const here = new Set(noteIdsIn(view.state.doc));
  const slice = filterNoteMarks(
    PmSlice.fromJSON(view.state.schema, transfer.slice),
    (id) => !here.has(id),
  );
  view.dispatch(
    view.state.tr
      .replaceSelection(slice)
      .scrollIntoView()
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste'),
  );
  const arrived = transfer.notes.filter((n) => !here.has(n.id));
  if (transfer.nodeId !== context.nodeId && arrived.length > 0)
    context.moveHere(view, transfer.nodeId, arrived);
  return true;
}

/** Dragging text inside the editor moves it with its notes; the dragged copy itself has none. */
function handleDrop(view: EditorView, event: DragEvent, moved: boolean): boolean {
  const { selection } = view.state;
  if (!moved || selection.empty) return false;
  const slice = selection.content();
  if (noteIdsIn(slice.content).length === 0) return false;
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!found || (found.pos >= selection.from && found.pos <= selection.to)) return false;
  const at = dropPoint(view.state.doc, found.pos, slice) ?? found.pos;
  const tr = view.state.tr.deleteSelection();
  const to = tr.mapping.map(at);
  tr.replaceRange(to, to, slice);
  // Like any other drop, the moved words stay selected.
  let end = to;
  tr.mapping.maps.at(-1)!.forEach((_from, _to, _newFrom, newTo) => (end = newTo));
  tr.setSelection(TextSelection.between(tr.doc.resolve(to), tr.doc.resolve(end)));
  view.focus();
  view.dispatch(tr.setMeta('uiEvent', 'drop'));
  return true;
}

/** The editor props that keep notes out of every public clipboard format. */
export function noteClipboardProps(context: ClipboardContext) {
  return {
    transformCopied: (slice: Slice) => filterNoteMarks(slice, () => false),
    transformPasted: (slice: Slice) => filterNoteMarks(slice, () => false),
    handlePaste: (view: EditorView, event: ClipboardEvent) => handlePaste(view, event, context),
    handleDrop: (view: EditorView, event: DragEvent, _slice: Slice, moved: boolean) =>
      handleDrop(view, event, moved),
    handleDOMEvents: {
      cut: (view: EditorView, event: Event) => handleCut(view, event as ClipboardEvent, context),
      copy: () => {
        pending = null;
        return false;
      },
    },
  };
}
