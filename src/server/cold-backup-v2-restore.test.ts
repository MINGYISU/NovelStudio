import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '../shared/schemas/book.ts';
import { DEFAULT_DISPLAY } from '../shared/schemas/display.ts';
import { BOOK_PATH, sectionFilePath, type V2Limits } from '../shared/cold-backup-v2-paths.ts';
import { bookFileSchema } from '../shared/schemas/cold-backup-v2.ts';
import { ApiError } from './errors.ts';
import { buildColdBackup } from './services/cold-backup.ts';
import { restoreColdBackup } from './services/cold-backup-restore.ts';
import { insertAsset } from './repos/assets.ts';
import { assetFilePath } from './services/assets.ts';
import { exportBookV2 } from './services/cold-backup-v2-export.ts';
import { FolderReader, V2ReadError } from './services/cold-backup-v2-reader.ts';
import { verifyColdBackupV2 } from './services/cold-backup-v2-verify.ts';
import { restoreColdBackupFolder } from './services/cold-backup-v2-restore.ts';
import { Harness, HOST, multipartBody, paragraphs, TINY_PNG } from './test-support.ts';

const FIXTURES = path.resolve(import.meta.dirname, '../../tests/fixtures');
const V1_FILE = path.join(
  FIXTURES,
  'cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
);
const SPLIT_SOURCE = path.join(FIXTURES, 'cold-backup-v2/split/source.json');
const T0 = new Date('2026-10-20T18:49:09.400Z');
const SPLIT_LIMITS: V2Limits = { maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 };

let source: Harness;
let target: Harness;
let cold: string;
beforeEach(async () => {
  source = await new Harness().start();
  target = await new Harness().start();
  cold = path.join(source.tmp, 'cold');
  fs.mkdirSync(cold);
});
afterEach(async () => {
  await source.cleanup();
  await target.cleanup();
});

const ctxOf = (h: Harness) => ({
  db: h.store.db,
  paths: h.store.paths,
  homedir: h.home,
  now: () => T0,
});

/** Puts a v1 fixture into the source database and writes it out as a v2 folder. */
async function exportFixture(
  file: string,
  limits?: V2Limits,
): Promise<{ folder: string; id: string }> {
  const id = restoreColdBackup(source.store.db, source.store.paths, fs.readFileSync(file)).book.id;
  const result = await exportBookV2(ctxOf(source), id, cold, true, {
    includeSnapshots: true,
    limits,
  });
  return { folder: result.folder, id };
}

const docOf = (h: Harness, bookId: string) =>
  JSON.parse(
    JSON.stringify(buildColdBackup(ctxOf(h), bookId, { includeSnapshots: true, now: T0 })),
  );

const count = (h: Harness, table: string): number =>
  (h.store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name));
}

/** The ids of every entity of a backup document (map-internal node ids are local to a map and keep their value). */
function entityIds(doc: ReturnType<typeof docOf>): string[] {
  type Section = { id: string; children: Section[] };
  const sections = (list: Section[]): string[] =>
    list.flatMap((s) => [s.id, ...sections(s.children)]);
  return [
    doc.book.id,
    ...sections(doc.manuscript),
    ...sections(doc.trash),
    ...doc.assets.map((a: { id: string }) => a.id),
    ...doc.snapshots.map((x: { id: string }) => x.id),
    ...doc.codex.categories.map((x: { id: string }) => x.id),
    ...doc.codex.entries.map((x: { id: string }) => x.id),
    ...doc.maps.map((x: { id: string }) => x.id),
    ...doc.foreshadows.flatMap((f: { id: string; occurrences: { id: string }[] }) => [
      f.id,
      ...f.occurrences.map((o) => o.id),
    ]),
  ];
}

