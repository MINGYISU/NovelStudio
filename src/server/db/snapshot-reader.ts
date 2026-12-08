import Database from 'better-sqlite3';
import type { Db } from './connection.ts';

/**
 * A second, read-only connection that keeps one read transaction open, so everything read through it
 * comes from a single point in time (a WAL snapshot) even while the app keeps saving and the export
 * awaits file writes between reads. better-sqlite3's `db.transaction()` is synchronous and cannot do
 * this: it must finish before the next tick.
 *
 * While it is open SQLite cannot checkpoint past its snapshot, so the WAL file may grow until it is
 * closed. An export is short compared with the hourly hot backup, which does not share this
 * connection (`VACUUM INTO` runs on the main one). A pending hot restore is applied at startup before
 * any connection exists, so the two never overlap. Always close it in a `finally`.
 */
export interface SnapshotReader {
  db: Db;
  close(): void;
}

export function openSnapshotReader(dbFile: string): SnapshotReader {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    db.pragma('busy_timeout = 5000');
    db.pragma('query_only = ON');
    db.exec('BEGIN');
    // A deferred transaction takes its snapshot at the first read, so read something now.
    db.prepare('SELECT COUNT(*) FROM sqlite_master').get();
  } catch (err) {
    db.close();
    throw err;
  }
  return {
    db,
    close() {
      try {
        if (db.inTransaction) db.exec('ROLLBACK');
      } finally {
        db.close();
      }
    },
  };
}
