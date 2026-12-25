import crypto from 'node:crypto';
import { extractNoteIds, stripNotes } from '../../shared/author-notes.ts';
import { extractAnchorIds } from '../../shared/foreshadow-anchors.ts';
import { docToPlainText } from '../../shared/prosemirror-text.ts';
import { normalizeContent } from '../../shared/content-normalize.ts';
import { contentSchema, type ContentDoc } from '../../shared/schemas/content.ts';
import type { NodeContent } from '../../shared/schemas/node.ts';
import {
  SNAPSHOT_INTERVAL_MS,
  SNAPSHOTS_PER_NODE,
  type SnapshotReason,
  type SnapshotSummary,
} from '../../shared/schemas/snapshot.ts';
import { countWords } from '../../shared/wordcount.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import {
  getNodeContentRow,
  touchBook,
  writeNodeContent,
  type NodeContentRow,
} from '../repos/nodes.ts';
import { syncAnchors } from '../repos/foreshadows.ts';
import {
  captureSnapshotNotes,
  getNote,
  insertNoteRevision,
  listSnapshotNotes,
  pruneNoteRevisions,
  syncNoteAnchors,
  updateNote,
} from '../repos/notes.ts';
import {
  getSnapshot,
  insertSnapshot,
  listSnapshots,
  newestSnapshotAt,
  pruneSnapshots,
  type SnapshotRow,
} from '../repos/snapshots.ts';
import type { LibraryService } from './library.ts';

const EXCERPT_LENGTH = 160;

function plainTextOf(content: string): string {
  try {
    const parsed = contentSchema.safeParse(normalizeContent(JSON.parse(content)));
    return parsed.success ? docToPlainText(parsed.data) : '';
  } catch {
    return '';
  }
}

function noteIdsOf(content: string): Set<string> {
  try {
    return extractNoteIds(JSON.parse(content) as ContentDoc);
  } catch {
    return new Set();
  }
}

function summarize(row: SnapshotRow): SnapshotSummary {
  return {
    id: row.id,
    nodeId: row.nodeId,
    wordCount: row.wordCount,
    reason: row.reason,
    createdAt: row.createdAt,
    excerpt: plainTextOf(row.content).slice(0, EXCERPT_LENGTH),
  };
}

