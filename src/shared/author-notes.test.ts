import { describe, expect, it } from 'vitest';
import {
  codePointLength,
  extractNoteIds,
  noteExcerpt,
  remapNoteIds,
  stripNotes,
} from './author-notes.ts';
import { contentSchema, type ContentDoc, type ContentMark } from './schemas/content.ts';
import { noteBodySchema } from './schemas/note.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const note = (noteId: string): ContentMark => ({ type: 'authorNoteAnchor', attrs: { noteId } });

const doc: ContentDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'one ' },
        { type: 'text', text: 'two ', marks: [note(A)] },
        { type: 'text', text: 'three', marks: [note(A), note(B), { type: 'bold' }] },
      ],
    },
    {
      type: 'blockquote',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '第四', marks: [note(A)] }] }],
    },
  ],
};

describe('passage note marks', () => {
  it('lists each anchored id once, in passage order', () => {
    expect([...extractNoteIds(doc)]).toEqual([A, B]);
  });

  it('takes the excerpt from the marked text, one line per block, including overlaps', () => {
    expect(noteExcerpt(doc, A)).toBe('two three\n第四');
    expect(noteExcerpt(doc, B)).toBe('three');
  });

  it('keeps only the first 500 code points of an excerpt, never half a character', () => {
    const long: ContentDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '𠮷'.repeat(600), marks: [note(A)] }],
        },
      ],
    };
    expect(noteExcerpt(long, A)).toBe('𠮷'.repeat(500));
  });

  it('strips some or all note marks and leaves text and other formatting', () => {
    expect([...extractNoteIds(stripNotes(doc, new Set([A])))]).toEqual([B]);
    const bare = stripNotes(doc);
    expect(extractNoteIds(bare).size).toBe(0);
    expect(JSON.stringify(bare)).toContain('"type":"bold"');
    expect(extractNoteIds(doc).size).toBe(2);
  });

  it('remaps known ids and keeps unknown ones', () => {
    const C = '33333333-3333-4333-8333-333333333333';
    const next = remapNoteIds(doc, (id) => (id === A ? C : undefined));
    expect([...extractNoteIds(next)]).toEqual([C, B]);
  });

  it('accepts a mark holding only a UUID', () => {
    expect(contentSchema.safeParse(doc).success).toBe(true);
    const bad = (attrs: Record<string, unknown>) =>
      contentSchema.safeParse({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'x', marks: [{ type: 'authorNoteAnchor', attrs }] }],
          },
        ],
      }).success;
    expect(bad({ noteId: 'nope' })).toBe(false);
    expect(bad({ noteId: A, body: 'leak' })).toBe(false);
  });
});

describe('note body limits (NOTE-01)', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(codePointLength('a𠮷🙂')).toBe(3);
    expect(noteBodySchema.safeParse('𠮷'.repeat(10_000)).success).toBe(true);
    expect(noteBodySchema.safeParse('𠮷'.repeat(10_001)).success).toBe(false);
  });

  it('refuses empty and whitespace-only text and never trims', () => {
    expect(noteBodySchema.safeParse('').success).toBe(false);
    expect(noteBodySchema.safeParse(' \n　').success).toBe(false);
    expect(noteBodySchema.parse('  kept  ')).toBe('  kept  ');
  });
});
