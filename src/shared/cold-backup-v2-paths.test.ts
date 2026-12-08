import { describe, expect, it } from 'vitest';
import {
  blobPath,
  DEFAULT_V2_LIMITS,
  dirNumberWidth,
  entryDirName,
  exportFolderName,
  EXPORT_FOLDER_PATTERN,
  imagePath,
  indexPagePath,
  inventoryLine,
  inventoryPagePath,
  isSplittable,
  limitsProblem,
  MAX_FILE_BYTES,
  paginateInventory,
  parseInventoryLine,
  parsePhysicalPath,
  partCount,
  partialFolderName,
  PARTIAL_FOLDER_PATTERN,
  partSizes,
  physicalPaths,
  sectionFilePath,
  mapFilePath,
} from './cold-backup-v2-paths.ts';

const ID = '3c9e1a2f-7d2e-4b8a-9c11-0a5b6e7f8d90';

describe('limits', () => {
  it('uses 64 MiB files and 8 MiB records', () => {
    expect(DEFAULT_V2_LIMITS).toEqual({
      maxFileBytes: 67_108_864,
      maxRecordBytes: 8_388_608,
      maxIndexEntries: 5000,
    });
    expect(limitsProblem(DEFAULT_V2_LIMITS)).toBeNull();
  });

  it.each([
    [{ ...DEFAULT_V2_LIMITS, maxFileBytes: MAX_FILE_BYTES + 1 }],
    [{ ...DEFAULT_V2_LIMITS, maxFileBytes: 100 }],
    [{ ...DEFAULT_V2_LIMITS, maxRecordBytes: 9_000_000 }],
    [{ ...DEFAULT_V2_LIMITS, maxFileBytes: 4096, maxRecordBytes: 8192 }],
    [{ ...DEFAULT_V2_LIMITS, maxIndexEntries: 0 }],
    [{ ...DEFAULT_V2_LIMITS, maxFileBytes: 4096.5 }],
  ])('rejects out-of-range limits %#', (limits) => {
    expect(limitsProblem(limits)).not.toBeNull();
  });

  it('accepts the small limits the golden fixtures use', () => {
    expect(
      limitsProblem({ maxFileBytes: 4096, maxRecordBytes: 1024, maxIndexEntries: 2 }),
    ).toBeNull();
  });
});

describe('names', () => {
  it('builds the export folder name like the v1 file name, without .json', () => {
    const date = new Date('2026-10-20T18:49:09.400Z');
    expect(exportFolderName(date, 'The Lantern Road')).toBe(
      '2026-10-20_184909Z__The-Lantern-Road.novelstudio',
    );
    expect(exportFolderName(date, '我的小说', 2)).toBe(
      '2026-10-20_184909Z-2__我的小说.novelstudio',
    );
    expect(EXPORT_FOLDER_PATTERN.test(exportFolderName(date, 'x', 3))).toBe(true);
  });

  it('keeps v1 files and partial folders apart from completed v2 exports', () => {
    expect(EXPORT_FOLDER_PATTERN.test('2026-10-20_184909Z__a.novelstudio.json')).toBe(false);
    const partial = partialFolderName('2026-10-20_184909Z__a.novelstudio', 'abcdef01');
    expect(partial).toBe('.2026-10-20_184909Z__a.novelstudio.partial-abcdef01');
    expect(PARTIAL_FOLDER_PATTERN.test(partial)).toBe(true);
    expect(EXPORT_FOLDER_PATTERN.test(partial)).toBe(false);
  });

  it('numbers entry folders with at least four digits, wider for huge collections', () => {
    expect(dirNumberWidth(1)).toBe(4);
    expect(dirNumberWidth(9999)).toBe(4);
    expect(dirNumberWidth(10_000)).toBe(5);
    expect(entryDirName(3, 20, ID)).toBe('0003__3c9e1a2f');
    expect(entryDirName(3, 12_345, ID)).toBe('00003__3c9e1a2f');
  });

  it('builds lowercase paths from uppercase ids, and accepts them', () => {
    const upper = ID.toUpperCase();
    expect(entryDirName(1, 1, upper)).toBe('0001__3c9e1a2f');
    expect(parsePhysicalPath(`manuscript/${entryDirName(1, 1, upper)}/text.txt`)).not.toBeNull();
    expect(imagePath(upper, 'image/png')).toBe(`images/${ID}.png`);
    expect(parsePhysicalPath(imagePath(upper, 'image/png'))).not.toBeNull();
  });

  it('names pages, images and side files from numbers and ids only', () => {
    expect(indexPagePath('manuscript', 1)).toBe('manuscript/index.json');
    expect(indexPagePath('images', 12)).toBe('images/index-0012.json');
    expect(inventoryPagePath(1)).toBe('SHA256SUMS');
    expect(inventoryPagePath(3)).toBe('SHA256SUMS-0003');
    expect(imagePath(ID, 'image/jpeg')).toBe(`images/${ID}.jpg`);
    expect(blobPath(7)).toBe('blobs/00000007.txt');
    expect(sectionFilePath('trash', '0001__3c9e1a2f', 'text.txt')).toBe(
      'trash/0001__3c9e1a2f/text.txt',
    );
    expect(mapFilePath('0002__3c9e1a2f', 'raw.txt')).toBe('maps/0002__3c9e1a2f/raw.txt');
  });
});

