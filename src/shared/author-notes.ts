import type { ContentMark, ContentNode } from './schemas/content.ts';

/** The content mark of a private passage note (NOTE-02). It holds the note's id and nothing else. */
export const NOTE_MARK = 'authorNoteAnchor';
/** The attribute the mark has in the editor's DOM. It never reaches a public clipboard format. */
export const NOTE_ATTRIBUTE = 'data-author-note';

export const NOTE_BODY_MAX = 10_000;
export const NOTE_EXCERPT_MAX = 500;
/** Earlier states kept per note (NOTE-07). */
export const NOTE_REVISIONS_PER_NOTE = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isNoteId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/** Length in Unicode code points, the unit of the note limits (NOTE-01). */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

function noteIdOf(mark: ContentMark): string | null {
  const id = mark.attrs?.noteId;
  return mark.type === NOTE_MARK && typeof id === 'string' ? id : null;
}

/** Every note id anchored somewhere in the document, each once, in passage order. */
export function extractNoteIds(doc: ContentNode): Set<string> {
  const ids = new Set<string>();
  const visit = (node: ContentNode): void => {
    for (const mark of node.marks ?? []) {
      const id = noteIdOf(mark);
      if (id !== null) ids.add(id);
    }
    node.content?.forEach(visit);
  };
  visit(doc);
  return ids;
}

function mapMarks(node: ContentNode, fn: (mark: ContentMark) => ContentMark | null): ContentNode {
  const result: ContentNode = { ...node };
  if (node.marks) {
    const marks = node.marks.flatMap((m) => {
      const next = fn(m);
      return next === null ? [] : [next];
    });
    if (marks.length > 0) result.marks = marks;
    else delete result.marks;
  }
  if (node.content) result.content = node.content.map((child) => mapMarks(child, fn));
  return result;
}

/** A copy without note marks: all of them, or only those of `ids`. Text and formatting stay. */
export function stripNotes<T extends ContentNode>(doc: T, ids?: ReadonlySet<string>): T {
  return mapMarks(doc, (mark) => {
    const id = noteIdOf(mark);
    return id !== null && (!ids || ids.has(id)) ? null : mark;
  }) as T;
}

/** A copy with every note id passed through `remap`; ids it does not know are kept. */
export function remapNoteIds<T extends ContentNode>(
  doc: T,
  remap: (id: string) => string | undefined,
): T {
  return mapMarks(doc, (mark) => {
    const id = noteIdOf(mark);
    if (id === null) return mark;
    return { ...mark, attrs: { ...mark.attrs, noteId: remap(id) ?? id } };
  }) as T;
}

/** The first 500 code points of the passage a note is anchored to; blocks are joined by newlines. */
export function noteExcerpt(doc: ContentNode, noteId: string): string {
  const blocks: string[] = [];
  const visit = (node: ContentNode): void => {
    let text = '';
    for (const child of node.content ?? []) {
      if (child.type === 'text' && child.marks?.some((m) => noteIdOf(m) === noteId))
        text += child.text ?? '';
      else if (child.content) visit(child);
    }
    if (text !== '') blocks.push(text);
  };
  visit(doc);
  return Array.from(blocks.join('\n')).slice(0, NOTE_EXCERPT_MAX).join('');
}
