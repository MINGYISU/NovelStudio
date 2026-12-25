import { NOTE_REVISIONS_PER_NOTE } from '../../shared/author-notes.ts';
import type { Note, NoteRevision } from '../../shared/schemas/note.ts';
import type { Db } from '../db/connection.ts';

interface RawNote {
  id: string;
  book_id: string;
  node_id: string;
  body: string;
  excerpt: string;
  rev: number;
  anchor_state: Note['anchorState'];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface RawRevision {
  id: string;
  body: string;
  excerpt: string;
  deleted: number;
  created_at: string;
}

const toNote = (r: RawNote): Note => ({
  id: r.id,
  bookId: r.book_id,
  nodeId: r.node_id,
  body: r.body,
  excerpt: r.excerpt,
  rev: r.rev,
  anchorState: r.anchor_state,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  deletedAt: r.deleted_at,
});

const toRevision = (r: RawRevision): NoteRevision => ({
  id: r.id,
  body: r.body,
  excerpt: r.excerpt,
  deleted: r.deleted === 1,
  createdAt: r.created_at,
});

export function getNote(db: Db, id: string): Note | null {
  const row = db.prepare('SELECT * FROM author_notes WHERE id = ?').get(id) as RawNote | undefined;
  return row ? toNote(row) : null;
}

/** Every note of a section, deleted ones included, oldest first. */
export function listNodeNotes(db: Db, nodeId: string): Note[] {
  const rows = db
    .prepare('SELECT * FROM author_notes WHERE node_id = ? ORDER BY created_at, rowid')
    .all(nodeId) as RawNote[];
  return rows.map(toNote);
}

export function listBookNoteIds(db: Db, bookId: string): string[] {
  return (
    db
      .prepare('SELECT id FROM author_notes WHERE book_id = ? ORDER BY created_at, rowid')
      .all(bookId) as { id: string }[]
  ).map((r) => r.id);
}

export function insertNote(db: Db, note: Note): void {
  db.prepare(
    `INSERT INTO author_notes (id, book_id, node_id, body, excerpt, rev, anchor_state,
                               created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    note.id,
    note.bookId,
    note.nodeId,
    note.body,
    note.excerpt,
    note.rev,
    note.anchorState,
    note.createdAt,
    note.updatedAt,
    note.deletedAt,
  );
}

export function updateNote(db: Db, note: Note): void {
  db.prepare(
    `UPDATE author_notes SET node_id = ?, body = ?, excerpt = ?, rev = ?, anchor_state = ?,
            updated_at = ?, deleted_at = ? WHERE id = ?`,
  ).run(
    note.nodeId,
    note.body,
    note.excerpt,
    note.rev,
    note.anchorState,
    note.updatedAt,
    note.deletedAt,
    note.id,
  );
}

/**
 * Marks each note of a section present or missing according to the ids its text now anchors. It
 * never moves a note to another section, and does not change the note's revision.
 */
export function syncNoteAnchors(db: Db, nodeId: string, anchored: ReadonlySet<string>): void {
  const rows = db
    .prepare('SELECT id, anchor_state FROM author_notes WHERE node_id = ?')
    .all(nodeId) as { id: string; anchor_state: string }[];
  const update = db.prepare('UPDATE author_notes SET anchor_state = ? WHERE id = ?');
  for (const row of rows) {
    const state = anchored.has(row.id) ? 'present' : 'missing';
    if (row.anchor_state !== state) update.run(state, row.id);
  }
}

/** Newest first. */
export function listNoteRevisions(db: Db, noteId: string): NoteRevision[] {
  const rows = db
    .prepare(
      `SELECT * FROM author_note_revisions WHERE note_id = ? ORDER BY created_at DESC, rowid DESC`,
    )
    .all(noteId) as RawRevision[];
  return rows.map(toRevision);
}

export function getNoteRevision(db: Db, noteId: string, id: string): NoteRevision | null {
  const row = db
    .prepare('SELECT * FROM author_note_revisions WHERE id = ? AND note_id = ?')
    .get(id, noteId) as RawRevision | undefined;
  return row ? toRevision(row) : null;
}

export function insertNoteRevision(db: Db, noteId: string, revision: NoteRevision): void {
  db.prepare(
    `INSERT INTO author_note_revisions (id, note_id, body, excerpt, deleted, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    revision.id,
    noteId,
    revision.body,
    revision.excerpt,
    revision.deleted ? 1 : 0,
    revision.createdAt,
  );
}

/** Keeps the newest 20 states of one note. */
export function pruneNoteRevisions(db: Db, noteId: string): void {
  db.prepare(
    `DELETE FROM author_note_revisions WHERE note_id = ? AND rowid NOT IN (
       SELECT rowid FROM author_note_revisions WHERE note_id = ?
        ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
  ).run(noteId, noteId, NOTE_REVISIONS_PER_NOTE);
}

export interface SnapshotNote {
  noteId: string;
  body: string;
  excerpt: string;
}

/** Keeps, with a snapshot, the live notes of its section that its text anchors (NOTE-07). */
export function captureSnapshotNotes(
  db: Db,
  snapshotId: string,
  nodeId: string,
  anchored: ReadonlySet<string>,
): void {
  if (anchored.size === 0) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO snapshot_notes (snapshot_id, note_id, body, excerpt)
     SELECT ?, id, body, excerpt FROM author_notes
      WHERE id = ? AND node_id = ? AND deleted_at IS NULL`,
  );
  for (const noteId of anchored) insert.run(snapshotId, noteId, nodeId);
}

export function insertSnapshotNote(db: Db, snapshotId: string, note: SnapshotNote): void {
  db.prepare(
    'INSERT INTO snapshot_notes (snapshot_id, note_id, body, excerpt) VALUES (?, ?, ?, ?)',
  ).run(snapshotId, note.noteId, note.body, note.excerpt);
}

export function listSnapshotNotes(db: Db, snapshotId: string): SnapshotNote[] {
  const rows = db
    .prepare(
      'SELECT note_id, body, excerpt FROM snapshot_notes WHERE snapshot_id = ? ORDER BY rowid',
    )
    .all(snapshotId) as { note_id: string; body: string; excerpt: string }[];
  return rows.map((r) => ({ noteId: r.note_id, body: r.body, excerpt: r.excerpt }));
}