async function refused(run: Promise<unknown>): Promise<ApiError> {
  try {
    await run;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the restore to be refused');
}

describe('restoreColdBackupFolder: round trip (COLD-07, COLD-12)', () => {
  const cases: [string, string, V2Limits | undefined][] = [
    ['the v1 fixture, default limits', V1_FILE, undefined],
    ['the v1 fixture, tiny limits (parts, side files, continuations)', V1_FILE, SPLIT_LIMITS],
    ['the enlarged source, tiny limits', SPLIT_SOURCE, SPLIT_LIMITS],
  ];
  for (const [name, file, limits] of cases) {
    it(`restores every entity into an empty data folder: ${name}`, async () => {
      const { folder, id } = await exportFixture(file, limits);
      const result = await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
      expect(result.remapped).toBe(false);
      expect(result.book.id).toBe(id);
      // Same ids, same text, same maps, codex, threads, snapshots and images as the source book.
      expect(docOf(target, id)).toEqual(docOf(source, id));
      const sourceImages = filesUnder(path.join(source.store.paths.assetsDir, id)).sort();
      const targetImages = filesUnder(path.join(target.store.paths.assetsDir, id)).sort();
      expect(sourceImages.length).toBeGreaterThan(0);
      expect(targetImages.map((f) => path.basename(f))).toEqual(
        sourceImages.map((f) => path.basename(f)),
      );
      for (const [i, f] of targetImages.entries()) {
        expect(fs.readFileSync(f).equals(fs.readFileSync(sourceImages[i]!))).toBe(true);
      }
    });
  }

  it('restores into a database that already holds the book: every id is new, nothing is overwritten', async () => {
    const { folder, id } = await exportFixture(V1_FILE, SPLIT_LIMITS);
    const before = docOf(source, id);
    const booksBefore = count(source, 'books');
    const result = await restoreColdBackupFolder(source.store.db, source.store.paths, folder, {
      now: T0,
    });
    expect(result.remapped).toBe(true);
    expect(result.book.id).not.toBe(id);
    expect(result.book.title).toContain('(restored');
    expect(count(source, 'books')).toBe(booksBefore + 1);
    expect(docOf(source, id)).toEqual(before);

    const copy = docOf(source, result.book.id);
    expect(copy.stats).toEqual(before.stats);
    expect(copy.manuscript.length).toBe(before.manuscript.length);
    const originalIds = new Set(entityIds(before));
    const copyIds = entityIds(copy);
    expect(copyIds.length).toBe(originalIds.size);
    expect(copyIds.filter((x) => originalIds.has(x))).toEqual([]);
    // Each book has its own image files.
    expect(filesUnder(path.join(source.store.paths.assetsDir, result.book.id)).length).toBe(
      filesUnder(path.join(source.store.paths.assetsDir, id)).length,
    );
  });

  it('keeps the writing-area background, and its image resolves in the restored book (DISP-02)', async () => {
    const book = await source.createBook('Painted pages');
    const form = multipartBody([{ name: 'file', filename: 'paper.png', data: TINY_PNG }]);
    const uploaded = await source.app.inject({
      method: 'POST',
      url: `/api/books/${book.id}/assets`,
      ...form,
    });
    const assetId = uploaded.json<{ id: string }>().id;
    const display = {
      ...DEFAULT_DISPLAY,
      theme: 'sepia' as const,
      backgroundColor: '#99ccff',
      backgroundImageAssetId: assetId,
      backgroundImageOpacity: 0.55,
    };
    expect((await source.api('PATCH', `/api/books/${book.id}`, { display })).statusCode).toBe(200);
    const { folder } = await exportBookV2(ctxOf(source), book.id, cold, true, {
      includeSnapshots: false,
    });

    // Into an empty data folder the ids stay; next to the original they are all new.
    for (const h of [target, source]) {
      const result = await restoreColdBackupFolder(h.store.db, h.store.paths, folder, { now: T0 });
      expect(result.remapped).toBe(h === source);
      const restored = (await h.api('GET', `/api/books/${result.book.id}`)).json<Book>().display;
      const newId = restored.backgroundImageAssetId!;
      expect(restored).toEqual({ ...display, backgroundImageAssetId: newId });
      expect(newId === assetId).toBe(h === target);
      const image = await h.app.inject({
        url: `/assets/${result.book.id}/${newId}`,
        headers: HOST,
      });
      expect(image.statusCode).toBe(200);
      expect(image.rawPayload.equals(TINY_PNG)).toBe(true);
    }
  });

  it('gives the same book as restoring the v1 file of the same database', async () => {
    const { folder, id } = await exportFixture(V1_FILE);
    const v1 = path.join(source.tmp, 'v1.json');
    fs.writeFileSync(
      v1,
      JSON.stringify(buildColdBackup(ctxOf(source), id, { includeSnapshots: true, now: T0 })),
    );
    const viaFile = restoreColdBackup(target.store.db, target.store.paths, fs.readFileSync(v1));
    const other = await new Harness().start();
    try {
      const viaFolder = await restoreColdBackupFolder(other.store.db, other.store.paths, folder);
      expect(viaFolder.warnings).toEqual(viaFile.warnings);
      expect(docOf(other, id)).toEqual(docOf(target, id));
    } finally {
      await other.cleanup();
    }
  });
});

describe('restoreColdBackupFolder: failure and override rules (COLD-15)', () => {
  it('a failed restore leaves the books, rows and image files exactly as they were', async () => {
    const { folder } = await exportFixture(V1_FILE, SPLIT_LIMITS);
    // A trigger makes the insert of the maps fail after the sections, images and codex went in.
    target.store.db.exec(
      "CREATE TRIGGER fail_maps BEFORE INSERT ON maps BEGIN SELECT RAISE(ABORT, 'boom'); END;",
    );
    const tables = ['books', 'nodes', 'assets', 'codex_entries', 'snapshots', 'foreshadows'];
    const before = tables.map((t) => count(target, t));
    await expect(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder),
    ).rejects.toThrow();
    expect(tables.map((t) => count(target, t))).toEqual(before);
    expect(filesUnder(target.store.paths.assetsDir)).toEqual([]);
  });

  /** Changes one letter of a section's text without touching sizes or SHA256SUMS. */
  function changeOneLetter(folder: string): void {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
    expect(manifest.formatVersion).toBe(2);
    for (const entry of fs.readdirSync(path.join(folder, 'manuscript'), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(folder, sectionFilePath('manuscript', entry.name, 'text.txt'));
      const text = fs.readFileSync(file, 'utf8');
      const at = text.search(/[a-z]/);
      if (at < 0) continue;
      fs.writeFileSync(
        file,
        text.slice(0, at) + (text[at] === 'q' ? 'z' : 'q') + text.slice(at + 1),
      );
      return;
    }
    throw new Error('no section with text in the fixture');
  }

  it('a changed file in an otherwise complete backup asks first, then restores with a warning', async () => {
    const { folder } = await exportFixture(V1_FILE);
    changeOneLetter(folder);
    const error = await refused(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder),
    );
    expect(error.code).toBe('CHECKSUM_MISMATCH');
    expect(error.statusCode).toBe(409);
    expect(count(target, 'books')).toBe(0);

    const result = await restoreColdBackupFolder(target.store.db, target.store.paths, folder, {
      ignoreChecksum: true,
    });
    expect(result.checksumOverridden).toBe(true);
    expect(result.warnings.join(' ')).not.toContain('SHA256SUMS');
    expect(count(target, 'books')).toBe(1);
  });

  it('a missing part, an unlisted file and an unreadable record can never be overridden', async () => {
    const damage: [string, (folder: string) => void][] = [
      ['a file is missing', (f) => fs.rmSync(path.join(f, 'book.json'))],
      ['an unlisted file', (f) => fs.writeFileSync(path.join(f, 'extra.txt'), 'x')],
      [
        'an invalid record',
        (f) => {
          const file = path.join(f, 'foreshadows.jsonl');
          fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"id"', '"idx"'));
        },
      ],
      [
        'a symbolic link',
        (f) => {
          fs.rmSync(path.join(f, 'README.txt'));
          fs.symlinkSync(path.join(f, 'book.json'), path.join(f, 'README.txt'));
        },
      ],
    ];
    for (const [label, apply] of damage) {
      const { folder } = await exportFixture(V1_FILE);
      const copy = path.join(source.tmp, `damaged-${label.replace(/\W+/g, '-')}`);
      fs.cpSync(folder, copy, { recursive: true });
      apply(copy);
      const error = await refused(
        restoreColdBackupFolder(target.store.db, target.store.paths, copy, {
          ignoreChecksum: true,
        }),
      );
      expect(error.code, label).toBe('INVALID_BACKUP');
      expect(count(target, 'books'), label).toBe(0);
      expect(filesUnder(target.store.paths.assetsDir), label).toEqual([]);
      fs.rmSync(path.join(cold), { recursive: true, force: true });
      fs.mkdirSync(cold);
      // A fresh source book each time: the database still holds the previous one under the same ids.
      source.store.db.exec('DELETE FROM books');
    }
  });

  it('a newer format version is refused with its own code, even with the override', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const file = path.join(folder, 'manifest.json');
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace('"formatVersion": 2', '"formatVersion": 3'),
    );
    const error = await refused(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder, {
        ignoreChecksum: true,
      }),
    );
    expect(error.code).toBe('UNSUPPORTED_FORMAT_VERSION');
    expect(count(target, 'books')).toBe(0);
  });

  it('refuses a v1 file path, a symbolic link to a backup, and a folder that is not a backup', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const link = path.join(source.tmp, 'link');
    fs.symlinkSync(folder, link);
    const empty = path.join(source.tmp, 'empty');
    fs.mkdirSync(empty);
    for (const candidate of [link, empty, V1_FILE, path.join(source.tmp, 'missing')]) {
      const error = await refused(
        restoreColdBackupFolder(target.store.db, target.store.paths, candidate, {
          ignoreChecksum: true,
        }),
      );
      expect(error.code, candidate).toBe('INVALID_BACKUP');
    }
    expect(count(target, 'books')).toBe(0);
  });
});

