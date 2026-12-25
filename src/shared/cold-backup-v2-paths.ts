import { backupTimestamp, slugifyTitle } from './cold-backup.ts';

/**
 * Cold backup v2 folder format (M12, COLD_BACKUP_FORMAT §9): constants and every path the format can
 * contain. No record in a backup stores a path: each one is built here from numbers and ids, and
 * `parsePhysicalPath` accepts nothing else, so a hostile folder cannot name a file outside itself.
 */

export const COLD_BACKUP_V2_VERSION = 2;

/** Every physical file is at most this many bytes (COLD-12). */
export const MAX_FILE_BYTES = 67_108_864;
/** Every JSONL line, including its newline, is at most this many bytes. */
export const MAX_RECORD_BYTES = 8_388_608;
/** An index page lists at most this many entries (and always fits in one physical file). */
export const MAX_INDEX_ENTRIES = 5_000;

export interface V2Limits {
  maxFileBytes: number;
  maxRecordBytes: number;
  maxIndexEntries: number;
}

export const DEFAULT_V2_LIMITS: V2Limits = {
  maxFileBytes: MAX_FILE_BYTES,
  maxRecordBytes: MAX_RECORD_BYTES,
  maxIndexEntries: MAX_INDEX_ENTRIES,
};

/** Smallest limits a manifest may declare; only tests go below the defaults. */
export const MIN_V2_LIMITS: V2Limits = {
  maxFileBytes: 4096,
  maxRecordBytes: 256,
  maxIndexEntries: 1,
};

/** Compares the declared limits with the format's bounds and with each other. */
export function limitsProblem(limits: V2Limits): string | null {
  const { maxFileBytes, maxRecordBytes, maxIndexEntries } = limits;
  if (
    !Number.isInteger(maxFileBytes) ||
    maxFileBytes < MIN_V2_LIMITS.maxFileBytes ||
    maxFileBytes > MAX_FILE_BYTES
  ) {
    return 'maxFileBytes is out of range.';
  }
  if (
    !Number.isInteger(maxRecordBytes) ||
    maxRecordBytes < MIN_V2_LIMITS.maxRecordBytes ||
    maxRecordBytes > MAX_RECORD_BYTES
  ) {
    return 'maxRecordBytes is out of range.';
  }
  if (maxRecordBytes > maxFileBytes) return 'maxRecordBytes is larger than maxFileBytes.';
  if (
    !Number.isInteger(maxIndexEntries) ||
    maxIndexEntries < MIN_V2_LIMITS.maxIndexEntries ||
    maxIndexEntries > MAX_INDEX_ENTRIES
  ) {
    return 'maxIndexEntries is out of range.';
  }
  return null;
}

/** Highest part number a split file may have; 9,999 parts of 64 MiB is far beyond any real book. */
export const MAX_PARTS = 9999;

// ---------------------------------------------------------------------------------------------
// Export folder names

export const EXPORT_FOLDER_SUFFIX = '.novelstudio';
/** `2026-10-20_184909Z__my-novel.novelstudio`, with `-2`, `-3`… after the timestamp on a collision. */
export const EXPORT_FOLDER_PATTERN = /^\d{4}-\d{2}-\d{2}_\d{6}Z(?:-\d+)?__.*\.novelstudio$/;
/** A folder an export is still writing. It is never a completed backup. */
export const PARTIAL_FOLDER_PATTERN =
  /^\.\d{4}-\d{2}-\d{2}_\d{6}Z(?:-\d+)?__.*\.novelstudio\.partial-[0-9a-f]{8}$/;

export function exportFolderName(date: Date, title: string, attempt = 1): string {
  const stamp = backupTimestamp(date) + (attempt > 1 ? `-${attempt}` : '');
  return `${stamp}__${slugifyTitle(title)}${EXPORT_FOLDER_SUFFIX}`;
}

export function partialFolderName(finalName: string, randomHex8: string): string {
  return `.${finalName}.partial-${randomHex8}`;
}

// ---------------------------------------------------------------------------------------------
// Fixed logical files

export const MANIFEST_PATH = 'manifest.json';
export const README_PATH = 'README.txt';
export const BOOK_PATH = 'book.json';
export const CODEX_CATEGORIES_PATH = 'codex/categories.jsonl';
export const CODEX_ENTRIES_PATH = 'codex/entries.jsonl';
export const FORESHADOWS_PATH = 'foreshadows.jsonl';
export const SNAPSHOTS_PATH = 'snapshots.jsonl';
export const WARNINGS_PATH = 'warnings.jsonl';
export const NOTES_PATH = 'notes.jsonl';
export const INVENTORY_PATH = 'SHA256SUMS';

export const COLLECTIONS = ['manuscript', 'trash', 'maps', 'images'] as const;
export type Collection = (typeof COLLECTIONS)[number];

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** `manuscript/index.json`, then `manuscript/index-0002.json`, … Index pages are never byte-split. */
export function indexPagePath(collection: Collection, page: number): string {
  return page === 1 ? `${collection}/index.json` : `${collection}/index-${pad(page, 4)}.json`;
}

