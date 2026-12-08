import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from './connection.ts';
import { openSnapshotReader } from './snapshot-reader.ts';

describe('openSnapshotReader', () => {
  let dir: string;
  let main: Db;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novelstudio-snap-'));
    file = path.join(dir, 'test.db');
    main = openDatabase(file);
    main.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    main.prepare('INSERT INTO t (v) VALUES (?)').run('one');
  });

  afterEach(() => {
    main.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const count = (db: Db) => (db.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n;

  it('keeps seeing the data as it was when it was opened while the app keeps writing', async () => {
    const reader = openSnapshotReader(file);
    try {
      expect(count(reader.db)).toBe(1);
      main.prepare('INSERT INTO t (v) VALUES (?)').run('two');
      await new Promise((resolve) => setTimeout(resolve, 5));
      main.prepare('UPDATE t SET v = ? WHERE id = 1').run('changed');
      expect(count(main)).toBe(2);
      expect(count(reader.db)).toBe(1);
      expect((reader.db.prepare('SELECT v FROM t WHERE id = 1').get() as { v: string }).v).toBe(
        'one',
      );
    } finally {
      reader.close();
    }
    const after = openSnapshotReader(file);
    expect(count(after.db)).toBe(2);
    after.close();
  });

  it('cannot write', () => {
    const reader = openSnapshotReader(file);
    try {
      expect(() => reader.db.prepare('INSERT INTO t (v) VALUES (?)').run('x')).toThrow();
    } finally {
      reader.close();
    }
  });

  it('does not stop the app from writing, and checkpoints normally once closed', () => {
    const reader = openSnapshotReader(file);
    main.prepare('INSERT INTO t (v) VALUES (?)').run('while open');
    expect(count(main)).toBe(2);
    reader.close();
    expect(() => main.pragma('wal_checkpoint(TRUNCATE)')).not.toThrow();
    expect(count(main)).toBe(2);
  });

  it('refuses a file that does not exist without creating it', () => {
    expect(() => openSnapshotReader(path.join(dir, 'missing.db'))).toThrow();
    expect(fs.existsSync(path.join(dir, 'missing.db'))).toBe(false);
  });
});
