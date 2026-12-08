import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  exportResponseSchema,
  importResponseSchema,
} from '../shared/schemas/cold-backup-settings.ts';
import { readConfig } from './config.ts';
import { ColdBackupService, verifyColdBackupPath } from './services/cold-backup.ts';
import { restoreColdBackup } from './services/cold-backup-restore.ts';
import { Harness, paragraphs } from './test-support.ts';

const T0 = Date.parse('2026-10-20T18:49:09.400Z');
let h: Harness;
let cold: string;

beforeEach(async () => {
  h = await new Harness().start();
  cold = path.join(h.tmp, 'cold');
  fs.mkdirSync(cold);
});
afterEach(async () => {
  await h.cleanup();
});

const service = (now = () => new Date(T0)) =>
  new ColdBackupService({ db: h.store.db, paths: h.store.paths, homedir: h.home, now });

async function bookWithText(title: string, text = 'Words that must come back.') {
  const book = await h.createBook(title);
  const node = await h.createNode(book.id, 'chapter', null, 'One');
  await h.saveContent(node.id, paragraphs(text), 0);
  return { book, node };
}

const bookFolder = (bookId: string) =>
  path.join(
    cold,
    fs.readdirSync(cold).find((n) => n.endsWith(bookId.slice(0, 8)))!,
  );

/** Names of the entries in a book's backup folder, without the hidden ones. */
const backupsOf = (bookId: string) => fs.readdirSync(bookFolder(bookId)).sort();

const mark = (offsetSeconds: number) => () => new Date(T0 + offsetSeconds * 1000);

describe('v2 export through the service and the API (COLD-02, COLD-12)', () => {
  it('writes a verified v2 folder per export and answers with where it is', async () => {
    const { book } = await bookWithText('Folder Novel');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    const res = await h.api('POST', `/api/books/${book.id}/cold-backup`, {});
    expect(res.statusCode).toBe(200);
    const { result } = exportResponseSchema.parse(res.json());
    expect(path.dirname(result.folder)).toBe(bookFolder(book.id));
    expect(path.basename(result.folder)).toMatch(
      /^\d{4}-\d{2}-\d{2}_\d{6}Z__Folder-Novel\.novelstudio$/,
    );
    expect(result.files).toBeGreaterThan(5);
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.stats).toMatchObject({ sections: 1 });
    expect(fs.existsSync(path.join(result.folder, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(result.folder, 'SHA256SUMS'))).toBe(true);
    expect(readConfig(h.dataDir).coldBackup.last[book.id]?.file).toBe(result.folder);

    const verified = await h.api('POST', '/api/cold-backup/verify', {});
    expect(verified.json().results).toMatchObject([
      { bookId: book.id, file: result.folder, ok: true, checksum: 'ok', problems: [] },
    ]);
  });

  it('exports all live books and reports each one', async () => {
    const a = await bookWithText('First');
    const b = await bookWithText('Second');
    const trashed = await h.createBook('In the trash');
    await h.api('DELETE', `/api/books/${trashed.id}`);
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    const res = await h.api('POST', '/api/cold-backup/all', {});
    const results = res.json<{
      results: { ok: boolean; bookId: string; result: { folder: string } }[];
    }>().results;
    expect(results.map((r) => r.bookId).sort()).toEqual([a.book.id, b.book.id].sort());
    expect(results.every((r) => r.ok && fs.existsSync(r.result.folder))).toBe(true);
    expect(fs.readdirSync(cold).some((n) => n.startsWith('In-the-trash'))).toBe(false);
  });

  it('keeps going when one book fails and says which', async () => {
    const a = await bookWithText('Fine');
    await bookWithText('Blocked');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    // A file where the book folder must go makes only that book fail.
    const suffix = (await h.api('GET', '/api/books'))
      .json<{ books: { id: string; title: string }[] }>()
      .books.find((b) => b.title === 'Blocked')!.id;
    fs.writeFileSync(path.join(cold, `Blocked__${suffix.slice(0, 8)}`), 'in the way');
    const res = await h.api('POST', '/api/cold-backup/all', {});
    const results = res.json<{ results: { ok: boolean; bookId: string; title: string }[] }>()
      .results;
    expect(results.find((r) => r.title === 'Fine')?.ok).toBe(true);
    expect(results.find((r) => r.title === 'Blocked')?.ok).toBe(false);
    expect(fs.existsSync(bookFolder(a.book.id))).toBe(true);
  });

  it('includes snapshots only when asked, and the setting is the default', async () => {
    const { book } = await bookWithText('Snap');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    const manifest = (folder: string) =>
      JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')) as {
        snapshotsIncluded: boolean;
      };
    const plain = await service(mark(0)).exportBook(book.id);
    expect(manifest(plain.folder).snapshotsIncluded).toBe(false);
    const asked = await service(mark(1)).exportBook(book.id, { includeSnapshots: true });
    expect(manifest(asked.folder).snapshotsIncluded).toBe(true);
    await h.api('PUT', '/api/settings/cold-backup', { includeSnapshots: true });
    const byDefault = await service(mark(2)).exportBook(book.id);
    expect(manifest(byDefault.folder).snapshotsIncluded).toBe(true);
  });
});

