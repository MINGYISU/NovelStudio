import { extractNoteIds, NOTE_MARK } from './author-notes.ts';
import { ANCHOR_MARK, extractAnchorIds } from './foreshadow-anchors.ts';
import type { ContentDoc, ContentMark, ContentNode } from './schemas/content.ts';

/**
 * Offsets into a section's plain text, and rewording one passage of it (CLI-03, CLI-04). Offsets are
 * UTF-16 code units into exactly the text `docToPlainText` produces.
 */

const SCENE_BREAK = '* * *';
const BLOCK_GAP = '\n\n';
export const PASSAGE_CONTEXT_CHARS = 40;

export interface PassageBlock {
  start: number;
  end: number;
  /** The paragraph or heading; null for a scene break, whose text is not stored. */
  node: ContentNode | null;
}

export interface Projection {
  text: string;
  blocks: PassageBlock[];
}

const inlineText = (node: ContentNode): string => {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(inlineText).join('');
};

export function projectDoc(doc: ContentNode): Projection {
  const blocks: PassageBlock[] = [];
  const texts: string[] = [];
  let offset = 0;
  const add = (text: string, node: ContentNode | null) => {
    if (texts.length > 0) offset += BLOCK_GAP.length;
    blocks.push({ start: offset, end: offset + text.length, node });
    texts.push(text);
    offset += text.length;
  };
  const visit = (node: ContentNode): void => {
    switch (node.type) {
      case 'horizontalRule':
        add(SCENE_BREAK, null);
        break;
      case 'image':
        break;
      case 'doc':
      case 'blockquote':
        node.content?.forEach(visit);
        break;
      default: {
        const text = inlineText(node);
        if (text.trim() !== '') add(text, node);
      }
    }
  };
  visit(doc);
  return { text: texts.join(BLOCK_GAP), blocks };
}

/** Neighbouring text with the same formatting and anchors; a line break ends a run. */
interface Run {
  /** Offsets within the block. */
  start: number;
  end: number;
  /** Children of the block that make up the run. */
  first: number;
  last: number;
  marks: ContentMark[];
  text: string;
}

function runsOf(block: ContentNode): Run[] {
  const runs: Run[] = [];
  let offset = 0;
  let open: (Run & { key: string }) | null = null;
  (block.content ?? []).forEach((child, index) => {
    const text = inlineText(child);
    if (child.type !== 'text') {
      open = null;
    } else {
      const marks = child.marks ?? [];
      const key = JSON.stringify(marks);
      if (open && open.key === key) {
        open.end += text.length;
        open.last = index;
        open.text += text;
      } else {
        open = {
          key,
          marks,
          text,
          start: offset,
          end: offset + text.length,
          first: index,
          last: index,
        };
        runs.push(open);
      }
    }
    offset += text.length;
  });
  return runs;
}

const runContaining = (runs: readonly Run[], start: number, end: number): Run | undefined =>
  runs.find((run) => start >= run.start && end <= run.end);

export interface PassageMatch {
  start: number;
  end: number;
  match: string;
  before: string;
  after: string;
  /** True when the match can be reworded: it lies within one formatting run. */
  editable: boolean;
}

/** Every match inside one paragraph or heading, as in find-in-section (ED-08). */
export function searchPassages(
  doc: ContentNode,
  query: string,
  caseSensitive: boolean,
): PassageMatch[] {
  if (query === '') return [];
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    caseSensitive ? 'gu' : 'giu',
  );
  const matches: PassageMatch[] = [];
  const projection = projectDoc(doc);
  for (const block of projection.blocks) {
    if (!block.node) continue;
    const text = projection.text.slice(block.start, block.end);
    const runs = runsOf(block.node);
    for (const found of text.matchAll(pattern)) {
      const from = found.index;
      const to = from + found[0].length;
      matches.push({
        start: block.start + from,
        end: block.start + to,
        match: found[0],
        before: text.slice(Math.max(0, from - PASSAGE_CONTEXT_CHARS), from),
        after: text.slice(to, to + PASSAGE_CONTEXT_CHARS),
        editable: runContaining(runs, from, to) !== undefined,
      });
    }
  }
  return matches;
}

export interface PassageEdit {
  start: number;
  end: number;
  /** The text the caller believes is at that range. */
  expect: string;
  replacement: string;
}

export type PassageRefusal =
  /** The range is empty, outside the text or cuts a character in half. */
  | 'range'
  /** The text at the range is not the expected text. */
  | 'mismatch'
  /** The range spans formatting, a line break, two paragraphs or a scene break. */
  | 'span'
  /** The replacement holds a line break or another control character. */
  | 'control'
  /** Nothing would be left to carry a passage note or foreshadowing anchor. */
  | 'anchor';