describe('restoreColdBackupFolder: review follow-up (Opus 5.5)', () => {
  /** Changes one letter in every section's text.txt without touching sizes or SHA256SUMS. */
  function changeEveryText(folder: string): number {
    let changed = 0;
    for (const dir of fs.readdirSync(path.join(folder, 'manuscript'))) {
      if (dir.endsWith('.json')) continue;
      const file = path.join(folder, sectionFilePath('manuscript', dir, 'text.txt'));
      const text = fs.readFileSync(file, 'utf8');
      if (!text.includes('abc')) continue;
      fs.writeFileSync(file, text.replace('abc', 'abd'));
      changed += 1;
    }
    return changed;
  }

  it('a structure problem behind more than 25 changed files is still a structure problem', async () => {
    const book = await source.createBook('Many');
    for (let i = 0; i < 30; i++) {
      const node = await source.createNode(book.id, 'chapter', null, `C${i}`);
      await source.saveContent(node.id, paragraphs('abc words'), 0);
    }
    const { folder } = await exportBookV2(ctxOf(source), book.id, cold, true, {
      includeSnapshots: false,
    });
    expect(changeEveryText(folder)).toBe(30);
    // Not part of this backup and not listed: a structure problem found after the 30 changed files.
    fs.writeFileSync(path.join(folder, 'snapshots.jsonl'), '{}\n');

    const verified = await verifyColdBackupV2(folder);
    expect(verified.issues.some((i) => i.kind === 'structure')).toBe(true);
    expect(verified.stats).toBeNull();
    const error = await refused(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder, {
        ignoreChecksum: true,
      }),
    );
    expect(error.code).toBe('INVALID_BACKUP');
    expect(count(target, 'books')).toBe(0);
  });

  /** Runs `change` on the restore's own read of the folder, after the verification has passed. */
  function changeAfterVerification(change: () => void) {
    const original = FolderReader.open.bind(FolderReader);
    let calls = 0;
    return vi.spyOn(FolderReader, 'open').mockImplementation(async (root: string) => {
      calls += 1;
      if (calls === 2) change();
      return original(root);
    });
  }

  it('a text file changed after the verification is never restored, even with the override', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const dir = fs
      .readdirSync(path.join(folder, 'manuscript'))
      .filter((d) => !d.endsWith('.json'))
      .find((d) =>
        /[a-z]/.test(
          fs.readFileSync(path.join(folder, sectionFilePath('manuscript', d, 'text.txt')), 'utf8'),
        ),
      )!;
    const rel = sectionFilePath('manuscript', dir, 'text.txt');
    const file = path.join(folder, rel);
    const original = fs.readFileSync(file, 'utf8');
    const at = original.search(/[a-z]/);
    const edited =
      original.slice(0, at) + (original[at] === 'q' ? 'z' : 'q') + original.slice(at + 1);

    for (const ignoreChecksum of [false, true]) {
      fs.writeFileSync(file, original);
      const spy = changeAfterVerification(() => fs.writeFileSync(file, edited));
      try {
        const error = await refused(
          restoreColdBackupFolder(target.store.db, target.store.paths, folder, { ignoreChecksum }),
        );
        expect(error.message).toContain('changed while the backup was being read');
        expect(error.code).toBe('BACKUP_CHANGED_WHILE_READING');
        expect(error.statusCode).toBe(409);
      } finally {
        spy.mockRestore();
      }
      expect(count(target, 'books')).toBe(0);
    }
  });

  it('a late change with a matching new SHA256SUMS line is refused too (Codex review #4)', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const bookFile = path.join(folder, 'book.json');
    const sums = path.join(folder, 'SHA256SUMS');
    const spy = changeAfterVerification(() => {
      const before = fs.readFileSync(bookFile);
      // Same length, so only the hash can tell (a size change is refused earlier).
      const after = Buffer.from(before.toString('utf8').replace('Lantern', 'Lanterm'), 'utf8');
      expect(after.length).toBe(before.length);
      const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
      fs.writeFileSync(bookFile, after);
      fs.writeFileSync(sums, fs.readFileSync(sums, 'utf8').replace(sha(before), sha(after)));
    });
    try {
      const error = await refused(
        restoreColdBackupFolder(target.store.db, target.store.paths, folder),
      );
      expect(error.code).toBe('BACKUP_CHANGED_WHILE_READING');
    } finally {
      spy.mockRestore();
    }
    expect(count(target, 'books')).toBe(0);
    expect(count(target, 'assets')).toBe(0);
    expect(filesUnder(target.store.paths.assetsDir)).toEqual([]);
  });

  it('an image changed after the verification stops the restore and leaves no staged files', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const image = fs.readdirSync(path.join(folder, 'images')).find((n) => n.endsWith('.png'))!;
    const file = path.join(folder, 'images', image);
    const spy = changeAfterVerification(() => {
      const data = fs.readFileSync(file);
      data[data.length - 1] = data[data.length - 1]! ^ 0xff;
      fs.writeFileSync(file, data);
    });
    try {
      const error = await refused(
        restoreColdBackupFolder(target.store.db, target.store.paths, folder),
      );
      expect(error.code).toBe('BACKUP_CHANGED_WHILE_READING');
    } finally {
      spy.mockRestore();
    }
    expect(count(target, 'books')).toBe(0);
    expect(count(target, 'assets')).toBe(0);
    expect(filesUnder(target.store.paths.assetsDir)).toEqual([]);
  });

  it('restores an image larger than the upload limit, as a v1 file would', async () => {
    const book = await source.createBook('Big picture');
    const data = Buffer.concat([TINY_PNG, Buffer.alloc(21 * 1024 * 1024, 7)]);
    const row = {
      id: crypto.randomUUID(),
      bookId: book.id,
      fileName: 'big.png',
      mime: 'image/png' as const,
      bytes: data.length,
      sha256: crypto.createHash('sha256').update(data).digest('hex'),
      createdAt: new Date(T0).toISOString(),
    };
    const file = assetFilePath(source.store.paths.assetsDir, row);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    insertAsset(source.store.db, row);
    const { folder } = await exportBookV2(ctxOf(source), book.id, cold, true, {
      includeSnapshots: false,
    });

    const result = await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    expect(result.warnings).toEqual([]);
    const restored = assetFilePath(target.store.paths.assetsDir, row);
    expect(fs.readFileSync(restored).equals(data)).toBe(true);
  }, 60_000);
});

