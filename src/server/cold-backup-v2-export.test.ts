import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLD_BACKUP_V2_README,
  entryDirName,
  imagePath,
  indexPagePath,
  mapFilePath,
  sectionFilePath,
  type V2Limits,
} from '../shared/cold-backup-v2-paths.ts';
import { JsonlWriter, FolderWriter, type ExportStage } from './services/cold-backup-v2-files.ts';
import { RecordTooLargeError } from '../shared/cold-backup-v2-records.ts';
import type { ColdBackupDoc } from '../shared/schemas/cold-backup.ts';
import {
  bookFileSchema,
  categoryRecordSchema,
  contentFromRecords,
  entryRecordSchema,
  foreshadowRecordSchema,
  imageIndexPageSchema,
  mapFileSchema,
  mapIndexPageSchema,
  sectionFileSchema,
  sectionIndexPageSchema,
  snapshotRecordSchema,
  warningRecordSchema,
  type FileInfo,
} from '../shared/schemas/cold-backup-v2.ts';
import { ApiError } from './errors.ts';
import { readConfig } from './config.ts';
import { insertAsset } from './repos/assets.ts';
import { deleteBook } from './repos/books.ts';
import { buildColdBackup } from './services/cold-backup.ts';
import { restoreColdBackup } from './services/cold-backup-restore.ts';
import { exportBookV2, mapExportError } from './services/cold-backup-v2-export.ts';
import { FolderReader } from './services/cold-backup-v2-reader.ts';
import { verifyColdBackupV2 } from './services/cold-backup-v2-verify.ts';
import { Harness, multipartBody, paragraphs, TINY_PNG } from './test-support.ts';

const FIXTURES = path.resolve(import.meta.dirname, '../../tests/fixtures');
const V1_FILE = path.join(
  FIXTURES,
  'cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
);
const GOLDEN = path.join(FIXTURES, 'cold-backup-v2');
const SPLIT_SOURCE = path.join(GOLDEN, 'split/source.json');
const FOLDER = '2026-10-20_184909Z__The-Lantern-Road.novelstudio';
const T0 = new Date('2026-10-20T18:49:09.400Z');
const SPLIT_LIMITS: V2Limits = { maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 };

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

const ctx = (now: () => Date = () => T0) => ({
  db: h.store.db,
  paths: h.store.paths,
  homedir: h.home,
  now,
});

/** Every file under a folder, relative path to bytes. */
function readTree(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else out.set(rel, fs.readFileSync(path.join(dir, entry.name)));
    }
  };
  walk(root, '');
  return out;
}

/** Restores a v1-shaped document into the test database; ids are kept because the database is empty. */
function restoreDoc(file: string): string {
  return restoreColdBackup(h.store.db, h.store.paths, fs.readFileSync(file)).book.id;
}

type V1Shape = Pick<
  ColdBackupDoc,
  | 'stats'
  | 'warnings'
  | 'book'
  | 'manuscript'
  | 'trash'
  | 'codex'
  | 'maps'
  | 'foreshadows'
  | 'assets'
  | 'snapshots'
>;

