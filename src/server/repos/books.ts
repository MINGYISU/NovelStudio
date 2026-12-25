import crypto from 'node:crypto';
import type { Book, BookSort, CreateBookBody } from '../../shared/schemas/book.ts';
import { coverSettingsSchema, type CoverStyle } from '../../shared/schemas/cover.ts';
import {
  DEFAULT_DISPLAY,
  displaySettingsSchema,
  type DisplaySettings,
} from '../../shared/schemas/display.ts';
import {
  DEFAULT_FORESHADOW_SETTINGS,
  foreshadowSettingsSchema,
  type ForeshadowSettings,
} from '../../shared/schemas/foreshadow.ts';
import {
  DEFAULT_STRUCTURE,
  structureSettingsSchema,
  type StructureSettings,
} from '../../shared/schemas/structure.ts';
import type { Db } from '../db/connection.ts';

interface RawBook {
  id: string;
  title: string;
  author: string;
  description: string;
  cover_asset_id: string | null;
  settings: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** The stored settings object, or an empty one when the JSON is missing or not an object. */
export function parseSettingsObject(settingsJson: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function parseCoverStyle(settingsJson: string | null): CoverStyle | null {
  const parsed = coverSettingsSchema.safeParse(parseSettingsObject(settingsJson).cover);
  return parsed.success ? parsed.data.style : null;
}

/** Each settings key is validated on its own; one that fails falls back to its defaults. */
export function parseStructure(settingsJson: string | null): StructureSettings {
  const parsed = structureSettingsSchema.safeParse(parseSettingsObject(settingsJson).structure);
  return parsed.success ? parsed.data : DEFAULT_STRUCTURE;
}

export function parseDisplay(settingsJson: string | null): DisplaySettings {
  const parsed = displaySettingsSchema.safeParse(parseSettingsObject(settingsJson).display ?? {});
  return parsed.success ? parsed.data : DEFAULT_DISPLAY;
}

export function parseForeshadowSettings(settingsJson: string | null): ForeshadowSettings {
  const parsed = foreshadowSettingsSchema.safeParse(
    parseSettingsObject(settingsJson).foreshadow ?? {},
  );
  return parsed.success ? parsed.data : DEFAULT_FORESHADOW_SETTINGS;
}

function toBook(row: RawBook, wordCount: number): Book {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    description: row.description,
    coverAssetId: row.cover_asset_id,
    coverUrl: row.cover_asset_id ? `/assets/${row.id}/${row.cover_asset_id}` : null,
    wordCount,
    structure: parseStructure(row.settings),
    coverStyle: parseCoverStyle(row.settings),
    display: parseDisplay(row.settings),
    foreshadow: parseForeshadowSettings(row.settings),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

/** Word counts of live sections only: a trashed section hides its whole subtree. */
function wordCounts(db: Db, bookId?: string): Map<string, number> {
  const rows = db
    .prepare(
      `WITH RECURSIVE live(id, book_id, word_count) AS (
         SELECT id, book_id, word_count FROM nodes
          WHERE parent_id IS NULL AND deleted_at IS NULL
         UNION ALL
         SELECT n.id, n.book_id, n.word_count FROM nodes n
           JOIN live l ON n.parent_id = l.id
          WHERE n.deleted_at IS NULL
       )
       SELECT book_id, SUM(word_count) AS words FROM live
        WHERE (@id IS NULL OR book_id = @id) GROUP BY book_id`,
    )
    .all({ id: bookId ?? null }) as { book_id: string; words: number }[];
  return new Map(rows.map((r) => [r.book_id, r.words]));
}

export function listBooks(db: Db, options: { trashed: boolean; sort: BookSort }): Book[] {
  const rows = db
    .prepare(
      `SELECT * FROM books WHERE deleted_at IS ${options.trashed ? 'NOT NULL' : 'NULL'}
        ORDER BY updated_at DESC, id`,
    )
    .all() as RawBook[];
  const counts = wordCounts(db);
  const books = rows.map((row) => toBook(row, counts.get(row.id) ?? 0));
  if (options.sort === 'title') {
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    books.sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
  }
  return books;
}

export function getBook(db: Db, id: string): Book | null {
  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as RawBook | undefined;
  return row ? toBook(row, wordCounts(db, id).get(id) ?? 0) : null;
}

/** The raw `settings` JSON; the caller validates it with Zod. */
export function getBookSettingsJson(db: Db, id: string): string | null {
  const row = db.prepare('SELECT settings FROM books WHERE id = ?').get(id) as
    { settings: string } | undefined;
  return row ? row.settings : null;
}

export function insertBook(db: Db, body: CreateBookBody, now: string): Book {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO books (id, title, author, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, body.title, body.author ?? '', body.description ?? '', now, now);
  if (body.coverStyle) {
    db.prepare('UPDATE books SET settings = ? WHERE id = ?').run(
      mergeSettings(getBookSettingsJson(db, id), { cover: { style: body.coverStyle } }),
      id,
    );
  }
  const book = getBook(db, id);
  if (!book) throw new Error('Inserted book not found');
  return book;
}

/** Replaces only the given settings keys; the others (structure, display, foreshadow, …) are preserved. */
function mergeSettings(settingsJson: string | null, changes: Record<string, unknown>): string {
  return JSON.stringify({ ...parseSettingsObject(settingsJson), ...changes });
}

export interface BookUpdate {
  title?: string;
  author?: string;
  description?: string;
  coverAssetId?: string | null;
  coverStyle?: CoverStyle | null;
  structure?: StructureSettings;
  display?: DisplaySettings;
  foreshadow?: ForeshadowSettings;
}

export function updateBookFields(db: Db, id: string, update: BookUpdate, now: string): void {
  const columns: string[] = [];
  const values: (string | null)[] = [];
  if (update.title !== undefined) {
    columns.push('title = ?');
    values.push(update.title);
  }
  if (update.author !== undefined) {
    columns.push('author = ?');
    values.push(update.author);
  }
  if (update.description !== undefined) {
    columns.push('description = ?');
    values.push(update.description);
  }
  if (update.coverAssetId !== undefined) {
    columns.push('cover_asset_id = ?');
    values.push(update.coverAssetId);
  }
  if (
    update.coverStyle !== undefined ||
    update.structure !== undefined ||
    update.display !== undefined ||
    update.foreshadow !== undefined
  ) {
    const changes: Record<string, unknown> = {};
    if (update.coverStyle !== undefined) {
      changes.cover = update.coverStyle === null ? null : { style: update.coverStyle };
    }
    if (update.structure !== undefined) changes.structure = update.structure;
    if (update.display !== undefined) changes.display = update.display;
    if (update.foreshadow !== undefined) changes.foreshadow = update.foreshadow;
    columns.push('settings = ?');
    values.push(mergeSettings(getBookSettingsJson(db, id), changes));
  }
  columns.push('updated_at = ?');
  values.push(now);
  db.prepare(`UPDATE books SET ${columns.join(', ')} WHERE id = ?`).run(...values, id);
}

/** Trash and restore deliberately leave updated_at alone: it means "last edited". */
export function setBookDeletedAt(db: Db, id: string, deletedAt: string | null): void {
  db.prepare('UPDATE books SET deleted_at = ? WHERE id = ?').run(deletedAt, id);
}

/** Child rows (nodes, snapshots, assets) go with the book through ON DELETE CASCADE. */
export function deleteBook(db: Db, id: string): void {
  db.prepare('DELETE FROM books WHERE id = ?').run(id);
}