/** `SHA256SUMS`, then `SHA256SUMS-0002`, … Inventory pages are never byte-split. */
export function inventoryPagePath(page: number): string {
  return page === 1 ? INVENTORY_PATH : `${INVENTORY_PATH}-${pad(page, 4)}`;
}

/** Digits of the number prefix of a folder: at least four, wider when the collection needs it. */
export function dirNumberWidth(count: number): number {
  return Math.max(4, String(Math.max(count, 1)).length);
}

/**
 * `0003__3c9e1a2f`: the 1-based position in reading order and the first 8 characters of the id,
 * lowercased (a restored backup may carry uppercase UUIDs; paths are always lowercase).
 */
export function entryDirName(position: number, count: number, id: string): string {
  return `${pad(position, dirNumberWidth(count))}__${id.slice(0, 8).toLowerCase()}`;
}

export const ENTRY_DIR_PATTERN = /^\d{4,}__[0-9a-f]{8}$/;

export function sectionFilePath(
  collection: 'manuscript' | 'trash',
  dir: string,
  file: 'section.json' | 'text.txt' | 'content.jsonl',
): string {
  return `${collection}/${dir}/${file}`;
}

export function mapFilePath(
  dir: string,
  file: 'map.json' | 'nodes.jsonl' | 'edges.jsonl' | 'raw.txt',
): string {
  return `maps/${dir}/${file}`;
}

export const IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
} as const;
export type ImageMime = keyof typeof IMAGE_EXTENSIONS;

/**
 * Named by the asset id only, lowercased; the index keeps the id unchanged and the original file name.
 */
export function imagePath(assetId: string, mime: ImageMime): string {
  return `images/${assetId.toLowerCase()}.${IMAGE_EXTENSIONS[mime]}`;
}

/** Side file for one very long string (COLD_BACKUP_FORMAT §9.5): `blobs/00000007.txt`. */
export function blobPath(id: number): string {
  return `blobs/${pad(id, 8)}.txt`;
}

// ---------------------------------------------------------------------------------------------
// Parts

/** How many physical files hold a logical file of `bytes` bytes: one unless it exceeds the limit. */
export function partCount(bytes: number, maxFileBytes: number): number {
  return Math.max(1, Math.ceil(bytes / maxFileBytes));
}

/** Sizes of the physical files: all exactly `maxFileBytes` except the last, which has the rest. */
export function partSizes(bytes: number, maxFileBytes: number): number[] {
  const count = partCount(bytes, maxFileBytes);
  return Array.from({ length: count }, (_, i) =>
    i < count - 1 ? maxFileBytes : bytes - maxFileBytes * (count - 1),
  );
}

/** `x.txt` for an unsplit file, `x.txt.part-0001` … for a split one. */
export function physicalPaths(logicalPath: string, parts: number): string[] {
  if (parts <= 1) return [logicalPath];
  return Array.from({ length: parts }, (_, i) => `${logicalPath}.part-${pad(i + 1, 4)}`);
}

// ---------------------------------------------------------------------------------------------
// Recognizing paths

const HEX8 = '[0-9a-f]{8}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Logical files and whether a physical file of that kind may be split into parts. */
const LOGICAL_PATHS: readonly { pattern: RegExp; kind: PathKind; splittable: boolean }[] = [
  { pattern: /^manifest\.json$/, kind: 'manifest', splittable: false },
  { pattern: /^README\.txt$/, kind: 'readme', splittable: false },
  { pattern: /^book\.json$/, kind: 'book', splittable: false },
  { pattern: /^codex\/(?:categories|entries)\.jsonl$/, kind: 'jsonl', splittable: true },
  {
    pattern: /^(?:foreshadows|notes|snapshots|warnings)\.jsonl$/,
    kind: 'jsonl',
    splittable: true,
  },
  {
    pattern: /^(?:manuscript|trash|maps|images)\/index(?:-\d{4,})?\.json$/,
    kind: 'index',
    splittable: false,
  },
  {
    pattern: new RegExp(`^(?:manuscript|trash)/\\d{4,}__${HEX8}/section\\.json$`),
    kind: 'section',
    splittable: false,
  },
  {
    pattern: new RegExp(`^(?:manuscript|trash)/\\d{4,}__${HEX8}/text\\.txt$`),
    kind: 'text',
    splittable: true,
  },
  {
    pattern: new RegExp(`^(?:manuscript|trash)/\\d{4,}__${HEX8}/content\\.jsonl$`),
    kind: 'jsonl',
    splittable: true,
  },
  { pattern: new RegExp(`^maps/\\d{4,}__${HEX8}/map\\.json$`), kind: 'map', splittable: false },
  {
    pattern: new RegExp(`^maps/\\d{4,}__${HEX8}/(?:nodes|edges)\\.jsonl$`),
    kind: 'jsonl',
    splittable: true,
  },
  { pattern: new RegExp(`^maps/\\d{4,}__${HEX8}/raw\\.txt$`), kind: 'text', splittable: true },
  {
    pattern: new RegExp(`^images/${UUID}\\.(?:png|jpg|webp|gif)$`),
    kind: 'image',
    splittable: true,
  },
  { pattern: /^blobs\/\d{8}\.txt$/, kind: 'text', splittable: true },
  { pattern: /^SHA256SUMS(?:-\d{4,})?$/, kind: 'inventory', splittable: false },
];

