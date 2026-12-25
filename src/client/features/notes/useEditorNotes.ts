import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import type { EditorView } from '@tiptap/pm/view';
import { useEffect, useState } from 'react';
import { normalizeContent } from '../../../shared/content-normalize.ts';
import type { ContentDoc } from '../../../shared/schemas/content.ts';
import type { Note } from '../../../shared/schemas/note.ts';
import {
  createNote,
  deleteNote,
  notesKey,
  reattachNote,
  transferNotes,
  useNotes,
} from '../../api/notes.ts';
import { apiErrorMessage, t } from '../../i18n/index.ts';
import { useWorkspaceStore } from '../../stores/workspace.ts';
import type { SectionSaver } from '../editor/autosave.ts';
import { saverRegistry } from '../editor/save-registry.ts';
import { useNoteBridge } from './note-bridge.ts';
import { noteClipboardProps, type ClipboardContext } from './note-clipboard.ts';
import {
  addNoteMark,
  liveNotesKey,
  noteIdsIn,
  noteRange,
  removeNoteMarks,
  type LiveNotes,
} from './note-marks.ts';

const contentOf = (editor: Editor): ContentDoc => normalizeContent(editor.getJSON() as ContentDoc);

const notifyError = (message: string) =>
  useWorkspaceStore.getState().notify({ tone: 'error', message });

function putNote(client: QueryClient, note: Note): void {
  client.setQueryData<Note[]>(notesKey(note.nodeId), (notes) =>
    notes?.some((n) => n.id === note.id)
      ? notes.map((n) => (n.id === note.id ? note : n))
      : [...(notes ?? []), note],
  );
}

/** NOTE-05: after a cut and paste between sections, save both texts, then move the notes. */
async function moveNotes(
  client: QueryClient,
  view: EditorView,
  saver: SectionSaver,
  fromNodeId: string,
  notes: { id: string; noteRev: number }[],
): Promise<void> {
  try {
    const source = saverRegistry.get(fromNodeId);
    await source?.flush();
    await saver.flush();
    if ((source && source.state !== 'saved') || saver.state !== 'saved') {
      throw new Error(t('notes.transfer.unsaved'));
    }
    await transferNotes(saver.nodeId, { fromNodeId, notes });
  } catch (error) {
    // The pasted text stays; the notes stay where they were, so their marks here mean nothing.
    if (!view.isDestroyed) {
      const tr = view.state.tr;
      notes.forEach((n) => removeNoteMarks(tr, n.id));
      view.dispatch(tr);
    }
    notifyError(t('notes.transfer.failed', { reason: apiErrorMessage(error) }));
  } finally {
    void client.invalidateQueries({ queryKey: notesKey(fromNodeId) });
    void client.invalidateQueries({ queryKey: notesKey(saver.nodeId) });
  }
}

/** The editor props that handle notes on copy, cut, paste and drag. Stable for one editor. */
export function useNoteClipboard(bookId: string, saver: SectionSaver) {
  const client = useQueryClient();
  const [props] = useState(() => {
    const context: ClipboardContext = {
      bookId,
      nodeId: saver.nodeId,
      noteRevs: () =>
        new Map(
          (client.getQueryData<Note[]>(notesKey(saver.nodeId)) ?? [])
            .filter((n) => n.deletedAt === null)
            .map((n) => [n.id, n.rev]),
        ),
      moveHere: (view, from, notes) => void moveNotes(client, view, saver, from, notes),
      omitted: () =>
        useWorkspaceStore.getState().notify({ tone: 'info', message: t('notes.paste.omitted') }),
    };
    return noteClipboardProps(context);
  });
  return props;
}

/**
 * Connects the open editor to its notes: underlines, the panel's actions and new notes. Returns the
 * function the new-note dialog saves through.
 */
export function useEditorNotes(editor: Editor | null, saver: SectionSaver, live: LiveNotes) {
  const client = useQueryClient();
  const { nodeId } = saver;
  const notes = useNotes(nodeId);

  useEffect(() => {
    live.replace(new Set((notes.data ?? []).filter((n) => n.deletedAt === null).map((n) => n.id)));
    if (editor && !editor.isDestroyed) {
      editor.view.dispatch(editor.state.tr.setMeta(liveNotesKey, true));
    }
  }, [editor, notes.data, live]);

  useEffect(() => {
    if (!editor) return;
    const publish = () => {
      const order = noteIdsIn(editor.state.doc);
      const previous = useNoteBridge.getState().order;
      useNoteBridge.setState({
        order: order.join() === previous.join() ? previous : order,
        hasSelection: !editor.state.selection.empty,
      });
    };

    const reattach = async (note: Note) => {
      const { from, to } = editor.state.selection;
      if (editor.state.doc.textBetween(from, to, ' ').trim() === '') return;
      try {
        const result = await saver.commit(
          () => {
            editor.view.dispatch(addNoteMark(editor.state.tr, editor.schema, note.id, from, to));
            return contentOf(editor);
          },
          (content, rev) => reattachNote(note.id, { noteRev: note.rev, content, rev }),
        );
        putNote(client, result.note);
      } catch (error) {
        if (!editor.isDestroyed) {
          editor.view.dispatch(removeNoteMarks(editor.state.tr, note.id));
        }
        notifyError(t('notes.reattach.failed', { reason: apiErrorMessage(error) }));
        void client.invalidateQueries({ queryKey: notesKey(nodeId) });
      }
    };

    const remove = async (note: Note) => {
      try {
        const result = await saver.commit(
          () => contentOf(editor),
          (content, rev) => deleteNote(note.id, { noteRev: note.rev, content, rev }),
        );
        putNote(client, result.note);
        // The server already dropped the marks; drop them here so the next save does not differ.
        if (!editor.isDestroyed) {
          editor.view.dispatch(removeNoteMarks(editor.state.tr, note.id));
        }
      } catch (error) {
        notifyError(t('notes.delete.failed', { reason: apiErrorMessage(error) }));
        void client.invalidateQueries({ queryKey: notesKey(nodeId) });
      }
    };

    const api = {
      nodeId,
      jumpTo: (noteId: string) => {
        const range = noteRange(editor.state.doc, noteId);
        if (range) editor.chain().focus().setTextSelection(range).scrollIntoView().run();
      },
      reattach,
      remove,
    };
    useNoteBridge.setState({ editor: api });
    publish();
    editor.on('transaction', publish);
    return () => {
      editor.off('transaction', publish);
      if (useNoteBridge.getState().editor === api) {
        useNoteBridge.setState({ editor: null, order: [], hasSelection: false });
      }
    };
  }, [editor, saver, nodeId, client]);

  /** Creates a note on `from`..`to`; throws, leaving the text as it was, when it cannot (NOTE-06). */
  return async (body: string, from: number, to: number): Promise<void> => {
    if (!editor) return;
    const noteId = crypto.randomUUID();
    try {
      const result = await saver.commit(
        () => {
          editor.view.dispatch(addNoteMark(editor.state.tr, editor.schema, noteId, from, to));
          return contentOf(editor);
        },
        (content, rev) => createNote(nodeId, { noteId, body, content, rev }),
      );
      putNote(client, result.note);
    } catch (error) {
      if (!editor.isDestroyed) editor.view.dispatch(removeNoteMarks(editor.state.tr, noteId));
      throw error;
    }
  };
}