describe('retention counts v1 files and v2 folders together (COLD-06)', () => {
  it('never deletes by default', async () => {
    const { book } = await bookWithText('Keep All');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    for (let i = 0; i < 4; i++) await service(mark(i)).exportBook(book.id);
    expect(backupsOf(book.id)).toHaveLength(4);
  });

  it('keeps the newest N of this book, across both formats, and leaves everything else alone', async () => {
    const { book } = await bookWithText('Mixed');
    const other = await bookWithText('Another Book');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold, keepNewestPerBook: 3 });

    // Two old v1 files, then v2 folders; the first two v2 share a second, so `-2` must sort after it.
    service(mark(0)).exportBookV1(book.id);
    service(mark(1)).exportBookV1(book.id);
    await service(mark(2)).exportBook(other.book.id);
    const folder = bookFolder(book.id);
    const stray = path.join(folder, 'notes.txt');
    const unknown = path.join(folder, 'my-own-folder');
    const partial = path.join(folder, '.2026-10-20_184909Z__Mixed.novelstudio.partial-0a1b2c3d');
    const emptyBackupName = path.join(folder, '2026-10-20_100000Z__Mixed.novelstudio');
    const link = path.join(folder, '2026-10-20_100001Z__Mixed.novelstudio');
    fs.writeFileSync(stray, 'mine');
    fs.mkdirSync(unknown);
    fs.mkdirSync(partial);
    fs.mkdirSync(emptyBackupName); // looks like a backup but has no manifest: not a completed one
    fs.symlinkSync(bookFolder(other.book.id), link);

    const written: string[] = [];
    for (const at of [3, 3, 4, 5]) {
      written.push(path.basename((await service(mark(at)).exportBook(book.id)).folder));
    }

    const names = fs.readdirSync(folder);
    const completed = names.filter(
      (n) =>
        /\.novelstudio(\.json)?$/.test(n) &&
        !n.startsWith('.') &&
        n !== path.basename(link) &&
        n !== path.basename(emptyBackupName),
    );
    // Newest three of: 2 v1 files + 4 v2 folders are the last three v2 folders.
    expect(completed.sort()).toEqual(written.slice(1).sort());
    expect(names.filter((n) => n.endsWith('.sha256'))).toEqual([]);
    expect(fs.readFileSync(stray, 'utf8')).toBe('mine');
    expect(fs.existsSync(unknown)).toBe(true);
    expect(fs.existsSync(partial)).toBe(true);
    expect(fs.existsSync(emptyBackupName)).toBe(true);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(backupsOf(other.book.id)).toHaveLength(1);
  });

  it('removes the oldest v1 file with its sidecar when v2 folders have taken its place', async () => {
    const { book } = await bookWithText('Old Format');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold, keepNewestPerBook: 1 });
    const old = service(mark(0)).exportBookV1(book.id);
    const fresh = await service(mark(10)).exportBook(book.id);
    expect(fs.existsSync(old.file)).toBe(false);
    expect(fs.existsSync(old.checksumFile)).toBe(false);
    expect(fs.existsSync(fresh.folder)).toBe(true);
  });

  it("never counts or deletes another book's backups, or ones it cannot identify (Codex review #1)", async () => {
    const { book: a } = await bookWithText('First Book');
    // A second book whose id shares the first eight characters, so both use one book folder.
    const doc = JSON.parse(
      fs.readFileSync(
        path.resolve(
          import.meta.dirname,
          '../../tests/fixtures/cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
        ),
        'utf8',
      ),
    );
    doc.book.id = `${a.id.slice(0, 8)}-0000-4000-8000-000000000000`;
    const b = restoreColdBackup(h.store.db, h.store.paths, Buffer.from(JSON.stringify(doc))).book;
    expect(b.id).not.toBe(a.id);
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold, keepNewestPerBook: 1 });

    const ofA = await service(mark(0)).exportBook(a.id);
    // B's old v1 file whose sidecar is gone, and a newer folder holding only a manifest (a partial copy).
    const legacy = service(mark(1)).exportBookV1(b.id);
    fs.rmSync(legacy.checksumFile);
    const ofB = await service(mark(2)).exportBook(b.id);
    expect(path.dirname(ofB.folder)).toBe(path.dirname(ofA.folder));
    const copy = path.join(path.dirname(ofB.folder), '2026-10-21_000000Z__Copy.novelstudio');
    fs.mkdirSync(copy);
    fs.copyFileSync(path.join(ofB.folder, 'manifest.json'), path.join(copy, 'manifest.json'));

    const latest = await service(mark(3)).exportBook(b.id);
    expect(fs.existsSync(ofA.folder)).toBe(true); // the other book's only backup
    expect(fs.existsSync(legacy.file)).toBe(true); // cannot be identified without its sidecar
    expect(fs.existsSync(copy)).toBe(true); // incomplete: neither counted nor deleted
    expect(fs.existsSync(ofB.folder)).toBe(false); // B's own older backup
    expect(fs.existsSync(latest.folder)).toBe(true);
  });

  it('does not delete anything when the export fails', async () => {
    const { book } = await bookWithText('Safe');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold, keepNewestPerBook: 1 });
    const first = await service(mark(0)).exportBook(book.id);
    h.store.db.exec('DELETE FROM books');
    await expect(service(mark(1)).exportBook(book.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(fs.existsSync(first.folder)).toBe(true);
  });
});

