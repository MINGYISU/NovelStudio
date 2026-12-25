import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ContentDoc, ContentNode } from '../shared/schemas/content.ts';
import type { Note, NoteRevision, NoteWriteResponse } from '../shared/schemas/note.ts';
import { Harness, paragraphs } from './test-support.ts';

let h: Harness;
let bookId: string;
let nodeId: string;

beforeEach(async () => {
  h = await new Harness().start();
  bookId = (await h.createBook()).id;
  nodeId = (await h.createNode(bookId, 'chapter', null, 'One')).id;
});
afterEach(async () => {
  await h.cleanup();
});

/** One paragraph per entry; `[text, ids…]` marks that text with those notes. */
function marked(...blocks: (string | [string, ...string[]])[]): ContentDoc {
  return {
    type: 'doc',
    content: blocks.map((block): ContentNode => {
      const [text, ...ids] = typeof block === 'string' ? [block] : block;
      const marks = ids.map((noteId) => ({ type: 'authorNoteAnchor' as const, attrs: { noteId } }));
      return {
        type: 'paragraph',
        content: [{ type: 'text', text: text!, ...(marks.length > 0 ? { marks } : {}) }],
      };
    }),
  };
}

const content = async (id = nodeId) =>
  (await h.api('GET', `/api/nodes/${id}`)).json<{ node: { content: ContentDoc; rev: number } }>()
    .node;
const notes = async (id = nodeId) =>
  (await h.api('GET', `/api/nodes/${id}/notes`)).json<{ notes: Note[] }>().notes;
const history = async (id: string) =>
  (await h.api('GET', `/api/notes/${id}/history`)).json<{ revisions: NoteRevision[] }>().revisions;
const snapshotCount = () =>
  (h.store.db.prepare('SELECT COUNT(*) AS n FROM snapshots').get() as { n: number }).n;

async function save(doc: ContentDoc, id = nodeId) {
  const res = await h.saveContent(id, doc, (await content(id)).rev);
  expect(res.statusCode).toBe(200);
}

