import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  blobPath,
  COLD_BACKUP_V2_README,
  entryDirName,
  imagePath,
  indexPagePath,
  inventoryPagePath,
  mapFilePath,
  parseInventoryLine,
  parsePhysicalPath,
  partCount,
  partSizes,
  physicalPaths,
  README_PATH,
  sectionFilePath,
  type V2Limits,
} from '../shared/cold-backup-v2-paths.ts';
import { JsonlLineReader, readRecords, type BlobRef } from '../shared/cold-backup-v2-records.ts';
import type { ColdBackupDoc } from '../shared/schemas/cold-backup.ts';
import {
  bookFileSchema,
  contentFromRecords,
  categoryRecordSchema,
  entryDirsProblem,
  entryRecordSchema,
  foreshadowRecordSchema,
  imageIndexPageSchema,
  mapFileSchema,
  mapIndexPageSchema,
  manifestSchema,
  sectionDepthsProblem,
  sectionFileSchema,
  sectionIndexPageSchema,
  snapshotRecordSchema,
  warningRecordSchema,
  type FileInfo,
  type Manifest,
} from '../shared/schemas/cold-backup-v2.ts';

const FIXTURES = path.resolve(import.meta.dirname, '../../tests/fixtures/cold-backup-v2');
const V1_FIXTURE = path.resolve(
  import.meta.dirname,
  '../../tests/fixtures/cold-backup-v1/2026-10-20_184909Z__The-Lantern-Road.novelstudio.json',
);
const FOLDER = '2026-10-20_184909Z__The-Lantern-Road.novelstudio';

const sha256 = (data: Uint8Array) => crypto.createHash('sha256').update(data).digest('hex');

/**
 * A reference reader for the v2 folder format: rebuilds a v1-shaped document from a folder using only
 * the shared helpers, and checks the properties the format promises (part sizes, inventory coverage).
 * It is test code that proves the golden fixtures; the app's own verifier and restore come in groups B and C.
 */
class ReferenceReader {
  readonly manifest: Manifest;
  readonly limits: V2Limits;