describe('verifying either format (COLD-13)', () => {
  it('verifies a v2 folder and a v1 file through the same call', async () => {
    const { book } = await bookWithText('Both');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    const v1 = service(mark(0)).exportBookV1(book.id);
    const v2 = await service(mark(1)).exportBook(book.id);
    expect(await verifyColdBackupPath(v1.file)).toMatchObject({ ok: true, checksum: 'ok' });
    expect(await verifyColdBackupPath(v2.folder)).toMatchObject({ ok: true, checksum: 'ok' });
    expect((await verifyColdBackupPath(v2.folder)).stats).toEqual(v2.stats);
    expect(await verifyColdBackupPath(path.join(h.tmp, 'missing'))).toMatchObject({ ok: false });
  });

  it('reports a changed file in the newest backup', async () => {
    const { book } = await bookWithText('Changed');
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    const result = await service().exportBook(book.id);
    const dir = fs
      .readdirSync(path.join(result.folder, 'manuscript'))
      .find((n) => !n.endsWith('.json'))!;
    const file = path.join(result.folder, 'manuscript', dir, 'text.txt');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Words', 'Wards'));
    const res = await h.api('POST', '/api/cold-backup/verify', {});
    expect(res.json().results).toMatchObject([
      { bookId: book.id, ok: false, checksum: 'mismatch' },
    ]);
  });
});