describe('parts', () => {
  it('stores a file in one piece up to the limit and splits above it', () => {
    expect(partCount(0, 100)).toBe(1);
    expect(partCount(100, 100)).toBe(1);
    expect(partCount(101, 100)).toBe(2);
    expect(partCount(250, 100)).toBe(3);
    expect(partSizes(0, 100)).toEqual([0]);
    expect(partSizes(100, 100)).toEqual([100]);
    expect(partSizes(250, 100)).toEqual([100, 100, 50]);
    expect(partSizes(200, 100)).toEqual([100, 100]);
  });

  it('names the physical files', () => {
    expect(physicalPaths('a/b.txt', 1)).toEqual(['a/b.txt']);
    expect(physicalPaths('a/b.txt', 3)).toEqual([
      'a/b.txt.part-0001',
      'a/b.txt.part-0002',
      'a/b.txt.part-0003',
    ]);
  });
});

describe('parsePhysicalPath', () => {
  it.each([
    ['manifest.json', 'manifest', null],
    ['README.txt', 'readme', null],
    ['book.json', 'book', null],
    ['manuscript/index.json', 'index', null],
    ['trash/index-0002.json', 'index', null],
    ['manuscript/0001__3c9e1a2f/section.json', 'section', null],
    ['manuscript/0001__3c9e1a2f/text.txt', 'text', null],
    ['manuscript/0001__3c9e1a2f/text.txt.part-0002', 'text', 2],
    ['trash/00001__3c9e1a2f/content.jsonl.part-0001', 'jsonl', 1],
    ['maps/0001__3c9e1a2f/nodes.jsonl', 'jsonl', null],
    ['maps/0001__3c9e1a2f/raw.txt', 'text', null],
    ['codex/entries.jsonl', 'jsonl', null],
    ['foreshadows.jsonl.part-0003', 'jsonl', 3],
    [`images/${ID}.png.part-0002`, 'image', 2],
    ['blobs/00000012.txt', 'text', null],
    ['SHA256SUMS', 'inventory', null],
    ['SHA256SUMS-0002', 'inventory', null],
  ])('accepts %s', (path, kind, part) => {
    const parsed = parsePhysicalPath(path);
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({ kind, part });
    expect(path.startsWith(parsed!.logical)).toBe(true);
  });

  it.each([
    '',
    '/etc/passwd',
    '../manifest.json',
    'manuscript/../manifest.json',
    'manuscript/0001__3c9e1a2f/../../book.json',
    './book.json',
    'book.json/',
    'C:\\book.json',
    'manuscript\\index.json',
    'book.txt',
    'manifest.json.part-0001',
    'manuscript/index.json.part-0001',
    'SHA256SUMS.part-0001',
    'manuscript/0001__3C9E1A2F/text.txt',
    'manuscript/001__3c9e1a2f/text.txt',
    'manuscript/0001__3c9e1a2f/other.txt',
    'manuscript/0001__3c9e1a2f/text.txt.part-0000',
    'manuscript/0001__3c9e1a2f/text.txt.part-1',
    'images/photo.png',
    `images/${ID}.svg`,
    `images/${ID}.png/extra`,
    'blobs/7.txt',
    'notes/anything.txt',
    `${'a/'.repeat(200)}x`,
  ])('rejects %j', (path) => {
    expect(parsePhysicalPath(path)).toBeNull();
  });

  it('knows which logical files may be split', () => {
    expect(isSplittable('manuscript/0001__3c9e1a2f/text.txt')).toBe(true);
    expect(isSplittable(`images/${ID}.webp`)).toBe(true);
    expect(isSplittable('manifest.json')).toBe(false);
    expect(isSplittable('manuscript/index.json')).toBe(false);
    expect(isSplittable('SHA256SUMS')).toBe(false);
  });
});

describe('inventory', () => {
  const hash = 'a'.repeat(64);

  it('writes and reads shasum lines', () => {
    const line = inventoryLine(hash, 'manuscript/0001__3c9e1a2f/text.txt');
    expect(line).toBe(`${hash}  manuscript/0001__3c9e1a2f/text.txt`);
    expect(parseInventoryLine(line)).toEqual({
      sha256: hash,
      path: 'manuscript/0001__3c9e1a2f/text.txt',
    });
  });

  it.each([
    `${hash} book.json`,
    `${hash}  ../book.json`,
    `${hash}  /book.json`,
    `${hash}  unknown.txt`,
    `${hash.slice(1)}  book.json`,
    `${hash.toUpperCase()}  book.json`,
    `${hash}  book.json trailing`,
    '',
  ])('rejects the line %j', (line) => {
    expect(parseInventoryLine(line)).toBeNull();
  });

  it('pages inventory lines on line boundaries so every page fits one file', () => {
    const lines = Array.from({ length: 10 }, (_, i) =>
      inventoryLine(hash, `blobs/${String(i).padStart(8, '0')}.txt`),
    );
    const lineBytes = lines[0]!.length + 1;
    const pages = paginateInventory(lines, lineBytes * 4 + 1);
    expect(pages.map((p) => p.length)).toEqual([4, 4, 2]);
    expect(pages.flat()).toEqual(lines);
    expect(paginateInventory([], 100)).toEqual([[]]);
    expect(() => paginateInventory(lines, 10)).toThrow(RangeError);
  });
});