  constructor(readonly root: string) {
    this.manifest = manifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')),
    );
    this.limits = this.manifest.limits;
  }

  /** The bytes of a logical file, joined from its parts, with the part rules checked. */
  bytes(logical: string, info: FileInfo): Buffer {
    const { maxFileBytes } = this.limits;
    expect(info.parts, `${logical}: part count`).toBe(partCount(info.bytes, maxFileBytes));
    const paths = physicalPaths(logical, info.parts);
    if (info.parts === 1) {
      expect(
        fs.existsSync(path.join(this.root, `${logical}.part-0001`)),
        `${logical}: unsplit and split`,
      ).toBe(false);
    } else {
      expect(fs.existsSync(path.join(this.root, logical)), `${logical}: unsplit and split`).toBe(
        false,
      );
    }
    const sizes = partSizes(info.bytes, maxFileBytes);
    const pieces = paths.map((p, i) => {
      const data = fs.readFileSync(path.join(this.root, p));
      expect(data.length, `${p}: size`).toBe(sizes[i]);
      return data;
    });
    return Buffer.concat(pieces);
  }

  json<T>(logical: string, info: FileInfo, parse: (value: unknown) => T): T {
    return parse(JSON.parse(this.bytes(logical, info).toString('utf8')));
  }

  text(logical: string, info: FileInfo): string {
    return new TextDecoder('utf-8', { fatal: true }).decode(this.bytes(logical, info));
  }

  /** `text.txt` is the plain text followed by exactly one newline. */
  plainText(logical: string, info: FileInfo): string {
    const text = this.text(logical, info);
    expect(text.endsWith('\n'), `${logical}: ends with a newline`).toBe(true);
    return text.slice(0, -1);
  }

  /** Streams the parts through the line reader, like a real reader that never joins the file. */
  records(logical: string, info: FileInfo): unknown[] {
    const reader = new JsonlLineReader(this.limits.maxRecordBytes);
    const lines: string[] = [];
    for (const p of physicalPaths(logical, info.parts)) {
      lines.push(...reader.push(fs.readFileSync(path.join(this.root, p))));
    }
    reader.finish();
    return [...readRecords(lines, (ref: BlobRef) => this.text(blobPath(ref.id), ref))];
  }

  /** All entries of a paged collection, following `next` and checking page numbers and limits. */
  pages<T>(
    collection: 'manuscript' | 'trash' | 'maps' | 'images',
    first: FileInfo,
    parse: (value: unknown) => { page: number; entries: T[]; next: FileInfo | null },
  ): T[] {
    const out: T[] = [];
    let info: FileInfo | null = first;
    for (let page = 1; info; page++) {
      const current: { page: number; entries: T[]; next: FileInfo | null } = this.json(
        indexPagePath(collection, page),
        info,
        parse,
      );
      expect(current.page).toBe(page);
      expect(current.entries.length).toBeLessThanOrEqual(this.limits.maxIndexEntries);
      out.push(...current.entries);
      info = current.next;
    }
    return out;
  }

  /** Every file in the folder is listed with its hash, nothing is listed twice or missing. */
  checkInventory(): void {
    const listed = new Map<string, string>();
    for (let page = 1; page <= this.manifest.files.inventoryPages; page++) {
      const file = path.join(this.root, inventoryPagePath(page));
      expect(fs.statSync(file).size).toBeLessThanOrEqual(this.limits.maxFileBytes);
      for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
        const entry = parseInventoryLine(line);
        expect(entry, line).not.toBeNull();
        expect(listed.has(entry!.path), `${entry!.path} listed twice`).toBe(false);
        listed.set(entry!.path, entry!.sha256);
      }
    }
    expect(
      fs.existsSync(
        path.join(this.root, inventoryPagePath(this.manifest.files.inventoryPages + 1)),
      ),
    ).toBe(false);

    const actual: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else actual.push(path.relative(this.root, full).split(path.sep).join('/'));
      }
    };
    walk(this.root);
    const covered = actual.filter((p) => parsePhysicalPath(p)?.kind !== 'inventory');
    for (const p of actual)
      expect(parsePhysicalPath(p), `${p} is not a file the format defines`).not.toBeNull();
    expect([...listed.keys()].sort()).toEqual(covered.sort());
    for (const [p, hash] of listed) {
      expect(sha256(fs.readFileSync(path.join(this.root, p))), p).toBe(hash);
    }
  }

  /** The same data as a v1 file, so a fixture can be compared with the document it was made from. */
  toV1Shape(): Omit<ColdBackupDoc, '_readme' | 'format' | 'formatVersion' | 'exportedAt' | 'app'> {
    const { files } = this.manifest;
    expect(fs.readFileSync(path.join(this.root, README_PATH), 'utf8')).toBe(
      `${COLD_BACKUP_V2_README}\n`,
    );

    const book = this.json('book.json', files.book, (v) => bookFileSchema.parse(v));

    const readSections = (collection: 'manuscript' | 'trash', first: FileInfo) => {
      const entries = this.pages(collection, first, (v) => sectionIndexPageSchema.parse(v));
      expect(entryDirsProblem(entries)).toBeNull();
      expect(sectionDepthsProblem(entries)).toBeNull();
      const roots: Record<string, unknown>[] = [];
      const stack: Record<string, unknown>[] = [];
      for (const entry of entries) {
        const base = (file: 'section.json' | 'text.txt' | 'content.jsonl') =>
          sectionFilePath(collection, entry.dir, file);
        const section = this.json(
          base('section.json'),
          this.sectionInfo(collection, entry.dir),
          (v) => sectionFileSchema.parse(v),
        );
        expect(section.id).toBe(entry.id);
        expect(section.displayTitle).toBe(entry.displayTitle);
        let stored: Record<string, unknown> | null = null;
        if (section.content !== null) {
          expect(fs.existsSync(path.join(this.root, base('content.jsonl')))).toBe(
            section.content.parts === 1,
          );
          stored = contentFromRecords(
            section.contentForm!,
            this.records(base('content.jsonl'), section.content),
          );
          expect(stored, `${entry.dir}: content records fit the form`).not.toBeNull();
        }
        const { text, content, contentForm, deletedAt, originalParentId, ...fields } = section;
        void [content, contentForm];
        const node: Record<string, unknown> = {
          ...fields,
          plainText: this.plainText(base('text.txt'), text),
          content: stored,
          children: [],
        };
        if (entry.depth === 0 && collection === 'trash') {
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

    const maps = this.pages('maps', files.maps, (v) => mapIndexPageSchema.parse(v)).map(
      (entry, i, all) => {
        expect(entryDirName(i + 1, all.length, entry.id)).toBe(entry.dir);
        const map = this.json(mapFilePath(entry.dir, 'map.json'), this.mapInfo(entry.dir), (v) =>
          mapFileSchema.parse(v),
        );
        const nodes = this.records(mapFilePath(entry.dir, 'nodes.jsonl'), map.nodes);
        const edges = this.records(mapFilePath(entry.dir, 'edges.jsonl'), map.edges);
        const out: Record<string, unknown> = {
          id: map.id,
          title: map.title,
          template: map.template,
          position: i,
          createdAt: map.createdAt,
          updatedAt: map.updatedAt,
          data: { ...map.view, nodes, edges },
        };
        if (map.raw) out['rawData'] = this.text(mapFilePath(entry.dir, 'raw.txt'), map.raw);
        return out;
      },
    );

    const assets = this.pages('images', files.images, (v) => imageIndexPageSchema.parse(v)).map(
      (entry) => {
        const data = this.bytes(imagePath(entry.id, entry.mime), entry.file);
        expect(data.length).toBe(entry.bytes);
        expect(sha256(data)).toBe(entry.sha256);
        return {
          id: entry.id,
          fileName: entry.fileName,
          mime: entry.mime,
          bytes: entry.bytes,
          sha256: entry.sha256,
          dataBase64: data.toString('base64'),
        };
      },
    );

    return {
      stats: this.manifest.stats,
      warnings: files.warnings
        ? this.records('warnings.jsonl', files.warnings).map((r) => warningRecordSchema.parse(r))
        : [],
      book,
      manuscript: readSections('manuscript', files.manuscript) as never,
      trash: readSections('trash', files.trash) as never,
      codex: {
        categories: this.records('codex/categories.jsonl', files.codexCategories).map((r) =>
          categoryRecordSchema.parse(r),
        ),
        entries: this.records('codex/entries.jsonl', files.codexEntries).map((r) =>
          entryRecordSchema.parse(r),
        ),
      },
      maps: maps as never,
      foreshadows: this.records('foreshadows.jsonl', files.foreshadows).map((r) =>
        foreshadowRecordSchema.parse(r),
      ),
      assets: assets as never,
      snapshots: files.snapshots
        ? this.records('snapshots.jsonl', files.snapshots).map((r) => snapshotRecordSchema.parse(r))
        : null,
    };
  }

  /** `section.json` and `map.json` are never split, so their size is the size of the file. */
  private sectionInfo(collection: 'manuscript' | 'trash', dir: string): FileInfo {
    return this.whole(sectionFilePath(collection, dir, 'section.json'));
  }

  private mapInfo(dir: string): FileInfo {
    return this.whole(mapFilePath(dir, 'map.json'));
  }

  private whole(logical: string): FileInfo {
    return { bytes: fs.statSync(path.join(this.root, logical)).size, parts: 1 };
  }
}

function expectedOf(file: string) {
  const { _readme, format, formatVersion, exportedAt, app, ...rest } = JSON.parse(
    fs.readFileSync(file, 'utf8'),
  ) as ColdBackupDoc;
  void [_readme, format, formatVersion, exportedAt, app];
  return rest;
}

describe('golden fixture: ordinary folder (default limits, nothing split)', () => {
  const root = path.join(FIXTURES, 'ordinary', FOLDER);
  const reader = new ReferenceReader(root);

  it('uses the format defaults and holds one physical file per logical file', () => {
    expect(reader.manifest.limits).toEqual({
      maxFileBytes: 67_108_864,
      maxRecordBytes: 8_388_608,
      maxIndexEntries: 5000,
    });
    const names: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else names.push(e.name);
      }
    };
    walk(root);
    expect(names.some((n) => n.includes('.part-'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'blobs'))).toBe(false);
  });

  it('has an inventory that covers every file and verifies with plain shasum', () => {
    reader.checkInventory();
  });

  it('reads back as exactly the v1 export it was made from', () => {
    expect(reader.toV1Shape()).toEqual(expectedOf(V1_FIXTURE));
  });

  it('keeps images as ordinary, directly openable files', () => {
    const png = fs.readdirSync(path.join(root, 'images')).filter((n) => n.endsWith('.png'));
    expect(png).toHaveLength(4);
    for (const name of png) {
      expect(
        fs
          .readFileSync(path.join(root, 'images', name))
          .subarray(1, 4)
          .toString(),
      ).toBe('PNG');
    }
  });

  it('keeps the map this version cannot read as its stored text in raw.txt', () => {
    const doc = reader.toV1Shape();
    expect(doc.maps.map((m) => 'rawData' in m)).toEqual([true, false]);
  });
});

