import { Schema } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { docToPlainText } from './prosemirror-text.ts';
import { passagePositions, projectDoc, replacePassage, searchPassages } from './passage.ts';
import type { ContentDoc } from './schemas/content.ts';
import { contentSchema } from './schemas/content.ts';

const NOTE = '2b0b0f5e-8f57-4f0e-9d0e-0f8f4b0a1c11';
const italic = { type: 'italic' };
const note = { type: 'authorNoteAnchor', attrs: { noteId: NOTE } };
const text = (value: string, ...marks: object[]) => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 ? { marks } : {}),
});
const paragraph = (...content: object[]) => ({ type: 'paragraph', content });
const doc = (...content: object[]): ContentDoc => contentSchema.parse({ type: 'doc', content });

const door = doc(
  paragraph(text('She opened the '), text('old', italic), text(' door and stepped outside.')),
);

/** The range of the first occurrence, as `search` would report it. */
function at(source: ContentDoc, value: string) {
  const start = projectDoc(source).text.indexOf(value);
  expect(start).toBeGreaterThanOrEqual(0);
  return { start, end: start + value.length, expect: value };
}

const reword = (source: ContentDoc, from: string, to: string) =>
  replacePassage(source, { ...at(source, from), replacement: to });

describe('the text a section is read and searched as (CLI-02)', () => {
  it('is the same text the app copies and counts', () => {
    const mixed = doc(
      { type: 'heading', attrs: { level: 2 }, content: [text('一章')] },
      paragraph(text('line'), { type: 'hardBreak' }, text('break')),
      { type: 'horizontalRule' },
      paragraph(),
      paragraph(text('item 😀')),
      { type: 'blockquote', content: [paragraph(text('quoted'))] },
      { type: 'image', attrs: { assetId: NOTE, size: 'medium', caption: 'a map' } },
    );
    expect(projectDoc(mixed).text).toBe(docToPlainText(mixed));
  });

  it('reports each match with its context and whether it can be reworded', () => {
    const [match] = searchPassages(door, 'OLD', false);
    expect(match).toMatchObject({ start: 15, end: 18, match: 'old', editable: true });
    expect(match!.before).toBe('She opened the ');
    expect(match!.after).toBe(' door and stepped outside.');
    expect(searchPassages(door, 'OLD', true)).toEqual([]);
    expect(searchPassages(door, 'the old', false)[0]!.editable).toBe(false);
  });
});