describe('restoreColdBackupFolder: Codex review follow-up', () => {
  /** The v1 fixture with a leading U+FEFF in a long paragraph and in a map's stored data. */
  function fixtureWithLeadingFeff(): string {
    const doc = JSON.parse(fs.readFileSync(V1_FILE, 'utf8'));
    type Node = { content?: Node[]; type?: string; text?: string };
    type Section = { content: Node | null; children: Section[] };
    const firstText = (sections: Section[]): Node | undefined => {
      for (const s of sections) {
        const text = s.content?.content?.[0]?.content?.find((n) => n.type === 'text');
        if (text) return text;
        const deeper = firstText(s.children);
        if (deeper) return deeper;
      }
      return undefined;
    };
    // Long enough to move to a side file under SPLIT_LIMITS.
    firstText(doc.manuscript)!.text = '﻿' + 'The rain had stopped. '.repeat(100);
    doc.maps[0].rawData = '﻿' + doc.maps[0].rawData;
    const file = path.join(source.tmp, 'feff.novelstudio.json');
    fs.writeFileSync(file, JSON.stringify(doc));
    return file;
  }

  it('keeps a leading U+FEFF in side files and map data (#6)', async () => {
    const { folder, id } = await exportFixture(fixtureWithLeadingFeff(), SPLIT_LIMITS);
    expect(fs.readdirSync(path.join(folder, 'blobs')).length).toBeGreaterThan(0);
    await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    const restored = docOf(target, id);
    expect(restored).toEqual(docOf(source, id));
    expect(JSON.stringify(restored.manuscript)).toContain('\uFEFFThe rain had stopped.');
    const map = restored.maps.find((m: { rawData?: string }) => m.rawData !== undefined);
    expect(map.rawData.startsWith('﻿')).toBe(true);
  });

  it('leaves no image behind when the folder flush after an image fails (#7)', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const assetsDir = target.store.paths.assetsDir;
    let renamed = 0;
    let armed = false;
    const realRename = fs.renameSync.bind(fs);
    const realFsync = fs.fsyncSync.bind(fs);
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      realRename(from, to);
      if (String(to).startsWith(assetsDir) && ++renamed === 2) armed = true;
    });
    const fsync = vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (armed) {
        armed = false;
        throw Object.assign(new Error('injected flush failure'), { code: 'EIO' });
      }
      realFsync(fd);
    });
    try {
      await expect(
        restoreColdBackupFolder(target.store.db, target.store.paths, folder),
      ).rejects.toThrow('injected flush failure');
    } finally {
      rename.mockRestore();
      fsync.mockRestore();
    }
    expect(renamed).toBe(2);
    expect(count(target, 'books')).toBe(0);
    expect(count(target, 'assets')).toBe(0);
    expect(filesUnder(assetsDir)).toEqual([]);
  });

  it('never reads through a file swapped for a symbolic link after the scan (#5)', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const outside = path.join(source.tmp, 'outside.json');
    fs.copyFileSync(path.join(folder, BOOK_PATH), outside);
    const reader = await FolderReader.open(folder);
    fs.rmSync(path.join(folder, BOOK_PATH));
    fs.symlinkSync(outside, path.join(folder, BOOK_PATH));
    const error = await reader.json(BOOK_PATH, bookFileSchema, reader.manifest.files.book).then(
      () => null,
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(V2ReadError);
    expect((error as V2ReadError).kind).toBe('structure');
    expect((error as V2ReadError).message).toContain('symbolic link');
  });

  it('reports a .DS_Store symbolic link instead of skipping it (#5)', async () => {
    const { folder } = await exportFixture(V1_FILE);
    fs.symlinkSync(path.join(source.tmp), path.join(folder, 'manuscript', '.DS_Store'));
    const verified = await verifyColdBackupV2(folder);
    expect(verified.issues.some((i) => i.kind === 'structure')).toBe(true);
    expect(verified.problems.join(' ')).toContain('.DS_Store is a symbolic link');
    fs.rmSync(path.join(folder, 'manuscript', '.DS_Store'));
    fs.writeFileSync(path.join(folder, 'manuscript', '.DS_Store'), 'Finder');
    expect((await verifyColdBackupV2(folder)).ok).toBe(true);
  });

  it('round-trips ids that differ only in letter case, as v1 does (#10)', async () => {
    let text = fs.readFileSync(V1_FILE, 'utf8');
    const doc = JSON.parse(text);
    const [s1, s2] = doc.manuscript as { id: string }[];
    const [m1, m2] = doc.maps as { id: string }[];
    // Every reference follows: the ids are replaced throughout the file.
    text = text.replaceAll(s2!.id, s1!.id.toUpperCase()).replaceAll(m2!.id, m1!.id.toUpperCase());
    const file = path.join(source.tmp, 'case.novelstudio.json');
    fs.writeFileSync(file, text);

    const { folder, id } = await exportFixture(file, SPLIT_LIMITS);
    await restoreColdBackupFolder(target.store.db, target.store.paths, folder);
    const restored = docOf(target, id);
    expect(restored).toEqual(docOf(source, id));
    const sectionIds = restored.manuscript.map((s: { id: string }) => s.id);
    expect(sectionIds).toContain(s1!.id);
    expect(sectionIds).toContain(s1!.id.toUpperCase());
    expect(restored.maps.map((m: { id: string }) => m.id)).toEqual(
      expect.arrayContaining([m1!.id, m1!.id.toUpperCase()]),
    );
  });

  it('refuses invalid UTF-8 in a JSON file, even with the override (#8)', async () => {
    const { folder } = await exportFixture(V1_FILE);
    const bookFile = path.join(folder, 'book.json');
    const bytes = fs.readFileSync(bookFile);
    bytes[bytes.indexOf('Lantern') + 1] = 0xff;
    fs.writeFileSync(bookFile, bytes);
    const verified = await verifyColdBackupV2(folder);
    expect(verified.issues.some((i) => i.kind === 'structure')).toBe(true);
    expect(verified.problems.join(' ')).toContain('book.json is not valid UTF-8');
    const error = await refused(
      restoreColdBackupFolder(target.store.db, target.store.paths, folder, {
        ignoreChecksum: true,
      }),
    );
    expect(error.code).toBe('INVALID_BACKUP');
    expect(count(target, 'books')).toBe(0);
  });
});