/** Saves `text`, then adds a note on all of it. */
async function addNote(body = 'A private thought', text = 'The lamp flickered.'): Promise<Note> {
  await save(paragraphs(text));
  const noteId = crypto.randomUUID();
  const res = await h.api('POST', `/api/nodes/${nodeId}/notes`, {
    noteId,
    body,
    content: marked([text, noteId]),
    rev: (await content()).rev,
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<NoteWriteResponse>().note;
}

describe('creating a note (NOTE-01, NOTE-06)', () => {
  it('saves the note and its anchor together, with the passage as excerpt', async () => {
    const note = await addNote();
    expect(note).toMatchObject({
      body: 'A private thought',
      excerpt: 'The lamp flickered.',
      rev: 0,
      anchorState: 'present',
      deletedAt: null,
    });
    expect(JSON.stringify((await content()).content)).toContain(note.id);
  });

  it('writes nothing for a stale section, a missing mark or an invalid body', async () => {
    await save(paragraphs('Text'));
    const { rev } = await content();
    const noteId = crypto.randomUUID();
    const attempt = (override: object) =>
      h.api('POST', `/api/nodes/${nodeId}/notes`, {
        noteId,
        body: 'x',
        content: marked(['Text', noteId]),
        rev,
        ...override,
      });
    expect((await attempt({ rev: rev - 1 })).json()).toMatchObject({
      error: { code: 'STALE_REVISION' },
    });
    expect((await attempt({ content: paragraphs('Text') })).json()).toMatchObject({
      error: { code: 'NOTE_ANCHOR_INVALID' },
    });
    expect((await attempt({ body: '   ' })).statusCode).toBe(400);
    expect((await attempt({ body: 'x'.repeat(10_001) })).statusCode).toBe(400);
    expect(await notes()).toEqual([]);
    expect(await content()).toMatchObject({ rev, content: paragraphs('Text') });
  });
});

describe('anchors follow the saved text (NOTE-02)', () => {
  it('goes missing when the passage is deleted and can be reattached', async () => {
    const note = await addNote();
    await save(paragraphs('Something else.'));
    expect((await notes())[0]).toMatchObject({ anchorState: 'missing', rev: 0, body: note.body });

    const res = await h.api('POST', `/api/notes/${note.id}/reattach`, {
      noteRev: 0,
      content: marked(['Something else.', note.id]),
      rev: (await content()).rev,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((await notes())[0]).toMatchObject({
      anchorState: 'present',
      rev: 1,
      excerpt: 'The lamp flickered.',
    });
  });

  it('follows find and replace', async () => {
    await addNote('n', 'lamp');
    await h.api('POST', `/api/books/${bookId}/replace`, { query: 'lamp', replacement: '' });
    expect((await notes())[0]!.anchorState).toBe('missing');
  });

  it('is not given to another section that saves the same mark', async () => {
    const note = await addNote();
    const other = (await h.createNode(bookId, 'chapter', null, 'Two')).id;
    await save(marked(['Copied', note.id]), other);
    expect(await notes(other)).toEqual([]);
    expect((await notes())[0]!.anchorState).toBe('present');
  });
});

describe('editing, deleting and history (NOTE-07, NOTE-08)', () => {
  it('keeps the previous state before each edit and rejects a stale one', async () => {
    const note = await addNote('first');
    const edit = (body: string, noteRev: number) =>
      h.api('PATCH', `/api/notes/${note.id}`, { body, noteRev });
    expect((await edit('second', 0)).statusCode).toBe(200);
    expect((await edit('lost update', 0)).json()).toMatchObject({ error: { code: 'NOTE_STALE' } });
    expect((await notes())[0]).toMatchObject({ body: 'second', rev: 1 });
    expect((await history(note.id)).map((r) => r.body)).toEqual(['first']);
  });

  it('keeps 20 versions, and 60 edits never touch the section snapshots', async () => {
    const note = await addNote('v0');
    const before = snapshotCount();
    for (let i = 1; i <= 60; i++) {
      const res = await h.api('PATCH', `/api/notes/${note.id}`, { body: `v${i}`, noteRev: i - 1 });
      expect(res.statusCode).toBe(200);
    }
    const revisions = await history(note.id);
    expect(revisions).toHaveLength(20);
    expect([revisions[0]!.body, revisions.at(-1)!.body]).toEqual(['v59', 'v40']);
    expect(snapshotCount()).toBe(before);
  });

  it('soft deletes, removes the marks, and a version brings the note back', async () => {
    const note = await addNote('keep me');
    const snapshots = snapshotCount();
    const res = await h.api('POST', `/api/notes/${note.id}/delete`, {
      noteRev: 0,
      content: (await content()).content,
      rev: (await content()).rev,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.stringify((await content()).content)).not.toContain(note.id);
    expect((await notes())[0]!.deletedAt).not.toBeNull();
    expect(snapshotCount()).toBe(snapshots);

    const [version] = await history(note.id);
    const restored = await h.api('POST', `/api/notes/${note.id}/history/${version!.id}/restore`, {
      noteRev: 1,
    });
    expect(restored.json()).toMatchObject({
      note: { body: 'keep me', deletedAt: null, anchorState: 'missing', rev: 2 },
    });
    expect((await history(note.id))[0]).toMatchObject({ deleted: true });
  });
});

describe('moving a note with its passage (NOTE-05)', () => {
  it('moves only when the passage has really left the source and arrived', async () => {
    const note = await addNote('travels', 'passage');
    const other = (await h.createNode(bookId, 'chapter', null, 'Two')).id;
    const transfer = (noteRev = 0) =>
      h.api('POST', `/api/nodes/${other}/notes/transfer`, {
        fromNodeId: nodeId,
        notes: [{ id: note.id, noteRev }],
      });

    await save(marked(['passage', note.id]), other);
    expect((await transfer()).json()).toMatchObject({ error: { code: 'NOTE_ANCHOR_INVALID' } });
    await save(paragraphs('left behind'));
    expect((await transfer(7)).json()).toMatchObject({ error: { code: 'NOTE_STALE' } });
    expect((await transfer()).statusCode).toBe(200);
    expect(await notes()).toEqual([]);
    expect((await notes(other))[0]).toMatchObject({ anchorState: 'present', rev: 1 });
  });
});

describe('snapshots, trash and duplication', () => {
  it('restores prose with the note text of that time, keeping the displaced state', async () => {
    const note = await addNote('as it was', 'old words');
    await h.restart(); // the next save snapshots the text being replaced
    await save(marked(['new words', note.id]));
    await h.api('PATCH', `/api/notes/${note.id}`, { body: 'changed later', noteRev: 0 });

    const snapshot = h.store.db
      .prepare('SELECT snapshot_id AS id FROM snapshot_notes ORDER BY rowid LIMIT 1')
      .get() as { id: string };
    const res = await h.api('POST', `/api/snapshots/${snapshot.id}/restore`);
    expect(res.statusCode, res.body).toBe(200);
    expect((await notes())[0]).toMatchObject({ body: 'as it was', anchorState: 'present' });
    expect((await history(note.id))[0]!.body).toBe('changed later');
    expect(
      h.store.db
        .prepare("SELECT COUNT(*) AS n FROM snapshot_notes WHERE body = 'changed later'")
        .get(),
    ).toEqual({ n: 1 });
  });

  it('leaves a note that has since moved where it is, without its old mark', async () => {
    const note = await addNote('moved on', 'passage');
    const other = (await h.createNode(bookId, 'chapter', null, 'Two')).id;
    await h.restart();
    await save(paragraphs('left behind'));
    await save(marked(['passage', note.id]), other);
    await h.api('POST', `/api/nodes/${other}/notes/transfer`, {
      fromNodeId: nodeId,
      notes: [{ id: note.id, noteRev: 0 }],
    });
    const snapshot = h.store.db
      .prepare('SELECT snapshot_id AS id FROM snapshot_notes LIMIT 1')
      .get() as { id: string };
    const res = await h.api('POST', `/api/snapshots/${snapshot.id}/restore`);
    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.stringify((await content()).content)).not.toContain(note.id);
    expect((await content()).content).toEqual(paragraphs('passage'));
    expect(await notes(other)).toMatchObject([{ id: note.id, anchorState: 'present' }]);
  });

  it('keeps notes through trash and restore, and gives a duplicate none', async () => {
    const note = await addNote();
    const copy = (await h.api('POST', `/api/nodes/${nodeId}/duplicate`)).json<{
      node: { id: string };
    }>().node;
    expect(await notes(copy.id)).toEqual([]);
    expect(JSON.stringify((await content(copy.id)).content)).not.toContain(note.id);
    await h.api('DELETE', `/api/nodes/${nodeId}`);
    await h.api('POST', `/api/nodes/${nodeId}/restore`);
    expect(await notes()).toMatchObject([{ id: note.id, anchorState: 'present' }]);
  });
});

describe('privacy (NOTE-04)', () => {
  it('never puts note text in exports, search or word counts', async () => {
    const note = await addNote('SENTINEL-SECRET', 'visible words');
    expect((await content()).content).toBeDefined();
    for (const format of ['md', 'txt']) {
      const res = await h.api('GET', `/api/books/${bookId}/export?format=${format}`);
      expect(res.body).toContain('visible words');
      expect(res.body).not.toContain('SENTINEL');
      expect(res.body).not.toContain(note.id);
    }
    const found = await h.api('POST', `/api/books/${bookId}/search`, { query: 'SENTINEL' });
    expect(found.json()).toMatchObject({ total: 0 });
    expect((await h.api('GET', `/api/books/${bookId}`)).json()).toMatchObject({ wordCount: 2 });
  });
});

describe('note privacy (NOTE-04)', () => {
  it('keeps note text and ids out of exports, search, replace and word counts', async () => {
    const before = paragraphs('The lamp flickered.');
    await save(before);
    const counted = (await h.api('GET', `/api/books/${bookId}/tree`)).json<{
      nodes: { wordCount: number }[];
    }>().nodes[0]!.wordCount;
    const note = await addNote('SENTINEL private thought about the ending');
    const secrets = ['SENTINEL', note.id, 'authorNote'];

    for (const format of ['md', 'txt']) {
      const res = await h.api('GET', `/api/books/${bookId}/export?format=${format}`);
      expect(res.body).toContain('The lamp flickered.');
      for (const secret of secrets) expect(res.body).not.toContain(secret);
    }
    const found = await h.api('POST', `/api/books/${bookId}/search`, { query: 'SENTINEL' });
    expect(found.json()).toMatchObject({ total: 0 });
    const replaced = await h.api('POST', `/api/books/${bookId}/replace`, {
      query: 'SENTINEL',
      replacement: 'x',
    });
    expect(replaced.json()).toMatchObject({ replaced: 0 });
    const tree = await h.api('GET', `/api/books/${bookId}/tree`);
    expect(tree.json()).toMatchObject({ nodes: [{ wordCount: counted }] });
    const row = h.store.db.prepare('SELECT plain_text AS text FROM nodes WHERE id = ?').get(nodeId);
    expect(row).toEqual({ text: 'The lamp flickered.' });
    expect((await notes())[0]!.body).toContain('SENTINEL');
  });
});