export type PathKind =
  | 'manifest'
  | 'readme'
  | 'book'
  | 'index'
  | 'section'
  | 'map'
  | 'text'
  | 'jsonl'
  | 'image'
  | 'inventory';

export interface PhysicalPath {
  /** The logical file this physical file belongs to. */
  logical: string;
  /** 1-based part number, or `null` for an unsplit file. */
  part: number | null;
  kind: PathKind;
}

const PART_SUFFIX = /^(.*)\.part-(\d{4})$/;

/**
 * Accepts a relative path only if it is exactly one of the shapes the format defines. Anything else
 * (`..`, absolute paths, backslashes, other names, a part number on a file that is never split,
 * part 0) returns `null`.
 */
export function parsePhysicalPath(relative: string): PhysicalPath | null {
  if (relative.length === 0 || relative.length > 300) return null;
  const partMatch = PART_SUFFIX.exec(relative);
  const logical = partMatch ? partMatch[1]! : relative;
  const part = partMatch ? Number(partMatch[2]) : null;
  if (part !== null && (part < 1 || part > MAX_PARTS)) return null;
  const known = LOGICAL_PATHS.find((p) => p.pattern.test(logical));
  if (!known) return null;
  if (part !== null && !known.splittable) return null;
  return { logical, part, kind: known.kind };
}

export function isSplittable(logicalPath: string): boolean {
  return LOGICAL_PATHS.some((p) => p.splittable && p.pattern.test(logicalPath));
}

/** The inventory line for one file in `shasum -a 256` text format (two spaces, relative path). */
export function inventoryLine(sha256Hex: string, relativePath: string): string {
  return `${sha256Hex}  ${relativePath}`;
}

const INVENTORY_LINE = /^([0-9a-f]{64}) {2}(\S+)$/;

/** Parses one inventory line; the path must be a path the format defines. */
export function parseInventoryLine(line: string): { sha256: string; path: string } | null {
  const match = INVENTORY_LINE.exec(line);
  if (!match || parsePhysicalPath(match[2]!) === null) return null;
  return { sha256: match[1]!, path: match[2]! };
}

/**
 * Splits inventory lines into pages that each fit one physical file. A page ends on a line boundary,
 * so every page is valid input for `shasum -a 256 -c` on its own.
 */
export function paginateInventory(lines: readonly string[], maxFileBytes: number): string[][] {
  const encoder = new TextEncoder();
  const pages: string[][] = [[]];
  let used = 0;
  for (const line of lines) {
    const size = encoder.encode(line).length + 1;
    if (size > maxFileBytes) throw new RangeError('An inventory line is larger than one file.');
    if (used + size > maxFileBytes) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1]!.push(line);
    used += size;
  }
  return pages;
}

/** Added to `README.txt` when the backup holds passage notes. */
export const COLD_BACKUP_V2_README_NOTES =
  "- notes.jsonl holds the author's private passage notes and their history. This folder is a full copy of the project, not a copy for readers.";

/** Exact text of `README.txt` (COLD_BACKUP_FORMAT §9.9). */
export const COLD_BACKUP_V2_README = [
  'NovelStudio cold backup (folder format, version 2).',
  'This folder is a complete, self-contained copy of one book. Nothing here needs NovelStudio to be read.',
  '- manifest.json describes the backup; book.json holds the book details and settings.',
  '- manuscript/ lists the sections in reading order (index.json). Each numbered folder is one section:',
  '  text.txt is its readable text, content.jsonl is the same text with formatting (one block per line).',
  '  Print the whole manuscript in order with: cat manuscript/*/text.txt*',
  '  (the * also picks up text.txt.part-0001, ... of a text file over 64 MiB, in the right order).',
  '- trash/ holds deleted-but-recoverable sections in the same layout.',
  '- codex/ holds characters and worldbuilding, maps/ the story diagrams, foreshadows.jsonl the setup/payoff threads.',
  '- images/ holds the pictures as ordinary files; images/index.json lists their original names.',
  "  Sections refer to images by asset id ('image' blocks in content.jsonl, 'headerAssetId' in section.json).",
  '- A file over 64 MiB is stored in parts. Join them in order, into a file outside this folder: cat name.part-* > ~/name',
  '- Check that nothing is missing or changed, inside this folder: cat SHA256SUMS* | shasum -a 256 -c',
  '- Restore with NovelStudio: Library > New > Import, or `npm run restore:cold -- <this folder>`.',
  '- Format specification: docs/COLD_BACKUP_FORMAT.md in the NovelStudio repository.',
].join('\n');