describe('rewording a passage (CLI-04)', () => {
  it('changes plain text and leaves the formatting around it', () => {
    const result = reword(door, 'stepped outside', 'ran out');
    expect(result.ok && docToPlainText(result.doc)).toBe('She opened the old door and ran out.');
    expect(result.ok && result.doc.content![0]!.content![1]).toEqual(text('old', italic));
  });

  it('keeps the formatting of the run it changes', () => {
    const result = reword(door, 'old', 'heavy');
    expect(result.ok && result.doc.content![0]!.content![1]).toEqual(text('heavy', italic));
  });

  it('refuses a range that mixes formatting, crosses a break or covers a scene break', () => {
    expect(reword(door, 'the old', 'the gate')).toEqual({ ok: false, reason: 'span' });
    const two = doc(paragraph(text('one')), paragraph(text('two')));
    expect(reword(two, 'one\n\ntwo', 'x')).toEqual({ ok: false, reason: 'span' });
    const broken = doc(paragraph(text('one'), { type: 'hardBreak' }, text('two')));
    expect(reword(broken, 'one\ntwo', 'x')).toEqual({ ok: false, reason: 'span' });
    const scene = doc(paragraph(text('a')), { type: 'horizontalRule' }, paragraph(text('b')));
    expect(reword(scene, '* * *', 'x')).toEqual({ ok: false, reason: 'span' });
  });

  it('adds no paragraphs or control characters', () => {
    for (const to of ['ran\nout', 'ran\u0000out', 'ran\u2028out']) {
      expect(reword(door, 'stepped outside', to)).toEqual({ ok: false, reason: 'control' });
    }
  });

  it('refuses text that is not what was expected, or a range outside the text', () => {
    const range = at(door, 'old');
    expect(replacePassage(door, { ...range, expect: 'new', replacement: 'x' })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(replacePassage(door, { ...range, end: 999, replacement: 'x' })).toEqual({
      ok: false,
      reason: 'range',
    });
  });

  it('handles CJK, curly quotes and emoji without splitting a character', () => {
    const source = doc(paragraph(text('她说：“走吧😀”')));
    const result = reword(source, '走吧😀', '跑🏃');
    expect(result.ok && docToPlainText(result.doc)).toBe('她说：“跑🏃”');
    const start = projectDoc(source).text.indexOf('😀');
    expect(
      replacePassage(source, {
        start,
        end: start + 1,
        expect: '😀'.slice(0, 1),
        replacement: 'x',
      }),
    ).toEqual({ ok: false, reason: 'range' });
  });

  it('never removes the last text a note or a foreshadowing anchor is on', () => {
    const noted = doc(paragraph(text('a '), text('secret', note), text(' b')));
    expect(reword(noted, 'secret', '')).toEqual({ ok: false, reason: 'anchor' });
    const reworded = reword(noted, 'secret', 'rumour');
    expect(reworded.ok && reworded.doc.content![0]!.content![1]).toEqual(text('rumour', note));
    // Another run still carries the note, so this one may go.
    const split = doc(paragraph(text('one', note), text('two', note, italic)));
    expect(reword(split, 'one', '').ok).toBe(true);
    const anchored = doc(
      paragraph(
        text('a '),
        text('ring', { type: 'foreshadowAnchor', attrs: { occurrenceId: NOTE } }),
      ),
    );
    expect(reword(anchored, 'ring', '')).toEqual({ ok: false, reason: 'anchor' });
  });
});

/** The node sizes of the editor's schema: text, leaves and everything that holds content. */
const editorSchema = new Schema({
  nodes: {
    doc: { content: '(block | image)+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    blockquote: { group: 'block', content: 'block+' },
    horizontalRule: { group: 'block' },
    image: { atom: true, attrs: { assetId: {}, size: {}, caption: {} } },
    hardBreak: { group: 'inline', inline: true },
    text: { group: 'inline' },
  },
  marks: { italic: {}, authorNoteAnchor: { attrs: { noteId: {} } } },
});

describe('where a passage is in the editor (CLI-05)', () => {
  const picture = {
    type: 'image',
    attrs: { assetId: NOTE, size: 'medium', caption: 'A lamp' },
  };
  const source = doc(
    { type: 'heading', attrs: { level: 1 }, content: [text('灯 🏮 lamp')] },
    { type: 'paragraph' },
    picture,
    { type: 'blockquote', content: [paragraph(text('“灯” and '), text('lamp', italic))] },
    { type: 'horizontalRule' },
    paragraph(text('one'), { type: 'hardBreak' }, text('two 🏮灯 lamp', note)),
  );
  const editorDoc = editorSchema.nodeFromJSON(source);

  it.each(['灯', 'lamp', '🏮灯', 'two'])('points at every "%s", repeated or not', (query) => {
    const matches = searchPassages(source, query, true);
    expect(matches.length).toBeGreaterThan(0);
    for (const { start, end } of matches) {
      const range = passagePositions(source, start, end)!;
      expect(editorDoc.textBetween(range.from, range.to)).toBe(query);
    }
  });

  it('refuses half a character, several paragraphs and anything outside the text', () => {
    const all = projectDoc(source).text;
    const lantern = all.indexOf('🏮');
    expect(passagePositions(source, lantern + 1, lantern + 2)).toBeNull();
    expect(passagePositions(source, 0, all.indexOf('and'))).toBeNull();
    expect(passagePositions(source, all.indexOf('*'), all.indexOf('*') + 1)).toBeNull();
    expect(passagePositions(source, 3, 3)).toBeNull();
    expect(passagePositions(source, all.length, all.length + 1)).toBeNull();
  });
});
