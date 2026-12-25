import fs from 'node:fs';
import path from 'node:path';
import type { Book, CreateBookBody, PatchBookBody } from '../../shared/schemas/book.ts';
import { DEFAULT_LOCALE, usesChinesePreset } from '../../shared/schemas/locale.ts';
import { CHINESE_STRUCTURE } from '../../shared/schemas/structure.ts';
import type { DataPaths } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import { getAsset } from '../repos/assets.ts';
import { insertDefaultCategories } from '../repos/codex.ts';
import {
  deleteBook,
  getBook,
  insertBook,
  setBookDeletedAt,
  updateBookFields,
} from '../repos/books.ts';
import { assertBookNotExporting } from './book-export-lock.ts';
import { createHotBackup } from './hot-backup.ts';

export class LibraryService {
  constructor(
    private readonly db: Db,
    private readonly paths: DataPaths,
  ) {}

  /** A new book starts with the default Codex categories (CDX-01), in the same transaction. */
  create({ locale = DEFAULT_LOCALE, ...body }: CreateBookBody): Book {
    return this.db.transaction(() => {
      const now = new Date().toISOString();
      const book = insertBook(this.db, body, now);
      insertDefaultCategories(this.db, book.id, locale);
      // I18N-06: a book created in Chinese starts with the Chinese numbering preset.
      if (usesChinesePreset(locale)) {
        updateBookFields(this.db, book.id, { structure: CHINESE_STRUCTURE }, now);
        return this.requireBook(book.id);
      }
      return book;
    })();
  }

  requireBook(id: string): Book {
    const book = getBook(this.db, id);
    if (!book) throw new ApiError(404, 'NOT_FOUND', 'Book not found.');
    return book;
  }

  requireLiveBook(id: string): Book {
    const book = this.requireBook(id);
    if (book.deletedAt) throw new ApiError(409, 'BOOK_TRASHED', 'This book is in the trash.');
    return book;
  }

  update(id: string, patch: PatchBookBody): Book {
    const now = new Date().toISOString();
    // IMG-07: a replaced or removed cover or background keeps its file; unsaved text in an open
    // editor may still use it, which the server cannot see. Cleanup of unused images is a Later item.
    this.db.transaction(() => {
      const book = this.requireLiveBook(id);
      if (
        patch.coverAssetId !== undefined &&
        patch.coverAssetId !== null &&
        patch.coverAssetId !== book.coverAssetId
      ) {
        const asset = getAsset(this.db, patch.coverAssetId);
        if (!asset || asset.bookId !== id) {
          throw new ApiError(400, 'INVALID_COVER', 'Cover must be an image uploaded to this book.');
        }
      }
      const background = patch.display?.backgroundImageAssetId;
      if (
        background !== undefined &&
        background !== null &&
        background !== book.display.backgroundImageAssetId
      ) {
        const asset = getAsset(this.db, background);
        if (!asset || asset.bookId !== id) {
          throw new ApiError(
            400,
            'INVALID_BACKGROUND',
            'The background must be an image uploaded to this book.',
          );
        }
      }
      updateBookFields(this.db, id, patch, now);
    })();
    return this.requireBook(id);
  }

  trash(id: string): Book {
    this.requireLiveBook(id);
    setBookDeletedAt(this.db, id, new Date().toISOString());
    return this.requireBook(id);
  }

  restore(id: string): Book {
    const book = this.requireBook(id);
    if (!book.deletedAt)
      throw new ApiError(409, 'BOOK_NOT_TRASHED', 'This book is not in the trash.');
    setBookDeletedAt(this.db, id, null);
    return this.requireBook(id);
  }

  /** Irreversible: needs the exact title, and a hot backup is taken first. */
  purge(id: string, confirmTitle: string | undefined): void {
    const book = this.requireBook(id);
    if (!book.deletedAt) {
      throw new ApiError(409, 'BOOK_NOT_TRASHED', 'Move the book to the trash before deleting it.');
    }
    if (confirmTitle !== book.title) {
      throw new ApiError(
        400,
        'CONFIRM_TITLE_MISMATCH',
        'Type the exact book title to delete it permanently.',
      );
    }
    assertBookNotExporting(book.id);
    createHotBackup(this.db, this.paths.backupsDir);
    this.db.transaction(() => deleteBook(this.db, id))();
    fs.rmSync(path.join(this.paths.assetsDir, book.id), { recursive: true, force: true });
  }
}
