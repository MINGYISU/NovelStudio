import { Mark, mergeAttributes } from '@tiptap/react';
import type { Mark as PmMark, Node as PmNode, Schema } from '@tiptap/pm/model';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isNoteId, NOTE_ATTRIBUTE, NOTE_MARK } from '../../../shared/author-notes.ts';

/** Ids of the notes that still exist; only their text is underlined. Read on every render. */
export class LiveNotes {
  private ids: ReadonlySet<string> = new Set();

  has(id: string): boolean {
    return this.ids.has(id);
  }

  replace(ids: ReadonlySet<string>): void {
    this.ids = ids;
  }
}

export const liveNotesKey = new PluginKey('authorNotes');

const noteIdOf = (mark: PmMark): string | null =>
  mark.type.name === NOTE_MARK ? String(mark.attrs.noteId) : null;

/**
 * NOTE-02: the place of one private note. Only the note's id is stored in the text. Passages can
 * overlap, and typing at the edge of one does not extend it.
 */
export function createNoteMark(live: LiveNotes) {
  return Mark.create({
    name: NOTE_MARK,
    inclusive: false,
    excludes: '',

    addAttributes() {
      return {
        noteId: {
          default: null,
          parseHTML: (el) => el.getAttribute(NOTE_ATTRIBUTE),
          renderHTML: (attrs) =>
            typeof attrs.noteId === 'string' ? { [NOTE_ATTRIBUTE]: attrs.noteId } : {},
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: `span[${NOTE_ATTRIBUTE}]`,
          getAttrs: (el) => (isNoteId(el.getAttribute(NOTE_ATTRIBUTE)) ? null : false),
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      return ['span', mergeAttributes(HTMLAttributes), 0];
    },

    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: liveNotesKey,
          props: {
            decorations: (state) => {
              const found: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (!node.isText) return;
                if (node.marks.some((m) => live.has(noteIdOf(m) ?? ''))) {
                  found.push(
                    Decoration.inline(pos, pos + node.nodeSize, { class: 'author-note-text' }),
                  );
                }
              });
              return DecorationSet.create(state.doc, found);
            },
          },
        }),
      ];
    },
  });
}

/** Note ids anchored in a document or fragment, each once, in passage order. */
export function noteIdsIn(content: PmNode | Fragment): string[] {
  const ids = new Set<string>();
  content.descendants((node) => {
    for (const mark of node.marks) {
      const id = noteIdOf(mark);
      if (id !== null) ids.add(id);
    }
  });
  return [...ids];
}

/** The first stretch of text that carries the note. */
export function noteRange(doc: PmNode, noteId: string): { from: number; to: number } | null {
  let range: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (!node.marks.some((m) => noteIdOf(m) === noteId)) return;
    if (!range) range = { from: pos, to: pos + node.nodeSize };
    else if (range.to === pos) range.to = pos + node.nodeSize;
  });
  return range;
}

/** Adds the anchor of one note. Not an undo step: notes are removed in the note panel. */
export function addNoteMark(
  tr: Transaction,
  schema: Schema,
  noteId: string,
  from: number,
  to: number,
): Transaction {
  return tr
    .addMark(from, to, schema.marks[NOTE_MARK]!.create({ noteId }))
    .setMeta('addToHistory', false);
}

export function removeNoteMarks(tr: Transaction, noteId: string): Transaction {
  tr.doc.descendants((node, pos) => {
    for (const mark of node.marks) {
      if (noteIdOf(mark) === noteId) tr.removeMark(pos, pos + node.nodeSize, mark);
    }
  });
  return tr.setMeta('addToHistory', false);
}

/** A copy of the slice keeping only the note marks `keep` accepts. */
export function filterNoteMarks(slice: Slice, keep: (noteId: string) => boolean): Slice {
  const map = (fragment: Fragment): Fragment => {
    const nodes: PmNode[] = [];
    fragment.forEach((node) => {
      const marks = node.marks.filter((m) => {
        const id = noteIdOf(m);
        return id === null || keep(id);
      });
      const copy = node.isText ? node : node.copy(map(node.content));
      nodes.push(copy.mark(marks));
    });
    return Fragment.fromArray(nodes);
  };
  return new Slice(map(slice.content), slice.openStart, slice.openEnd);
}