/** Section snapshots (SNAP-01, ED-10). Written inside the caller's transaction. */
export class SnapshotService {
  /** Sections already snapshotted since the server started; the first edit after start always snapshots. */
  private readonly seen = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
  ) {}

  /**
   * Called inside the save transaction with the text about to be overwritten. A snapshot is taken on
   * the first save since the server started, then at most every 10 minutes. Empty text is not worth
   * keeping. Call {@link markSeen} once the transaction has committed.
   */
  takeIfDue(previous: NodeContentRow, now: Date): SnapshotReason | null {
    if (previous.plainText.trim() === '') return null;
    let reason: SnapshotReason;
    if (!this.seen.has(previous.id)) {
      reason = 'open';
    } else {
      const newest = newestSnapshotAt(this.db, previous.id);
      const due = newest === null || now.getTime() - Date.parse(newest) >= SNAPSHOT_INTERVAL_MS;
      if (!due) return null;
      reason = 'interval';
    }
    this.insert(previous, reason, now);
    return reason;
  }

  markSeen(nodeId: string): void {
    this.seen.add(nodeId);
  }

  /** Keeps the text about to be replaced by find & replace (ED-09); the caller's transaction covers it. */
  takeBeforeReplace(previous: NodeContentRow, now: Date): void {
    this.insert(previous, 'before-replace', now);
  }

  list(nodeId: string): SnapshotSummary[] {
    this.requireRow(nodeId);
    return listSnapshots(this.db, nodeId).map(summarize);
  }

  get(id: string): SnapshotSummary & { plainText: string } {
    const row = this.requireSnapshot(id);
    return { ...summarize(row), plainText: plainTextOf(row.content) };
  }

  /** Snapshots the current text first, so a restore can itself be undone. */
  restore(id: string): NodeContent {
    const now = new Date();
    const node = this.db.transaction(() => {
      const snapshot = this.requireSnapshot(id);
      const current = this.requireRow(snapshot.nodeId);
      this.library.requireLiveBook(current.bookId);
      if (current.deletedAt !== null) throw new ApiError(404, 'NOT_FOUND', 'Section not found.');

      let doc;
      try {
        doc = contentSchema.parse(normalizeContent(JSON.parse(snapshot.content)));
      } catch {
        throw new ApiError(409, 'SNAPSHOT_INVALID', 'This snapshot cannot be restored.');
      }
      this.insert(current, 'before-restore', now);
      doc = this.restoreNotes(snapshot.id, current, doc, now.toISOString());
      const plainText = docToPlainText(doc);
      const saved = writeNodeContent(
        this.db,
        current.id,
        current.rev,
        { content: JSON.stringify(doc), plainText, wordCount: countWords(plainText) },
        now.toISOString(),
      );
      if (!saved) throw new ApiError(409, 'STALE_REVISION', 'The section changed. Try again.');
      syncAnchors(this.db, current.bookId, current.id, extractAnchorIds(doc));
      syncNoteAnchors(this.db, current.id, extractNoteIds(doc));
      touchBook(this.db, current.bookId, now.toISOString());
      return {
        id: current.id,
        bookId: current.bookId,
        content: doc,
        rev: current.rev + 1,
        wordCount: countWords(plainText),
        updatedAt: now.toISOString(),
        headerAssetId: current.headerAssetId,
        headerImageUrl: current.headerAssetId
          ? `/assets/${current.bookId}/${current.headerAssetId}`
          : null,
      };
    })();
    this.markSeen(node.id);
    return node;
  }

  /**
   * Brings back the notes the snapshot held, keeping each current state in the note's history. A
   * note whose passage has since moved to another section stays there, and its mark is left out of
   * the restored text. A snapshot without note records changes no note.
   */
  private restoreNotes(
    snapshotId: string,
    current: NodeContentRow,
    doc: ContentDoc,
    now: string,
  ): ContentDoc {
    const elsewhere = new Set<string>();
    for (const record of listSnapshotNotes(this.db, snapshotId)) {
      const note = getNote(this.db, record.noteId);
      if (!note) continue;
      if (note.nodeId !== current.id && note.anchorState === 'present') {
        elsewhere.add(note.id);
        continue;
      }
      if (note.body === record.body && note.deletedAt === null && note.nodeId === current.id)
        continue;
      insertNoteRevision(this.db, note.id, {
        id: crypto.randomUUID(),
        body: note.body,
        excerpt: note.excerpt,
        deleted: note.deletedAt !== null,
        createdAt: now,
      });
      pruneNoteRevisions(this.db, note.id);
      updateNote(this.db, {
        ...note,
        nodeId: current.id,
        body: record.body,
        excerpt: record.excerpt,
        rev: note.rev + 1,
        updatedAt: now,
        deletedAt: null,
      });
    }
    return elsewhere.size > 0 ? stripNotes(doc, elsewhere) : doc;
  }

  private insert(row: NodeContentRow, reason: SnapshotReason, now: Date): void {
    const id = crypto.randomUUID();
    insertSnapshot(this.db, {
      id,
      nodeId: row.id,
      content: row.content,
      wordCount: row.wordCount,
      reason,
      createdAt: now.toISOString(),
    });
    captureSnapshotNotes(this.db, id, row.id, noteIdsOf(row.content));
    pruneSnapshots(this.db, row.id, SNAPSHOTS_PER_NODE);
  }

  private requireRow(nodeId: string): NodeContentRow {
    const row = getNodeContentRow(this.db, nodeId);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Section not found.');
    return row;
  }

  private requireSnapshot(id: string): SnapshotRow {
    const row = getSnapshot(this.db, id);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Snapshot not found.');
    return row;
  }
}