describe('golden fixture: split folder (4 KiB files, 1 KiB records, 2 entries per page)', () => {
  const root = path.join(FIXTURES, 'split', FOLDER);
  const reader = new ReferenceReader(root);

  const physical = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else out.push(path.relative(root, path.join(dir, e.name)).split(path.sep).join('/'));
      }
    };
    walk(root);
    return out.sort();
  };

  it('declares the lowered limits and keeps every file within them', () => {
    expect(reader.manifest.limits).toEqual({
      maxFileBytes: 4096,
      maxRecordBytes: 1024,
      maxIndexEntries: 2,
    });
    for (const p of physical()) {
      expect(fs.statSync(path.join(root, p)).size, p).toBeLessThanOrEqual(4096);
    }
  });

  it('has an inventory that covers every file, in two pages', () => {
    expect(reader.manifest.files.inventoryPages).toBe(2);
    reader.checkInventory();
  });

  it('splits a text file inside a multi-byte character, and joining the parts gives it back', () => {
    const part1 = fs.readFileSync(path.join(root, 'manuscript/0003__26363a5c/text.txt.part-0001'));
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(part1)).toThrow();
    expect(part1.length).toBe(4096);
    const joined = Buffer.concat(
      physicalPaths('manuscript/0003__26363a5c/text.txt', 2).map((p) =>
        fs.readFileSync(path.join(root, p)),
      ),
    );
    expect(joined.toString('utf8')).toContain('她没有抬头');
  });

  it('splits an image into ordered parts that join into a valid PNG with the recorded hash', () => {
    const entries = reader.toV1Shape().assets;
    const big = entries.find((a) => a.fileName === 'illustration.png')!;
    const parts = physicalPaths(imagePath(big.id, big.mime), 4);
    expect(parts.every((p) => fs.existsSync(path.join(root, p)))).toBe(true);
    const bytes = Buffer.from(big.dataBase64, 'base64');
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    expect(sha256(bytes)).toBe(big.sha256);
  });

  it('splits a JSONL file so that records cross parts, and still reads every record', () => {
    const part1 = fs.readFileSync(
      path.join(root, 'manuscript/0003__26363a5c/content.jsonl.part-0001'),
    );
    expect(part1.at(-1)).not.toBe(0x0a);
    expect(
      physical().filter((p) => p.startsWith('manuscript/0003__26363a5c/content.jsonl')),
    ).toHaveLength(3);
  });

  it('stores a very long string in a side file that is itself split', () => {
    const entries = fs.readFileSync(path.join(root, 'codex/entries.jsonl'), 'utf8');
    expect(entries).toContain('"$blob":{"id":4,"bytes":15300,"parts":4}');
    expect(physical().filter((p) => p.startsWith('blobs/00000004.txt.part-'))).toHaveLength(4);
  });

  it('continues a long array and an oversized block in $cont records', () => {
    const lines = fs.readFileSync(path.join(root, 'foreshadows.jsonl'), 'utf8').split('\n');
    expect(lines.filter((l) => l.startsWith('{"$cont"')).length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(Buffer.byteLength(l) + 1).toBeLessThanOrEqual(1024);
  });

  it('keeps formatted text that is not of the editor shape whole, unchanged', () => {
    const prologue = JSON.parse(
      fs.readFileSync(path.join(root, 'manuscript/0005__2b0c62f3/section.json'), 'utf8'),
    ) as { title: string; contentForm: string };
    expect(prologue).toMatchObject({ title: 'Prologue', contentForm: 'whole' });
    const lines = fs
      .readFileSync(path.join(root, 'manuscript/0005__2b0c62f3/content.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ type: 'doc', attrs: { legacy: true } });
  });

  it('pages every index and lists the next page', () => {
    for (const p of [
      'manuscript/index-0002.json',
      'manuscript/index-0003.json',
      'trash/index-0002.json',
      'images/index-0002.json',
    ]) {
      expect(fs.existsSync(path.join(root, p)), p).toBe(true);
    }
    expect(fs.existsSync(path.join(root, 'manuscript/index-0004.json'))).toBe(false);
  });

  it('reads back as exactly the document it was made from', () => {
    expect(reader.toV1Shape()).toEqual(expectedOf(path.join(FIXTURES, 'split', 'source.json')));
  });
});

describe('README text', () => {
  it('is the same in COLD_BACKUP_FORMAT §9 as in the code', () => {
    const doc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../docs/COLD_BACKUP_FORMAT.md'),
      'utf8',
    );
    expect(doc).toContain(`\`\`\`\n${COLD_BACKUP_V2_README}\n\`\`\``);
  });
});