/** Reads a folder with the production reader and rebuilds the v1 document it stands for. */
async function readV1Shape(folder: string): Promise<V1Shape> {
  const reader = await FolderReader.open(folder);
  const { files } = reader.manifest;
  const collect = async <T>(
    collection: 'manuscript' | 'trash' | 'maps' | 'images',
    first: FileInfo,
    parse: (v: unknown) => { entries: T[]; next: FileInfo | null },
  ): Promise<T[]> => {
    const out: T[] = [];
    let info: FileInfo | null = first;
    for (let page = 1; info; page++) {
      const current = JSON.parse(
        fs.readFileSync(path.join(folder, indexPagePath(collection, page)), 'utf8'),
      ) as unknown;
      const parsed = parse(current);
      out.push(...parsed.entries);
      info = parsed.next;
    }
    return out;
  };
  const readSections = async (collection: 'manuscript' | 'trash', first: FileInfo) => {
    const entries = await collect(collection, first, (v) => sectionIndexPageSchema.parse(v));
    const roots: Record<string, unknown>[] = [];
    const stack: Record<string, unknown>[] = [];
    for (const entry of entries) {
      const section = await reader.json(
        sectionFilePath(collection, entry.dir, 'section.json'),
        sectionFileSchema,
      );
      let content: Record<string, unknown> | null = null;
      if (section.content !== null) {
        const records: unknown[] = [];
        for await (const r of reader.records(
          sectionFilePath(collection, entry.dir, 'content.jsonl'),
          section.content,
        ))
          records.push(r);
        content = contentFromRecords(section.contentForm!, records);
      }
      const plain = await reader.text(
        sectionFilePath(collection, entry.dir, 'text.txt'),
        section.text,
      );
      const { text, content: _c, contentForm, deletedAt, originalParentId, ...fields } = section;
      void [text, _c, contentForm];
      const node: Record<string, unknown> = {
        ...fields,
        plainText: plain.slice(0, -1),
        content,
        children: [],
      };
      if (collection === 'trash' && entry.depth === 0) {
        node['deletedAt'] = deletedAt;
        node['originalParentId'] = originalParentId;
      }
      if (entry.depth === 0) roots.push(node);
      else (stack[entry.depth - 1]!['children'] as unknown[]).push(node);
      stack[entry.depth] = node;
      stack.length = entry.depth + 1;
    }
    return roots;
  };
  const all = async (logical: string, info: FileInfo) => {
    const out: unknown[] = [];
    for await (const r of reader.records(logical, info)) out.push(r);
    return out;
  };

  const maps = [];
  for (const [i, entry] of (
    await collect('maps', files.maps, (v) => mapIndexPageSchema.parse(v))
  ).entries()) {
    const map = await reader.json(mapFilePath(entry.dir, 'map.json'), mapFileSchema);
    const out: Record<string, unknown> = {
      id: map.id,
      title: map.title,
      template: map.template,
      position: i,
      createdAt: map.createdAt,
      updatedAt: map.updatedAt,
      data: {
        ...map.view,
        nodes: await all(mapFilePath(entry.dir, 'nodes.jsonl'), map.nodes),
        edges: await all(mapFilePath(entry.dir, 'edges.jsonl'), map.edges),
      },
    };
    if (map.raw) out['rawData'] = await reader.text(mapFilePath(entry.dir, 'raw.txt'), map.raw);
    maps.push(out);
  }

  const assets = [];
  for (const entry of await collect('images', files.images, (v) => imageIndexPageSchema.parse(v))) {
    const chunks: Buffer[] = [];
    for await (const c of reader.chunks(imagePath(entry.id, entry.mime), entry.file))
      chunks.push(c);
    assets.push({
      id: entry.id,
      fileName: entry.fileName,
      mime: entry.mime,
      bytes: entry.bytes,
      sha256: entry.sha256,
      dataBase64: Buffer.concat(chunks).toString('base64'),
    });
  }

  return {
    stats: reader.manifest.stats,
    warnings: files.warnings
      ? (await all('warnings.jsonl', files.warnings)).map((r) => warningRecordSchema.parse(r))
      : [],
    book: bookFileSchema.parse(JSON.parse(fs.readFileSync(path.join(folder, 'book.json'), 'utf8'))),
    manuscript: (await readSections('manuscript', files.manuscript)) as never,
    trash: (await readSections('trash', files.trash)) as never,
    codex: {
      categories: (await all('codex/categories.jsonl', files.codexCategories)).map((r) =>
        categoryRecordSchema.parse(r),
      ),
      entries: (await all('codex/entries.jsonl', files.codexEntries)).map((r) =>
        entryRecordSchema.parse(r),
      ),
    },
    maps: maps as never,
    foreshadows: (await all('foreshadows.jsonl', files.foreshadows)).map((r) =>
      foreshadowRecordSchema.parse(r),
    ),
    assets: assets as never,
    snapshots: files.snapshots
      ? (await all('snapshots.jsonl', files.snapshots)).map((r) => snapshotRecordSchema.parse(r))
      : null,
  };
}

/** What the v1 builder holds for the same database: the document a v2 folder must stand for. */
function v1Reference(bookId: string, includeSnapshots = true): V1Shape {
  const doc = buildColdBackup(ctx(), bookId, { includeSnapshots, now: T0 });
  return {
    stats: doc.stats,
    warnings: doc.warnings,
    book: doc.book,
    manuscript: doc.manuscript,
    trash: doc.trash,
    codex: doc.codex,
    maps: doc.maps,
    foreshadows: doc.foreshadows,
    assets: doc.assets,
    snapshots: doc.snapshots,
  };
}

async function upload(bookId: string, fileName = 'pic.png'): Promise<{ id: string }> {
  const form = multipartBody([{ name: 'file', filename: fileName, data: TINY_PNG }]);
  const res = await h.app.inject({ method: 'POST', url: `/api/books/${bookId}/assets`, ...form });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>();
}

const exportersFolders = (dir: string) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: false }).map(String).sort();

