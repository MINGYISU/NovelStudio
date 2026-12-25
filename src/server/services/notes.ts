import crypto from 'node:crypto';
import { extractNoteIds, noteExcerpt, stripNotes } from '../../shared/author-notes.ts';
import type { ContentDoc } from '../../shared/schemas/content.ts';
import type {
  AnchorNoteBody,
  CreateNoteBody,
  Note,
  NoteRevision,
  NoteWriteResponse,
  TransferNotesBody,
  UpdateNoteBody,
} from '../../shared/schemas/note.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import {
  getNote,
  getNoteRevision,
  insertNote,
  insertNoteRevision,
  listNodeNotes,
  listNoteRevisions,
  pruneNoteRevisions,
  syncNoteAnchors,
  updateNote,
} from '../repos/notes.ts';
import { getNodeContentRow, touchBook, type NodeContentRow } from '../repos/nodes.ts';
import type { ContentService } from './content.ts';
import type { LibraryService } from './library.ts';

const STALE_NOTE = 'This note was changed elsewhere. Reload to see the newest version.';

/** Private passage notes (NOTE-01..07). Every write is one transaction and touches the book. */
export class NoteService {
  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
    private readonly content: ContentService,
  ) {}

  /** Readable for a trashed book or section. */
  list(nodeId: string): Note[] {
    this.requireRow(nodeId);
    return listNodeNotes(this.db, nodeId);
  }

  history(noteId: string): NoteRevision[] {
    this.requireNote(noteId);
    return listNoteRevisions(this.db, noteId);
  }

  /** The note and the save of its anchor happen together, or not at all (NOTE-06). */
  create(nodeId: string, body: CreateNoteBody): NoteWriteResponse {
    const now = new Date().toISOString();
    return this.db.transaction((): NoteWriteResponse => {
      const row = this.requireLiveSection(nodeId);
      if (getNote(this.db, body.noteId))
        throw new ApiError(409, 'NOTE_STALE', 'A note with this id already exists.');
      this.requireAnchor(body.content, body.noteId);
      const note: Note = {
        id: body.noteId,
        bookId: row.bookId,
        nodeId,
        body: body.body,
        excerpt: noteExcerpt(body.content, body.noteId),
        rev: 0,
        anchorState: 'present',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      // Inserted first, so the content write below already sees it.
      insertNote(this.db, note);
      const saved = this.content.writeForNotes(nodeId, body.content, body.rev);
      touchBook(this.db, row.bookId, now);
      return { note, ...saved };
    })();
  }

  update(noteId: string, body: UpdateNoteBody): Note {
    const now = new Date().toISOString();
    return this.db.transaction((): Note => {
      const note = this.requireWritable(noteId, body.noteRev);
      if (note.deletedAt !== null)
        throw new ApiError(409, 'NOTE_STALE', 'This note was deleted. Restore it first.');
      if (note.body === body.body) return note;
      this.keepRevision(note, now);
      const next = { ...note, body: body.body, rev: note.rev + 1, updatedAt: now };
      updateNote(this.db, next);
      touchBook(this.db, note.bookId, now);
      return next;
    })();
  }

  /** Soft delete: the note and its history stay, its marks leave the text. */
  remove(noteId: string, body: AnchorNoteBody): NoteWriteResponse {
    const now = new Date().toISOString();
    return this.db.transaction((): NoteWriteResponse => {
      const note = this.requireWritable(noteId, body.noteRev);
      if (note.deletedAt === null) this.keepRevision(note, now);
      const next: Note = {
        ...note,
        rev: note.rev + 1,
        updatedAt: now,
        deletedAt: note.deletedAt ?? now,
        anchorState: 'missing',
      };
      updateNote(this.db, next);
      const content = stripNotes(body.content, new Set([noteId]));
      const saved = this.content.writeForNotes(note.nodeId, content, body.rev);
      touchBook(this.db, note.bookId, now);
      return { note: next, ...saved };
    })();
  }

  /** Anchors an existing note to a new passage of its section. The original excerpt stays. */
  reattach(noteId: string, body: AnchorNoteBody): NoteWriteResponse {
    const now = new Date().toISOString();
    return this.db.transaction((): NoteWriteResponse => {
      const note = this.requireWritable(noteId, body.noteRev);
      if (note.deletedAt !== null)
        throw new ApiError(409, 'NOTE_STALE', 'This note was deleted. Restore it first.');
      this.requireAnchor(body.content, noteId);
      const next: Note = { ...note, rev: note.rev + 1, updatedAt: now, anchorState: 'present' };
      updateNote(this.db, next);
      const saved = this.content.writeForNotes(note.nodeId, body.content, body.rev);
      touchBook(this.db, note.bookId, now);
      return { note: next, ...saved };
    })();
  }

  /** Brings back an earlier text of a note, undeleting it. The current state is kept first. */
  restoreRevision(noteId: string, revisionId: string, noteRev: number): Note {
    const now = new Date().toISOString();
    return this.db.transaction((): Note => {
      const note = this.requireWritable(noteId, noteRev);
      const revision = getNoteRevision(this.db, noteId, revisionId);
      if (!revision) throw new ApiError(404, 'NOT_FOUND', 'Version not found.');
      this.keepRevision(note, now);
      const next: Note = {
        ...note,
        body: revision.body,
        rev: note.rev + 1,
        updatedAt: now,
        deletedAt: null,
      };
      updateNote(this.db, next);
      const row = this.requireRow(note.nodeId);
      this.content.syncNotes(row);
      touchBook(this.db, note.bookId, now);
      return getNote(this.db, noteId) as Note;
    })();
  }

  /**
   * Moves notes to `nodeId` after their passage was cut and pasted there. Both sections must already
   * be saved: the source without the marks and the target with them, so nothing is ever taken from a
   * passage that is still where it was. All notes move, or none.
   */
  transfer(nodeId: string, body: TransferNotesBody): Note[] {
    const now = new Date().toISOString();
    return this.db.transaction((): Note[] => {
      const target = this.requireLiveSection(nodeId);
      const source = this.requireLiveSection(body.fromNodeId);
      if (source.bookId !== target.bookId || source.id === target.id)
        throw new ApiError(409, 'NOTE_ANCHOR_INVALID', 'Notes cannot move between these sections.');
      const inSource = this.anchorsOf(source);
      const inTarget = this.anchorsOf(target);
      const moved = body.notes.map(({ id, noteRev }) => {
        const note = this.requireNote(id);
        if (note.rev !== noteRev || note.deletedAt !== null || note.nodeId !== source.id)
          throw new ApiError(409, 'NOTE_STALE', STALE_NOTE);
        if (inSource.has(id) || !inTarget.has(id))
          throw new ApiError(409, 'NOTE_ANCHOR_INVALID', 'The passage has not moved.');
        const next: Note = {
          ...note,
          nodeId,
          rev: note.rev + 1,
          updatedAt: now,
          anchorState: 'present',
        };
        updateNote(this.db, next);
        return next;
      });
      syncNoteAnchors(this.db, nodeId, inTarget);
      touchBook(this.db, target.bookId, now);
      return moved;
    })();
  }

  private anchorsOf(row: NodeContentRow): Set<string> {
    try {
      return extractNoteIds(JSON.parse(row.content) as ContentDoc);
    } catch {
      return new Set();
    }
  }

  private keepRevision(note: Note, now: string): void {
    insertNoteRevision(this.db, note.id, {
      id: crypto.randomUUID(),
      body: note.body,
      excerpt: note.excerpt,
      deleted: note.deletedAt !== null,
      createdAt: now,
    });
    pruneNoteRevisions(this.db, note.id);
  }

  private requireAnchor(content: ContentDoc, noteId: string): void {
    if (!extractNoteIds(content).has(noteId))
      throw new ApiError(400, 'NOTE_ANCHOR_INVALID', 'The note is not anchored in the text.');
  }

  private requireRow(nodeId: string): NodeContentRow {
    const row = getNodeContentRow(this.db, nodeId);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Section not found.');
    return row;
  }

  private requireLiveSection(nodeId: string): NodeContentRow {
    const row = this.requireRow(nodeId);
    this.library.requireLiveBook(row.bookId);
    if (row.deletedAt !== null) throw new ApiError(404, 'NOT_FOUND', 'Section not found.');
    return row;
  }

  private requireNote(noteId: string): Note {
    const note = getNote(this.db, noteId);
    if (!note) throw new ApiError(404, 'NOT_FOUND', 'Note not found.');
    return note;
  }

  private requireWritable(noteId: string, noteRev: number): Note {
    const note = this.requireNote(noteId);
    this.requireLiveSection(note.nodeId);
    if (note.rev !== noteRev) throw new ApiError(409, 'NOTE_STALE', STALE_NOTE);
    return note;
  }
}