export type PassageResult = { ok: true; doc: ContentDoc } | { ok: false; reason: PassageRefusal };

const splitsCharacter = (text: string, offset: number): boolean =>
  /[\uD800-\uDBFF]/.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(offset));

/** True when removing this run would remove the last text of one of its anchors. */
function lastAnchor(doc: ContentNode, run: Run): boolean {
  const remaining = (id: string, type: string): boolean => {
    let count = 0;
    const visit = (node: ContentNode): void => {
      if (node.marks?.some((m) => m.type === type && Object.values(m.attrs ?? {}).includes(id))) {
        count += 1;
      }
      node.content?.forEach(visit);
    };
    visit(doc);
    return count > run.last - run.first + 1;
  };
  const self: ContentNode = { type: 'text', text: run.text, marks: run.marks };
  return (
    [...extractNoteIds(self)].some((id) => !remaining(id, NOTE_MARK)) ||
    [...extractAnchorIds(self)].some((id) => !remaining(id, ANCHOR_MARK))
  );
}

function replaceNode(node: ContentNode, target: ContentNode, next: ContentNode): ContentNode {
  if (node === target) return next;
  if (!node.content) return node;
  return { ...node, content: node.content.map((child) => replaceNode(child, target, next)) };
}

/**
 * Rewords text inside one formatting run. Everything else, including marks, anchors, images and
 * the paragraphs around it, is left exactly as it was.
 */
export function replacePassage(doc: ContentDoc, edit: PassageEdit): PassageResult {
  const { start, end, expect, replacement } = edit;
  const refuse = (reason: PassageRefusal): PassageResult => ({ ok: false, reason });
  const projection = projectDoc(doc);
  if (start < 0 || end <= start || end > projection.text.length) return refuse('range');
  if (splitsCharacter(projection.text, start) || splitsCharacter(projection.text, end)) {
    return refuse('range');
  }
  if (projection.text.slice(start, end) !== expect) return refuse('mismatch');
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029]/.test(replacement)) {
    return refuse('control');
  }
  const block = projection.blocks.find((b) => b.node && start >= b.start && end <= b.end);
  if (!block?.node) return refuse('span');
  const from = start - block.start;
  const to = end - block.start;
  const run = runContaining(runsOf(block.node), from, to);
  if (!run) return refuse('span');

  const text = run.text.slice(0, from - run.start) + replacement + run.text.slice(to - run.start);
  if (text === '' && lastAnchor(doc, run)) return refuse('anchor');

  const children = [...(block.node.content ?? [])];
  const written: ContentNode[] =
    text === ''
      ? []
      : [{ type: 'text', text, ...(run.marks.length > 0 ? { marks: run.marks } : {}) }];
  children.splice(run.first, run.last - run.first + 1, ...written);
  return {
    ok: true,
    doc: replaceNode(doc, block.node, { ...block.node, content: children }) as ContentDoc,
  };
}

/** Positions a node takes in the editor document: text its length, a leaf one, others two more. */
function nodeSize(node: ContentNode): number {
  if (node.type === 'text') return (node.text ?? '').length;
  if (node.type === 'hardBreak' || node.type === 'horizontalRule' || node.type === 'image')
    return 1;
  return (node.content ?? []).reduce((sum, child) => sum + nodeSize(child), 2);
}

/** Where the content of `target` starts, counting from the start of the document. */
function contentStart(doc: ContentNode, target: ContentNode): number | null {
  let pos = 0;
  for (const child of doc.content ?? []) {
    if (child === target) return pos + 1;
    const inside = contentStart(child, target);
    if (inside !== null) return pos + 1 + inside;
    pos += nodeSize(child);
  }
  return null;
}

/**
 * Editor positions for a range of the plain text, so that what search found can be shown (CLI-05).
 * Null unless the range is whole characters within one paragraph or heading.
 */
export function passagePositions(
  doc: ContentNode,
  start: number,
  end: number,
): { from: number; to: number } | null {
  const projection = projectDoc(doc);
  if (start < 0 || end <= start || end > projection.text.length) return null;
  if (splitsCharacter(projection.text, start) || splitsCharacter(projection.text, end)) return null;
  const block = projection.blocks.find((b) => b.node && start >= b.start && end <= b.end);
  if (!block?.node) return null;
  const base = contentStart(doc, block.node);
  if (base === null) return null;
  return { from: base + start - block.start, to: base + end - block.start };
}