describe('exporting a restored book writes the golden folders', () => {
  it('ordinary: every byte equals the independent oracle', async () => {
    const result = await exportBookV2(ctx(), restoreDoc(V1_FILE), cold, true, {
      includeSnapshots: true,
    });
    const actual = readTree(result.folder);
    const golden = readTree(path.join(GOLDEN, 'ordinary', FOLDER));
    expect([...actual.keys()].sort()).toEqual([...golden.keys()].sort());
    // The fixtures are frozen at schema 5. The manifest names the current schema (and so does its
    // checksum line), so compare those two with the number put back.
    const manifestLine = /^[0-9a-f]{64} {2}manifest\.json$/m;
    const atSchema5 = (file: string, bytes: Buffer): Buffer => {
      if (file === 'manifest.json')
        return Buffer.from(
          bytes.toString('utf8').replace(/"dbSchemaVersion": \d+/, '"dbSchemaVersion": 5'),
        );
      if (file === 'SHA256SUMS')
        return Buffer.from(bytes.toString('utf8').replace(manifestLine, 'manifest'));
      return bytes;
    };
    for (const [file, bytes] of golden)
      expect(atSchema5(file, actual.get(file)!).equals(atSchema5(file, bytes)), file).toBe(true);
    expect(result.stats).toMatchObject({
      sections: 5,
      trashedSections: 3,
      assets: 4,
      snapshots: 1,
    });
  });

  it('split (4 KiB files, 1 KiB records, 2 per index page): equal except what restoring the source changes', async () => {
    // Restoring the enlarged source changes three things (COLD_BACKUP_FORMAT §5): the bulleted list
    // in one section becomes paragraphs (the editor has no list node), occurrences are listed by
    // creation time, and a root key moves. Only files that depend on those may differ.
    const result = await exportBookV2(ctx(), restoreDoc(SPLIT_SOURCE), cold, true, {
      includeSnapshots: true,
      limits: SPLIT_LIMITS,
    });
    const actual = readTree(result.folder);
    const golden = readTree(path.join(GOLDEN, 'split', FOLDER));
    const differs = [...new Set([...actual.keys(), ...golden.keys()])]
      .filter((f) => !golden.has(f) || !actual.get(f)?.equals(golden.get(f)!))
      .sort();
    const allowed =
      /^(SHA256SUMS(-\d{4})?|manifest\.json|foreshadows\.jsonl|manuscript\/(0003__26363a5c\/(section\.json|content\.jsonl.*)|0005__2b0c62f3\/content\.jsonl))$/;
    expect(differs.filter((f) => !allowed.test(f))).toEqual([]);
    // Every side file, continuation, split image and index page not listed above is identical.
    expect(golden.size - differs.length).toBeGreaterThan(50);
  });
});

describe('read back, an export is the document the v1 builder makes from the same database', () => {
  const cases: [string, () => string, V2Limits | undefined][] = [
    ['the v1 fixture, default limits', () => restoreDoc(V1_FILE), undefined],
    [
      'the enlarged source, tiny limits (side files, continuations, parts)',
      () => restoreDoc(SPLIT_SOURCE),
      SPLIT_LIMITS,
    ],
    ['the v1 fixture, tiny limits', () => restoreDoc(V1_FILE), SPLIT_LIMITS],
  ];
  for (const [name, setup, limits] of cases) {
    it(name, async () => {
      const bookId = setup();
      const expected = v1Reference(bookId);
      const result = await exportBookV2(ctx(), bookId, cold, true, {
        includeSnapshots: true,
        limits,
      });
      const actual = await readV1Shape(result.folder);
      expect(actual).toEqual(JSON.parse(JSON.stringify(expected)));
      expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
    });
  }

  it('a book written through the app: Chinese text, images, header image, trash, no snapshots', async () => {
    const book = await h.createBook('山路灯');
    const image = await upload(book.id);
    const chapter = await h.createNode(book.id, 'chapter', null, '第一章');
    await h.saveContent(chapter.id, paragraphs('她没有抬头。', 'Second paragraph.'), 0);
    await h.api('PATCH', `/api/nodes/${chapter.id}`, { headerAssetId: image.id });
    const gone = await h.createNode(book.id, 'chapter', null, 'Gone');
    await h.api('DELETE', `/api/nodes/${gone.id}`);
    const expected = v1Reference(book.id, false);
    const result = await exportBookV2(ctx(), book.id, cold, true, {
      includeSnapshots: false,
      limits: SPLIT_LIMITS,
    });
    expect(await readV1Shape(result.folder)).toEqual(JSON.parse(JSON.stringify(expected)));
    const manifest = JSON.parse(fs.readFileSync(path.join(result.folder, 'manifest.json'), 'utf8'));
    expect(manifest.snapshotsIncluded).toBe(false);
    expect(manifest.files.snapshots).toBeNull();
    expect(fs.existsSync(path.join(result.folder, 'snapshots.jsonl'))).toBe(false);
    expect(fs.readFileSync(path.join(result.folder, 'README.txt'), 'utf8')).toBe(
      `${COLD_BACKUP_V2_README}\n`,
    );
  });

  it('an empty book is a valid backup', async () => {
    const book = await h.createBook('Empty');
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const verified = await verifyColdBackupV2(result.folder);
    expect(verified).toMatchObject({ ok: true, checksum: 'ok' });
    expect(verified.stats).toMatchObject({ sections: 0, assets: 0 });
  });
});

