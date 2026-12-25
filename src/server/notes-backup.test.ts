import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractNoteIds } from '../shared/author-notes.ts';
import type { ContentDoc } from '../shared/schemas/content.ts';
import type { Note } from '../shared/schemas/note.ts';
import { exportBookV2 } from './services/cold-backup-v2-export.ts';
import { restoreColdBackupFolder } from './services/cold-backup-v2-restore.ts';
import { verifyColdBackupV2 } from './services/cold-backup-v2-verify.ts';
import { ColdBackupService } from './services/cold-backup.ts';
import { restoreColdBackup } from './services/cold-backup-restore.ts';
import { Harness, paragraphs } from './test-support.ts';

let h: Harness;
let target: Harness;
let cold: string;

beforeEach(async () => {
  h = await new Harness().start();
  target = await new Harness().start();
  cold = path.join(h.tmp, 'cold');
});
afterEach(async () => {
  await h.cleanup();
  await target.cleanup();
});

const ctx = () => ({ db: h.store.db, paths: h.store.paths, homedir: h.home });
const rows = (db: Harness, sql: string) => db.store.db.prepare(sql).all();
const TABLES = [
  'SELECT id, book_id, node_id, body, excerpt, rev, anchor_state, created_at, updated_at, deleted_at FROM author_notes ORDER BY id',
  'SELECT id, note_id, body, excerpt, deleted, created_at FROM author_note_revisions ORDER BY id',
  'SELECT snapshot_id, note_id, body, excerpt FROM snapshot_notes ORDER BY snapshot_id, note_id',
];

/** A book with a present, a missing and a deleted note, histories and a snapshot holding notes. */
async function seed(longBody = 'present note') {
  const bookId = (await h.createBook('Noted')).id;
  const nodeId = (await h.createNode(bookId, 'chapter', null, 'One')).id;
  const rev = async () =>
    (await h.api('GET', `/api/nodes/${nodeId}`)).json<{ node: { rev: number } }>().node.rev;
  await h.saveContent(nodeId, paragraphs('alpha', 'beta', 'gamma'), 0);
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()] as const;
  const mark = (noteId: string) => ({ type: 'authorNoteAnchor' as const, attrs: { noteId } });
  const doc = (present: readonly string[]): ContentDoc => ({
    type: 'doc',
    content: ['alpha', 'beta', 'gamma'].map((text, i) => ({
      type: 'paragraph',
      content: [
        { type: 'text', text, ...(present.includes(ids[i]!) ? { marks: [mark(ids[i]!)] } : {}) },
      ],
    })),
  });
  for (const [i, body] of [longBody, 'missing note', 'deleted note'].entries()) {
    const res = await h.api('POST', `/api/nodes/${nodeId}/notes`, {
      noteId: ids[i],
      body,
      content: doc(ids.slice(0, i + 1)),
      rev: await rev(),
    });
    expect(res.statusCode, res.body).toBe(201);
  }
  await h.api('PATCH', `/api/notes/${ids[0]}`, { body: `${longBody} (edited)`, noteRev: 0 });
  await h.restart();
  await h.saveContent(nodeId, doc([ids[0], ids[2]]), await rev());
  await h.api('POST', `/api/notes/${ids[2]}/delete`, {
    noteRev: 0,
    content: doc([ids[0]]),
    rev: await rev(),
  });
  return { bookId, nodeId, ids };
}

const exported = async (bookId: string, options = {}) =>
  (await exportBookV2(ctx(), bookId, cold, false, { includeSnapshots: true, ...options })).folder;

describe('passage notes in the cold backup (COLD-09, NOTE-09)', () => {
  it('round trips present, missing and deleted notes, histories and snapshot notes', async () => {
    const { bookId } = await seed();
    const folder = await exported(bookId);
    expect(fs.readFileSync(path.join(folder, 'README.txt'), 'utf8')).toContain('notes.jsonl');
    const result = await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    expect(result).toMatchObject({ remapped: false, warnings: [] });
    for (const sql of TABLES) {
      expect(rows(target, sql).length, sql).toBeGreaterThan(0);
      expect(rows(target, sql), sql).toEqual(rows(h, sql));
    }
  });

  it('survives splitting, with a note longer than a record', async () => {
    const { bookId } = await seed('长'.repeat(9_000));
    const limits = { maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 };
    const folder = await exported(bookId, { limits });
    await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    for (const sql of TABLES) expect(rows(target, sql), sql).toEqual(rows(h, sql));
  });

  it('regenerates every note id on a collision and keeps the references consistent', async () => {
    const { bookId, nodeId, ids } = await seed();
    const folder = await exported(bookId);
    const result = await restoreColdBackupFolder(h.store.db, h.store.paths, folder);
    expect(result.remapped).toBe(true);
    const copies = h.store.db
      .prepare('SELECT * FROM author_notes WHERE book_id = ? ORDER BY rowid')
      .all(result.book.id) as { id: string; node_id: string; body: string }[];
    expect(copies).toHaveLength(3);
    for (const copy of copies) {
      expect(ids).not.toContain(copy.id);
      expect(copy.node_id).not.toBe(nodeId);
    }
    const present = copies.find((c) => c.body.startsWith('present'))!;
    const stored = h.store.db
      .prepare('SELECT content FROM nodes WHERE id = ?')
      .get(present.node_id) as { content: string };
    expect([...extractNoteIds(JSON.parse(stored.content) as ContentDoc)]).toEqual([present.id]);
    const inSnapshots = h.store.db
      .prepare(
        `SELECT DISTINCT sn.note_id AS id FROM snapshot_notes sn
           JOIN snapshots s ON s.id = sn.snapshot_id WHERE s.node_id = ?`,
      )
      .all(present.node_id) as { id: string }[];
    expect(inSnapshots.length).toBeGreaterThan(0);
    for (const { id } of inSnapshots) expect(copies.map((c) => c.id)).toContain(id);
    const listed = (await h.api('GET', `/api/nodes/${present.node_id}/notes`)).json<{
      notes: Note[];
    }>();
    expect(listed.notes).toHaveLength(3);
  });

  it('writes nothing new for a book without notes, and restores it with none', async () => {
    const bookId = (await h.createBook('Plain')).id;
    await h.createNode(bookId, 'chapter', null, 'One');
    const folder = await exported(bookId);
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')) as {
      stats: object;
      files: object;
    };
    expect(manifest.stats).not.toHaveProperty('notes');
    expect(manifest.files).not.toHaveProperty('notes');
    expect(fs.existsSync(path.join(folder, 'notes.jsonl'))).toBe(false);
    await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    expect(rows(target, TABLES[0]!)).toEqual([]);
  });

  it('refuses a backup whose notes file is missing', async () => {
    const { bookId } = await seed();
    const folder = await exported(bookId);
    fs.rmSync(path.join(folder, 'notes.jsonl'));
    const verified = await verifyColdBackupV2(folder);
    expect(verified.issues.some((i) => i.kind === 'structure')).toBe(true);
    await expect(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder, {
        ignoreChecksum: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_BACKUP' });
  });

  it('keeps note marks out of the deprecated v1 writer', async () => {
    const { bookId, ids } = await seed();
    const result = new ColdBackupService(ctx()).exportBookV1(bookId, {
      dir: cold,
      includeSnapshots: true,
    });
    const bytes = fs.readFileSync(result.file);
    for (const id of ids) expect(bytes.toString('utf8')).not.toContain(id);
    restoreColdBackup(target.store.db, target.store.paths, bytes);
    expect(rows(target, TABLES[0]!)).toEqual([]);
  });
});