describe('importing a backup folder from this computer (IMP-01, COLD-07)', () => {
  async function exported(title = 'Imported Novel') {
    const { book } = await bookWithText(title);
    await h.api('PUT', '/api/settings/cold-backup', { dir: cold });
    return { book, folder: (await service().exportBook(book.id)).folder };
  }

  it('restores the folder as a new book and says what changed', async () => {
    const { book, folder } = await exported();
    const res = await h.api('POST', '/api/import/cold-backup-folder', { path: folder });
    expect(res.statusCode).toBe(201);
    const body = importResponseSchema.parse(res.json());
    expect(body.remapped).toBe(true);
    expect(body.book.id).not.toBe(book.id);
    expect(body.book.title).toMatch(/^Imported Novel \(restored /);
    expect(body.warnings).toEqual([]);
    const tree = (await h.api('GET', `/api/books/${body.book.id}/tree`)).json<{
      nodes: { title: string }[];
    }>().nodes;
    expect(tree.map((n) => n.title)).toEqual(['One']);
  });

  it('uses the language of the request for the restored title', async () => {
    const { folder } = await exported('Zh Novel');
    const res = await h.api('POST', '/api/import/cold-backup-folder', {
      path: folder,
      locale: 'zh-CN',
    });
    expect(res.json().book.title).toMatch(/^Zh Novel（/);
  });

  it('asks before restoring a folder that no longer matches its checksums', async () => {
    const { folder } = await exported();
    const dir = fs.readdirSync(path.join(folder, 'manuscript')).find((n) => !n.endsWith('.json'))!;
    const file = path.join(folder, 'manuscript', dir, 'text.txt');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Words', 'Wards'));
    const before = (await h.api('GET', '/api/books')).json<{ books: unknown[] }>().books.length;

    const refused = await h.api('POST', '/api/import/cold-backup-folder', { path: folder });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('CHECKSUM_MISMATCH');
    expect((await h.api('GET', '/api/books')).json<{ books: unknown[] }>().books).toHaveLength(
      before,
    );

    const forced = await h.api('POST', '/api/import/cold-backup-folder', {
      path: folder,
      ignoreChecksum: true,
    });
    expect(forced.statusCode).toBe(201);
    // A flag, so the dialog can say it in the user's language (Codex review #12).
    expect(forced.json().checksumOverridden).toBe(true);
    expect(forced.json().warnings.join(' ')).not.toContain('SHA256SUMS');
  });

  it('refuses a relative path, a missing folder, a file and a folder that is not a backup', async () => {
    const { book } = await exported();
    const notBackup = path.join(h.tmp, 'plain');
    fs.mkdirSync(notBackup);
    fs.writeFileSync(path.join(h.tmp, 'file.txt'), 'x');
    const cases: [string, number, string][] = [
      ['relative/folder', 400, 'VALIDATION_ERROR'],
      [path.join(h.tmp, 'nope'), 400, 'INVALID_BACKUP'],
      [path.join(h.tmp, 'file.txt'), 400, 'INVALID_BACKUP'],
      [notBackup, 400, 'INVALID_BACKUP'],
    ];
    for (const [target, status, code] of cases) {
      const res = await h.api('POST', '/api/import/cold-backup-folder', { path: target });
      expect(res.statusCode, target).toBe(status);
      expect(res.json().error.code, target).toBe(code);
    }
    const books = (await h.api('GET', '/api/books')).json<{ books: { id: string }[] }>().books;
    expect(books.map((b) => b.id)).toEqual([book.id]);
  });
});

describe('module structure', () => {
  it('the v2 writer does not import the service module back (no import cycle)', () => {
    const source = fs.readFileSync(
      path.join(import.meta.dirname, 'services/cold-backup-v2-export.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/from '\.\/cold-backup\.ts'/);
    expect(source).toMatch(/from '\.\/cold-backup-common\.ts'/);
  });
});