describe('publication', () => {
  it('writes into <book folder>/<timestamp>__<title>.novelstudio and leaves no partial folder', async () => {
    const book = await h.createBook('The Lantern Road');
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(path.basename(result.folder)).toBe('2026-10-20_184909Z__The-Lantern-Road.novelstudio');
    expect(path.dirname(path.dirname(result.folder))).toBe(cold);
    expect(fs.readdirSync(path.dirname(result.folder))).toEqual([path.basename(result.folder)]);
    expect(readConfig(h.store.paths.dataDir).coldBackup.last[book.id]).toMatchObject({
      file: result.folder,
    });
  });

  it('never overwrites: a second export in the same second gets -2, -3', async () => {
    const book = await h.createBook('Twice');
    const a = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const b = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const c = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect([a, b, c].map((r) => path.basename(r.folder))).toEqual([
      '2026-10-20_184909Z__Twice.novelstudio',
      '2026-10-20_184909Z-2__Twice.novelstudio',
      '2026-10-20_184909Z-3__Twice.novelstudio',
    ]);
    for (const r of [a, b, c]) expect((await verifyColdBackupV2(r.folder)).ok).toBe(true);
  });

  it('creates the cold backup folder when it does not exist yet', async () => {
    const book = await h.createBook('Fresh');
    const target = path.join(h.tmp, 'new-cold');
    const result = await exportBookV2(ctx(), book.id, target, false, { includeSnapshots: false });
    expect(fs.existsSync(result.folder)).toBe(true);
  });

  it('a book that does not exist is a 404 and writes nothing', async () => {
    await expect(
      exportBookV2(ctx(), '00000000-0000-4000-8000-000000000000', cold, true),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(fs.readdirSync(cold)).toEqual([]);
  });

  it('leaves an old partial folder and an unrelated folder exactly as they were', async () => {
    const book = await h.createBook('Neighbours');
    const first = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const bookFolder = path.dirname(first.folder);
    const leftover = path.join(
      bookFolder,
      '.2026-10-19_000000Z__Neighbours.novelstudio.partial-deadbeef',
    );
    fs.mkdirSync(leftover);
    fs.writeFileSync(path.join(leftover, 'half.txt'), 'half written');
    const stranger = path.join(bookFolder, 'notes');
    fs.mkdirSync(stranger);
    fs.writeFileSync(path.join(stranger, 'a.txt'), 'mine');
    const second = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(fs.readFileSync(path.join(leftover, 'half.txt'), 'utf8')).toBe('half written');
    expect(fs.readFileSync(path.join(stranger, 'a.txt'), 'utf8')).toBe('mine');
    expect(second.folder).not.toBe(first.folder);
  });

  it('mentions in the result how large the writes were and how many files there are', async () => {
    const book = await h.createBook('Counts');
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const tree = readTree(result.folder);
    expect(result.files).toBe(tree.size);
    expect(result.bytes).toBe([...tree.values()].reduce((n, b) => n + b.length, 0));
  });
});

describe('failure leaves nothing behind (fault injection at every stage)', () => {
  const stages: ExportStage[] = [
    'create-folder',
    'write',
    'fsync-file',
    'close-file',
    'rename-part',
    'fsync-folders',
    'verify',
    'publish-rename',
    'fsync-parent',
    'record-last',
  ];

  for (const stage of stages) {
    it(`a failure at "${stage}" removes this export's folder, keeps earlier exports and does not touch coldBackup.last`, async () => {
      const book = await h.createBook('Faulty');
      const chapter = await h.createNode(book.id, 'chapter', null, 'One');
      await h.saveContent(chapter.id, paragraphs('Some text.'), 0);
      await upload(book.id);

      const earlier = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
      const before = exportersFolders(cold);
      const lastBefore = readConfig(h.store.paths.dataDir).coldBackup.last[book.id];
      const earlierTree = readTree(earlier.folder);

      let seen = 0;
      await expect(
        exportBookV2(
          ctx(() => new Date(T0.getTime() + 5000)),
          book.id,
          cold,
          true,
          {
            includeSnapshots: false,
            fault: (at) => {
              if (at === stage && ++seen >= (stage === 'write' ? 4 : 1)) {
                throw Object.assign(new Error('injected'), { code: 'EIO' });
              }
            },
          },
        ),
      ).rejects.toMatchObject({ code: 'COLD_BACKUP_WRITE_FAILED' });

      expect(seen).toBeGreaterThan(0);
      expect(exportersFolders(cold)).toEqual(before);
      expect(readConfig(h.store.paths.dataDir).coldBackup.last[book.id]).toEqual(lastBefore);
      const after = readTree(earlier.folder);
      expect([...after.keys()]).toEqual([...earlierTree.keys()]);
      expect((await verifyColdBackupV2(earlier.folder)).ok).toBe(true);
    });
  }

  it('also removes the folders it created itself when the cold backup folder is new', async () => {
    const book = await h.createBook('Fresh failure');
    const target = path.join(h.tmp, 'brand-new');
    await expect(
      exportBookV2(ctx(), book.id, target, false, {
        includeSnapshots: false,
        fault: (at) => {
          if (at === 'verify') throw new Error('injected');
        },
      }),
    ).rejects.toThrow('injected');
    expect(fs.existsSync(target)).toBe(false);
  });

  it('a full disk is reported as COLD_BACKUP_DISK_FULL', async () => {
    const book = await h.createBook('Full');
    await expect(
      exportBookV2(ctx(), book.id, cold, true, {
        includeSnapshots: false,
        fault: (at) => {
          if (at === 'write') throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        },
      }),
    ).rejects.toMatchObject({ statusCode: 507, code: 'COLD_BACKUP_DISK_FULL' });
    expect(exportersFolders(cold)).toEqual([]);
  });

  it('maps errors to the codes the user sees; internal faults never read as size problems', () => {
    expect(mapExportError(Object.assign(new Error('x'), { code: 'EDQUOT' }))).toMatchObject({
      code: 'COLD_BACKUP_DISK_FULL',
    });
    expect(mapExportError(Object.assign(new Error('x'), { code: 'EACCES' }))).toMatchObject({
      code: 'COLD_BACKUP_WRITE_FAILED',
    });
    expect(mapExportError(new RecordTooLargeError('wide'))).toMatchObject({
      code: 'BACKUP_INVALID',
    });
    const api = new ApiError(404, 'NOT_FOUND', 'x');
    expect(mapExportError(api)).toBe(api);
    const plain = new Error('bug');
    expect(mapExportError(plain)).toBe(plain);
  });

  it('a bounded pretty file over the limit is an internal error, never silently written', async () => {
    const book = await h.createBook('Bounded');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    h.store.db
      .prepare('UPDATE nodes SET synopsis = ? WHERE id = ?')
      .run('s'.repeat(9000), chapter.id);
    await expect(
      exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false, limits: SPLIT_LIMITS }),
    ).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
    expect(exportersFolders(cold)).toEqual([]);
  });

  it('a record with no string or list to cut is an internal error, and the writer pins it', async () => {
    const root = path.join(h.tmp, 'wide');
    fs.mkdirSync(root);
    const writer = new FolderWriter(root, SPLIT_LIMITS);
    const jsonl = new JsonlWriter(writer, 'warnings.jsonl');
    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
    await expect(jsonl.append(wide)).rejects.toBeInstanceOf(RecordTooLargeError);
    await writer.abort();
  });

  it('invalid limits are refused before anything is written', async () => {
    const book = await h.createBook('Limits');
    await expect(
      exportBookV2(ctx(), book.id, cold, true, {
        limits: { maxFileBytes: 10, maxRecordBytes: 10, maxIndexEntries: 1 },
      }),
    ).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
    expect(exportersFolders(cold)).toEqual([]);
  });
});

