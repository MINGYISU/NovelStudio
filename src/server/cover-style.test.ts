import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Book } from '../shared/schemas/book.ts';
import { buildColdBackup } from './services/cold-backup.ts';
import { restoreColdBackup } from './services/cold-backup-restore.ts';
import { exportBookV2 } from './services/cold-backup-v2-export.ts';
import { restoreColdBackupFolder } from './services/cold-backup-v2-restore.ts';
import { Harness } from './test-support.ts';

let source: Harness;
let target: Harness;
beforeEach(async () => {
  source = await new Harness().start();
  target = await new Harness().start();
});
afterEach(async () => {
  await source.cleanup();
  await target.cleanup();
});

const read = async (h: Harness, id: string) =>
  (await h.api('GET', `/api/books/${id}`)).json<Book>();

const create = async (body: Record<string, unknown>) =>
  source.api('POST', '/api/books', { title: 'Covered', ...body });

describe('built-in covers (LIB-03, LIB-04, LIB-05)', () => {
  it('is chosen when the book is created, changed and cleared later', async () => {
    const response = await create({ coverStyle: 'lighthouse', locale: 'zh-CN' });
    expect(response.statusCode).toBe(201);
    const book = response.json<Book>();
    expect(book.coverStyle).toBe('lighthouse');
    // The Chinese numbering preset is written to the same settings object; both survive.
    expect((await read(source, book.id)).structure).toEqual(book.structure);

    await source.api('PATCH', `/api/books/${book.id}`, { coverStyle: 'plum' });
    expect((await read(source, book.id)).coverStyle).toBe('plum');
    expect((await read(source, book.id)).structure).toEqual(book.structure);

    await source.api('PATCH', `/api/books/${book.id}`, { coverStyle: null });
    expect((await read(source, book.id)).coverStyle).toBeNull();
  });

  it('is absent by default, and an unknown name is refused', async () => {
    expect((await create({})).json<Book>().coverStyle).toBeNull();
    expect((await create({ coverStyle: 'nope' })).statusCode).toBe(400);
  });

  it('reads an unknown stored name as the automatic cover', async () => {
    const book = (await create({ coverStyle: 'moon' })).json<Book>();
    source.store.db
      .prepare('UPDATE books SET settings = ? WHERE id = ?')
      .run(JSON.stringify({ cover: { style: 'from-a-newer-version' } }), book.id);
    expect((await read(source, book.id)).coverStyle).toBeNull();
  });

  it('survives a cold backup round trip, v1 file and v2 folder (COLD-09)', async () => {
    const book = (await create({ coverStyle: 'blossom' })).json<Book>();
    const ctx = { db: source.store.db, paths: source.store.paths, homedir: source.home };
    const file = path.join(source.tmp, 'book.json');
    fs.writeFileSync(
      file,
      JSON.stringify(
        buildColdBackup({ ...ctx, now: () => new Date() }, book.id, {
          includeSnapshots: false,
          now: new Date(),
        }),
      ),
    );
    const viaFile = restoreColdBackup(target.store.db, target.store.paths, fs.readFileSync(file));
    expect((await read(target, viaFile.book.id)).coverStyle).toBe('blossom');

    const cold = path.join(source.tmp, 'cold');
    fs.mkdirSync(cold);
    const { folder } = await exportBookV2({ ...ctx, now: () => new Date() }, book.id, cold, true, {
      includeSnapshots: false,
    });
    const other = await new Harness().start();
    try {
      const viaFolder = await restoreColdBackupFolder(other.store.db, other.store.paths, folder);
      expect((await read(other, viaFolder.book.id)).coverStyle).toBe('blossom');
    } finally {
      await other.cleanup();
    }
  });
});
