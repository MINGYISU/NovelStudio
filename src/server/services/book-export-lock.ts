import { ApiError } from '../errors.ts';

/**
 * In-process registry of books whose cold backup is being written (M12, COLD-12).
 *
 * The export reads image files after it has taken its database snapshot, so a file the snapshot
 * lists must not disappear meanwhile. The only code that deletes asset files is the permanent
 * deletion of a book (`LibraryService.purge`), which refuses while a backup of that book runs.
 * Images are never replaced or deleted one by one: a new cover or header image is a new asset.
 * Any future code that removes asset files must call `assertBookNotExporting` first.
 */
const running = new Map<string, number>();

/** Marks a book as being exported; call the returned function once, when the export is over. */
export function beginBookExport(bookId: string): () => void {
  running.set(bookId, (running.get(bookId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (running.get(bookId) ?? 1) - 1;
    if (left <= 0) running.delete(bookId);
    else running.set(bookId, left);
  };
}

export function isBookExporting(bookId: string): boolean {
  return running.has(bookId);
}

export function assertBookNotExporting(bookId: string): void {
  if (isBookExporting(bookId)) {
    throw new ApiError(
      409,
      'BOOK_EXPORT_RUNNING',
      'A cold backup of this book is being written. Wait until it finishes, then try again.',
    );
  }
}