describe('a purge by another process during the export (Codex review #3)', () => {
  it('fails instead of publishing the book without its images', async () => {
    const book = await h.createBook('Purged elsewhere');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    await h.saveContent(chapter.id, paragraphs('Some text.'), 0);
    await upload(book.id);
    const earlier = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    const before = exportersFolders(cold);
    const lastBefore = readConfig(h.store.paths.dataDir).coldBackup.last[book.id];

    let purged = false;
    await expect(
      exportBookV2(
        ctx(() => new Date(T0.getTime() + 5000)),
        book.id,
        cold,
        true,
        {
          includeSnapshots: false,
          fault: (at) => {
            // After the snapshot: what another process's purge does, past this process's lock.
            if (at === 'create-folder' && !purged) {
              purged = true;
              h.store.db.transaction(() => deleteBook(h.store.db, book.id))();
              fs.rmSync(path.join(h.store.paths.assetsDir, book.id), {
                recursive: true,
                force: true,
              });
            }
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    expect(purged).toBe(true);
    expect(exportersFolders(cold)).toEqual(before);
    expect(fs.existsSync(earlier.folder)).toBe(true);
    expect(readConfig(h.store.paths.dataDir).coldBackup.last[book.id]).toEqual(lastBefore);
  });
});

describe('large values under the default limits', () => {
  /** One chapter whose only paragraph is `megabytes` MiB of text, written straight to the database. */
  async function bookWithBigParagraph(megabytes: number) {
    const book = await h.createBook('Big paragraph');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    const text = 'Lantern 灯. '
      .repeat(Math.ceil((megabytes * 1024 * 1024) / 13))
      .slice(0, megabytes * 1024 * 1024);
    const content = JSON.stringify(paragraphs(text));
    h.store.db
      .prepare('UPDATE nodes SET content = ?, plain_text = ?, word_count = 1 WHERE id = ?')
      .run(content, text, chapter.id);
    return { book, chapter, text };
  }

  it('a 3 MiB paragraph is one record that crosses several read chunks and reads back intact', async () => {
    const { book, text } = await bookWithBigParagraph(3);
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(fs.existsSync(path.join(result.folder, 'blobs'))).toBe(false);
    const shape = await readV1Shape(result.folder);
    expect(shape.manuscript[0]!.plainText).toBe(text);
    expect(JSON.stringify(shape.manuscript[0]!.content)).toContain(text);
    expect(await verifyColdBackupV2(result.folder)).toMatchObject({ ok: true });
    expect(result.largestBuffer).toBeLessThanOrEqual(3 * 1024 * 1024 + 1024);
  });

  it('a 9 MiB paragraph (over the record limit) moves to a side file and reads back intact', async () => {
    const { book, text } = await bookWithBigParagraph(9);
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(fs.readdirSync(path.join(result.folder, 'blobs'))).toEqual(['00000001.txt']);
    const line = fs
      .readFileSync(
        path.join(result.folder, 'manuscript/0001__' + readFirstId(result.folder), 'content.jsonl'),
        'utf8',
      )
      .trimEnd();
    expect(Buffer.byteLength(line)).toBeLessThan(1024);
    const shape = await readV1Shape(result.folder);
    expect(JSON.stringify(shape.manuscript[0]!.content)).toContain(text);
    expect(await verifyColdBackupV2(result.folder)).toMatchObject({ ok: true });
  });
});

/** The first 8 characters of the id of the only section in the folder. */
function readFirstId(folder: string): string {
  const index = JSON.parse(fs.readFileSync(path.join(folder, 'manuscript/index.json'), 'utf8')) as {
    entries: { dir: string }[];
  };
  return index.entries[0]!.dir.slice('0001__'.length);
}

describe('one consistent view', () => {
  it('a save made while the export is writing does not enter the backup', async () => {
    const book = await h.createBook('Moving');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    await h.saveContent(chapter.id, paragraphs('Before.'), 0);
    await upload(book.id);

    let edited = false;
    const result = await exportBookV2(ctx(), book.id, cold, true, {
      includeSnapshots: false,
      fault: async (at, detail) => {
        // At the very first write, before any section is read, the author saves and renames the book.
        if (at === 'write' && detail.startsWith('README.txt') && !edited) {
          edited = true;
          const saved = await h.saveContent(chapter.id, paragraphs('After the export began.'), 1);
          expect(saved.statusCode).toBe(200);
          await h.api('PATCH', `/api/books/${book.id}`, { title: 'Renamed meanwhile' });
        }
      },
    });
    expect(edited).toBe(true);
    const shape = await readV1Shape(result.folder);
    expect(shape.book.title).toBe('Moving');
    expect(JSON.stringify(shape.manuscript)).toContain('Before.');
    expect(JSON.stringify(shape.manuscript)).not.toContain('After the export began');
    // The next export sees the change.
    const next = await exportBookV2(
      ctx(() => new Date(T0.getTime() + 1000)),
      book.id,
      cold,
      true,
      {
        includeSnapshots: false,
      },
    );
    expect(JSON.stringify((await readV1Shape(next.folder)).manuscript)).toContain(
      'After the export',
    );
  });
});

describe('images', () => {
  it('copies a file larger than the copy chunk without ever holding it whole', async () => {
    const book = await h.createBook('Big picture');
    const id = '11111111-1111-4111-8111-111111111111';
    const size = 5 * 1024 * 1024 + 123;
    const dir = path.join(h.store.paths.assetsDir, book.id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.png`);
    const data = Buffer.alloc(size, 7);
    data.set(TINY_PNG.subarray(0, 8), 0);
    fs.writeFileSync(file, data);
    const sha = (await import('node:crypto')).createHash('sha256').update(data).digest('hex');
    insertAsset(h.store.db, {
      id,
      bookId: book.id,
      fileName: 'big.png',
      mime: 'image/png',
      bytes: size,
      sha256: sha,
      createdAt: T0.toISOString(),
    });
    const result = await exportBookV2(ctx(), book.id, cold, true, {
      includeSnapshots: false,
      limits: { maxFileBytes: 2 * 1024 * 1024, maxRecordBytes: 1024 * 1024, maxIndexEntries: 50 },
    });
    expect(result.largestBuffer).toBeLessThanOrEqual(1024 * 1024);
    const parts = fs
      .readdirSync(path.join(result.folder, 'images'))
      .filter((f) => f.startsWith(id));
    expect(parts).toEqual([`${id}.png.part-0001`, `${id}.png.part-0002`, `${id}.png.part-0003`]);
    expect(result.warnings).toEqual([]);
    const joined = Buffer.concat(
      parts.map((p) => fs.readFileSync(path.join(result.folder, 'images', p))),
    );
    expect(joined.equals(data)).toBe(true);
  });

  it('an image missing on disk is a warning and is left out, like v1', async () => {
    const book = await h.createBook('Lost picture');
    const image = await upload(book.id);
    fs.rmSync(path.join(h.store.paths.assetsDir, book.id, `${image.id}.png`));
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(result.warnings).toEqual([
      expect.stringContaining(`Image ${image.id} (pic.png) is missing on disk`),
    ]);
    expect(result.stats.assets).toBe(0);
    expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
  });

  it('a file that no longer matches its recorded checksum is exported as found, with a warning', async () => {
    const book = await h.createBook('Changed picture');
    const image = await upload(book.id);
    const file = path.join(h.store.paths.assetsDir, book.id, `${image.id}.png`);
    fs.appendFileSync(file, 'tail');
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
    expect(result.warnings).toEqual([expect.stringContaining('does not match its checksum')]);
    expect(result.stats.assets).toBe(1);
    expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
  });

  it('has no aggregate image limit: the ceiling that stops a v1 file does not stop a v2 folder', async () => {
    const book = await h.createBook('Many pictures');
    await upload(book.id);
    await upload(book.id, 'two.png');
    const tiny = { ...ctx(), maxImageBytes: 1 };
    expect(() => buildColdBackup(tiny, book.id, { includeSnapshots: false, now: T0 })).toThrowError(
      expect.objectContaining({ code: 'COLD_BACKUP_TOO_LARGE' }) as Error,
    );
    const result = await exportBookV2(tiny, book.id, cold, true, { includeSnapshots: false });
    expect(result.stats.assets).toBe(2);
    expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
  });

  it.skipIf(!process.env['NOVELSTUDIO_SLOW_TESTS'])(
    'slow: 320 MB of images are copied in 1 MiB buffers at most (set NOVELSTUDIO_SLOW_TESTS=1)',
    async () => {
      const book = await h.createBook('Huge pictures');
      const dir = path.join(h.store.paths.assetsDir, book.id);
      fs.mkdirSync(dir, { recursive: true });
      const piece = Buffer.alloc(8 * 1024 * 1024, 3);
      for (let n = 1; n <= 4; n++) {
        const id = `0000000${n}-0000-4000-8000-000000000000`;
        const fd = fs.openSync(path.join(dir, `${id}.png`), 'w');
        const hash = (await import('node:crypto')).createHash('sha256');
        for (let i = 0; i < 10; i++) {
          fs.writeSync(fd, piece);
          hash.update(piece);
        }
        fs.closeSync(fd);
        insertAsset(h.store.db, {
          id,
          bookId: book.id,
          fileName: `huge${n}.png`,
          mime: 'image/png',
          bytes: piece.length * 10,
          sha256: hash.digest('hex'),
          createdAt: new Date(T0.getTime() + n).toISOString(),
        });
      }
      const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false });
      expect(result.stats.assets).toBe(4);
      expect(result.largestBuffer).toBeLessThanOrEqual(1024 * 1024);
      expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
    },
    600_000,
  );
});

describe('permanent deletion waits for a running export', () => {
  it('refuses to purge a book while its backup is being written, and loses no image', async () => {
    const book = await h.createBook('Doomed');
    const image = await upload(book.id);
    await h.api('DELETE', `/api/books/${book.id}`);
    let refused: { statusCode: number; code: string } | null = null;
    const result = await exportBookV2(ctx(), book.id, cold, true, {
      includeSnapshots: false,
      fault: async (at, detail) => {
        if (at === 'write' && detail.startsWith('images/') && refused === null) {
          const res = await h.api(
            'DELETE',
            `/api/books/${book.id}?purge=1&confirmTitle=${encodeURIComponent('Doomed')}`,
          );
          refused = {
            statusCode: res.statusCode,
            code: res.json<{ error: { code: string } }>().error.code,
          };
        }
      },
    });
    expect(refused).toEqual({ statusCode: 409, code: 'BOOK_EXPORT_RUNNING' });
    expect(result.stats.assets).toBe(1);
    expect(fs.existsSync(path.join(h.store.paths.assetsDir, book.id, `${image.id}.png`))).toBe(
      true,
    );
    expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
    // Once the export is over, the book can be purged as before.
    const res = await h.api(
      'DELETE',
      `/api/books/${book.id}?purge=1&confirmTitle=${encodeURIComponent('Doomed')}`,
    );
    expect(res.statusCode).toBe(204);
  });

  it('releases the book also when the export fails', async () => {
    const book = await h.createBook('Failing');
    await h.api('DELETE', `/api/books/${book.id}`);
    await expect(
      exportBookV2(ctx(), book.id, cold, true, {
        fault: (at) => {
          if (at === 'verify') throw new Error('injected');
        },
      }),
    ).rejects.toThrow('injected');
    const res = await h.api(
      'DELETE',
      `/api/books/${book.id}?purge=1&confirmTitle=${encodeURIComponent('Failing')}`,
    );
    expect(res.statusCode).toBe(204);
  });
});

describe('review follow-up (Opus 5.5)', () => {
  it('keeps a key Zod would drop (__proto__) in blocks, snapshot content and book settings, as v1 does', async () => {
    const book = await h.createBook('Odd keys');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    const stored =
      '{"type":"doc","content":[{"type":"paragraph","__proto__":{"keep":1},"content":[{"type":"text","text":"x"}]}]}';
    h.store.db.prepare('UPDATE nodes SET content = ? WHERE id = ?').run(stored, chapter.id);
    h.store.db
      .prepare(
        `INSERT INTO snapshots (id, node_id, content, word_count, reason, created_at)
         VALUES ('22222222-2222-4222-8222-222222222222', ?, ?, 1, 'open', ?)`,
      )
      .run(chapter.id, '{"__proto__":{"snap":1},"type":"doc","content":[]}', T0.toISOString());
    h.store.db
      .prepare('UPDATE books SET settings = ? WHERE id = ?')
      .run('{"__proto__":{"setting":1}}', book.id);
    const expected = v1Reference(book.id);
    const result = await exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: true });
    const dir = readFirstId(result.folder);
    const content = fs.readFileSync(
      path.join(result.folder, `manuscript/0001__${dir}/content.jsonl`),
      'utf8',
    );
    expect(content).toContain('"__proto__":{"keep":1}');
    expect(fs.readFileSync(path.join(result.folder, 'snapshots.jsonl'), 'utf8')).toContain(
      '"__proto__":{"snap":1}',
    );
    expect(fs.readFileSync(path.join(result.folder, 'book.json'), 'utf8')).toContain('"__proto__"');
    // v1 keeps the same keys (its builder writes the document it validated, not a parsed copy).
    expect(JSON.stringify(expected.manuscript)).toContain('"__proto__":{"keep":1}');
    expect((await verifyColdBackupV2(result.folder)).ok).toBe(true);
  });

  it.skipIf(process.getuid?.() === 0)(
    'a cleanup that itself fails does not hide the original error',
    async () => {
      const book = await h.createBook('Stuck');
      let bookFolder = '';
      await expect(
        exportBookV2(ctx(), book.id, cold, true, {
          includeSnapshots: false,
          fault: (at, detail) => {
            if (at === 'verify') {
              bookFolder = path.dirname(detail);
              fs.chmodSync(bookFolder, 0o500); // the partial folder can no longer be removed
              throw new Error('injected');
            }
          },
        }),
      ).rejects.toThrow('injected');
      fs.chmodSync(bookFolder, 0o700);
    },
  );

  it('flushes the parents of the folders it created, so a new backup tree survives a crash', async () => {
    const book = await h.createBook('Durable');
    const target = path.join(h.tmp, 'new-cold');
    const opened: string[] = [];
    const original = fs.openSync.bind(fs);
    const spy = vi.spyOn(fs, 'openSync').mockImplementation(((
      file: fs.PathLike,
      flags?: fs.OpenMode,
      mode?: fs.Mode,
    ) => {
      if (flags === 'r') opened.push(String(file));
      return original(file, flags ?? 'r', mode);
    }) as typeof fs.openSync);
    try {
      const result = await exportBookV2(ctx(), book.id, target, false, { includeSnapshots: false });
      expect(opened).toContain(h.tmp); // the parent of the new cold backup folder
      expect(opened).toContain(target); // the parent of the new book folder
      expect(opened).toContain(path.dirname(result.folder));
    } finally {
      spy.mockRestore();
    }
  });

  it('closes its database snapshot before the read-back, so SQLite can checkpoint fully', async () => {
    const book = await h.createBook('Checkpoint');
    const chapter = await h.createNode(book.id, 'chapter', null, 'One');
    let busy: number | null = null;
    await exportBookV2(ctx(), book.id, cold, true, {
      includeSnapshots: false,
      fault: async (at) => {
        if (at === 'verify') {
          await h.saveContent(chapter.id, paragraphs('Saved during the read-back.'), 0);
          const [row] = h.store.db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
          busy = row!.busy;
        }
      },
    });
    expect(busy).toBe(0);
  });

  it.skipIf(process.getuid?.() === 0)(
    'an image the data folder cannot read is reported as a data-folder problem, not a write failure',
    async () => {
      const book = await h.createBook('Locked picture');
      const image = await upload(book.id);
      const file = path.join(h.store.paths.assetsDir, book.id, `${image.id}.png`);
      fs.chmodSync(file, 0o000);
      try {
        await expect(
          exportBookV2(ctx(), book.id, cold, true, { includeSnapshots: false }),
        ).rejects.toMatchObject({
          code: 'EXPORT_FAILED',
          message: expect.stringContaining('could not be read from the NovelStudio data folder'),
        });
      } finally {
        fs.chmodSync(file, 0o600);
      }
      expect(exportersFolders(cold)).toEqual([]);
    },
  );
});

describe('the format as seen from a shell', () => {
  const shasum = (() => {
    try {
      execFileSync('shasum', ['-a', '256', '--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  for (const [name, limits] of [
    ['default limits', undefined],
    ['tiny limits (parts, side files, paged inventory)', SPLIT_LIMITS],
  ] as const) {
    it.skipIf(!shasum)(
      `cat SHA256SUMS* | shasum -a 256 -c passes on real output: ${name}`,
      async () => {
        const result = await exportBookV2(ctx(), restoreDoc(SPLIT_SOURCE), cold, true, {
          includeSnapshots: true,
          limits,
        });
        const out = execFileSync('sh', ['-c', 'cat SHA256SUMS* | shasum -a 256 -c'], {
          cwd: result.folder,
          encoding: 'utf8',
        });
        const lines = out.trim().split('\n');
        const manifest = JSON.parse(
          fs.readFileSync(path.join(result.folder, 'manifest.json'), 'utf8'),
        );
        expect(lines.length).toBe(result.files - manifest.files.inventoryPages);
        if (limits) expect(manifest.files.inventoryPages).toBeGreaterThan(1);
        expect(lines.every((l) => l.endsWith(': OK'))).toBe(true);
      },
    );
  }
});

describe('directory names', () => {
  it('numbers sections and maps with the format rule', async () => {
    const result = await exportBookV2(ctx(), restoreDoc(V1_FILE), cold, true, {
      includeSnapshots: true,
    });
    const dirs = fs
      .readdirSync(path.join(result.folder, 'manuscript'))
      .filter((n) => n !== 'index.json');
    expect(dirs.length).toBe(5);
    expect(dirs[0]).toBe(entryDirName(1, 5, '22290e80-6123-4459-a15c-91583b94aa5a'));
    expect(fs.existsSync(path.join(result.folder, mapFilePath('0001__834d26e9', 'map.json')))).toBe(
      true,
    );
  });
});
