import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BOOK_PATH,
  EXPORT_FOLDER_PATTERN,
  INVENTORY_PATH,
  MANIFEST_PATH,
} from '../../shared/cold-backup-v2-paths.ts';
import {
  BACKUP_FILE_PATTERN,
  backupFileName,
  bookFolderName,
  CHECKSUM_SUFFIX,
  COLD_BACKUP_MAX_IMAGE_BYTES,
  COLD_BACKUP_README,
  computeStats,
} from '../../shared/cold-backup.ts';
import { NOTE_MARK, stripNotes } from '../../shared/author-notes.ts';
import { formatBytes } from '../../shared/image-sizing.ts';
import { computeDisplayTitles, UNTITLED } from '../../shared/numbering.ts';
import type { ContentDoc } from '../../shared/schemas/content.ts';
import type { AutoDailyLast } from '../../shared/schemas/config.ts';
import type {
  ColdBackupSettings,
  ColdBackupSettingsResponse,
  ExportAllResponse,
  ExportResult,
  PutColdBackupSettingsBody,
  ValidateLocationResponse,
  VerifyResult,
} from '../../shared/schemas/cold-backup-settings.ts';
import {
  COLD_BACKUP_FORMAT,
  COLD_BACKUP_VERSION,
  coldBackupSchema,
  type ColdBackupStats,
  type ColdAsset,
  type ColdBackupDoc,
  type ColdSection,
  type ColdTrashedSection,
} from '../../shared/schemas/cold-backup.ts';
import { readConfig, writeConfig, writeFileAtomic } from '../config.ts';
import { getSchemaVersion } from '../db/migrate.ts';
import { ApiError } from '../errors.ts';
import { listBooks, parseSettingsObject, parseStructure } from '../repos/books.ts';
import {
  getBookExportRow,
  listBookAssets,
  listFullNodes,
  type FullNodeRow,
} from '../repos/cold-backup.ts';
import { listCategories, listEntries } from '../repos/codex.ts';
import { getMapRawData, listMaps } from '../repos/maps.ts';
import { listThreads } from '../repos/foreshadows.ts';
import { listBookSnapshots } from '../repos/snapshots.ts';
import { assetFilePath } from './assets.ts';
import {
  findBookFolder,
  parseJsonObject,
  readAppVersion,
  recordColdBackupLast,
  type ColdBackupContext,
} from './cold-backup-common.ts';
import { exportBookV2 } from './cold-backup-v2-export.ts';
import { verifyColdBackupV2 } from './cold-backup-v2-verify.ts';
import {
  assertLocationAllowed,
  checkLocation,
  defaultRepoRoot,
  LOCATION_INVALID,
  LOCATION_UNAVAILABLE,
  type CheckedLocation,
} from './cold-backup-location.ts';

/** `YYYY-MM-DD` in the machine's local time zone: "once per day" means the user's calendar day. */
function localDateString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function tooLarge(title: string, imageBytes: number): ApiError {
  return new ApiError(
    413,
    'COLD_BACKUP_TOO_LARGE',
    `The images of "${title}" total ${formatBytes(imageBytes)}, which is too much for a single cold backup file. Nothing was written. Remove some images or use the hot backup instead.`,
  );
}

export interface ExportOptions {
  dir?: string;
  includeSnapshots?: boolean;
}

/** What the deprecated v1 writer returns: one `.novelstudio.json` file and its `.sha256` sidecar. */
export interface ExportResultV1 {
  bookId: string;
  title: string;
  file: string;
  checksumFile: string;
  bytes: number;
  sha256: string;
  exportedAt: string;
  stats: ColdBackupStats;
  warnings: string[];
}

const sha256Hex = (data: Uint8Array | string): string =>
  crypto.createHash('sha256').update(data).digest('hex');

/** The v1 format has no notes, so its (deprecated) writer leaves their marks out of the text. */
function withoutNotes(content: Record<string, unknown> | null): Record<string, unknown> | null {
  if (content === null || !JSON.stringify(content).includes(NOTE_MARK)) return content;
  try {
    return stripNotes(content as unknown as ContentDoc) as unknown as Record<string, unknown>;
  } catch {
    return content;
  }
}

const byPositionThenId = (a: FullNodeRow, b: FullNodeRow): number =>
  a.position - b.position || a.id.localeCompare(b.id);

/**
 * Reads everything in one transaction and builds the validated document (COLD-03, COLD-04).
 *
 * @deprecated M12: the v1 single-file format is superseded by the v2 folder format (COLD_BACKUP_FORMAT §9).
 * Kept, not removed, until v2 export ships: it still writes today's backups and generates v1 fixtures.
 */
export function buildColdBackup(
  ctx: ColdBackupContext,
  bookId: string,
  options: { includeSnapshots: boolean; now: Date },
): ColdBackupDoc {
  const { db, paths } = ctx;
  const loaded = db.transaction(() => {
    const book = getBookExportRow(db, bookId);
    if (!book) throw new ApiError(404, 'NOT_FOUND', 'Book not found.');
    const maps = listMaps(db, bookId);
    // MAP-08: a damaged map also carries its stored text, so nothing is lost on restore.
    const rawMapData = new Map<string, string>();
    for (const m of maps) {
      const raw = m.damaged ? getMapRawData(db, m.id) : null;
      if (raw !== null) rawMapData.set(m.id, raw);
    }
    return {
      book,
      nodes: listFullNodes(db, bookId),
      assets: listBookAssets(db, bookId),
      categories: listCategories(db, bookId),
      entries: listEntries(db, bookId),
      maps,
      rawMapData,
      threads: listThreads(db, bookId),
      snapshots: options.includeSnapshots ? listBookSnapshots(db, bookId) : null,
      schemaVersion: getSchemaVersion(db),
    };
  })();

  const imageBytes = loaded.assets.reduce((sum, a) => sum + a.bytes, 0);
  if (imageBytes > (ctx.maxImageBytes ?? COLD_BACKUP_MAX_IMAGE_BYTES)) {
    throw tooLarge(loaded.book.title, imageBytes);
  }

  const warnings: string[] = [];
  const structure = parseStructure(loaded.book.settings);
  const titles = computeDisplayTitles(loaded.nodes, structure);

  const childrenOf = new Map<string | null, FullNodeRow[]>();
  for (const node of loaded.nodes) {
    if (node.deletedAt !== null) continue;
    const list = childrenOf.get(node.parentId);
    if (list) list.push(node);
    else childrenOf.set(node.parentId, [node]);
  }
  let placed = 0;
  const toSection = (node: FullNodeRow): ColdSection => {
    placed += 1;
    const content = withoutNotes(parseJsonObject(node.content));
    if (content === null) {
      warnings.push(`Section ${node.id}: its formatted text could not be read; plainText is kept.`);
    }
    return {
      id: node.id,
      kind: node.kind,
      title: node.title,
      displayTitle: titles.get(node.id) ?? (node.title || UNTITLED),
      numbered: node.numbered,
      status: node.status,
      synopsis: node.synopsis,
      wordCount: node.wordCount,
      plainText: node.plainText,
      content,
      headerAssetId: node.headerAssetId,
      rev: node.rev,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      children: (childrenOf.get(node.id) ?? []).sort(byPositionThenId).map(toSection),
    };
  };

  const manuscript = (childrenOf.get(null) ?? []).sort(byPositionThenId).map(toSection);
  const trash: ColdTrashedSection[] = loaded.nodes
    .filter((n) => n.deletedAt !== null)
    .sort(
      (a, b) =>
        (a.deletedAt as string).localeCompare(b.deletedAt as string) ||
        a.position - b.position ||
        a.id.localeCompare(b.id),
    )
    .map((node) => ({
      ...toSection(node),
      deletedAt: node.deletedAt as string,
      originalParentId: node.parentId,
    }));
  if (placed !== loaded.nodes.length) {
    warnings.push(`${loaded.nodes.length - placed} sections could not be placed in the tree.`);
  }

  const assets: ColdAsset[] = [];
  for (const asset of loaded.assets) {
    let data: Buffer;
    try {
      data = fs.readFileSync(assetFilePath(paths.assetsDir, asset));
    } catch {
      warnings.push(
        `Image ${asset.id} (${asset.fileName}) is missing on disk and was not included.`,
      );
      continue;
    }
    if (sha256Hex(data) !== asset.sha256) {
      warnings.push(
        `Image ${asset.id} (${asset.fileName}) does not match its checksum; included anyway.`,
      );
    }
    assets.push({
      id: asset.id,
      fileName: asset.fileName,
      mime: asset.mime,
      bytes: data.length,
      sha256: asset.sha256,
      dataBase64: data.toString('base64'),
    });
  }

  const snapshots =
    loaded.snapshots?.map((s) => ({
      id: s.id,
      nodeId: s.nodeId,
      content: withoutNotes(parseJsonObject(s.content)),
      wordCount: s.wordCount,
      reason: s.reason,
      createdAt: s.createdAt,
    })) ?? null;

  const categoryOrder = new Map(loaded.categories.map((c, i) => [c.id, i]));
  const codex: ColdBackupDoc['codex'] = {
    categories: loaded.categories.map((c) => ({
      id: c.id,
      name: c.name,
      position: c.position,
      fieldTemplate: c.fieldTemplate,
    })),
    entries: loaded.entries
      .sort(
        (a, b) =>
          (categoryOrder.get(a.categoryId) ?? 0) - (categoryOrder.get(b.categoryId) ?? 0) ||
          a.position - b.position ||
          a.id.localeCompare(b.id),
      )
      .map((e) => ({
        id: e.id,
        categoryId: e.categoryId,
        title: e.title,
        summary: e.summary,
        fields: e.fields,
        imageAssetId: e.imageAssetId,
        position: e.position,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
      })),
  };

  const maps: ColdBackupDoc['maps'] = loaded.maps.map((m, position) => {
    const rawData = loaded.rawMapData.get(m.id);
    if (m.damaged) {
      warnings.push(
        `Map "${m.title}": part of its stored data could not be read; the backup keeps it unchanged in "rawData".`,
      );
    }
    return {
      id: m.id,
      title: m.title,
      template: m.template,
      position,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      data: m.data,
      ...(rawData !== undefined ? { rawData } : {}),
    };
  });

  const foreshadows: ColdBackupDoc['foreshadows'] = loaded.threads.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    color: t.color,
    notes: t.notes,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    occurrences: t.occurrences.map((o) => ({
      id: o.id,
      nodeId: o.nodeId,
      role: o.role,
      excerpt: o.excerpt,
      note: o.note,
      anchored: o.anchored,
      anchorState: o.anchorState,
      createdAt: o.createdAt,
    })),
  }));

  const partial = {
    manuscript,
    trash,
    codex,
    maps,
    foreshadows,
    assets,
    snapshots,
  };
  const doc: ColdBackupDoc = {
    _readme: COLD_BACKUP_README,
    format: COLD_BACKUP_FORMAT,
    formatVersion: COLD_BACKUP_VERSION,
    exportedAt: options.now.toISOString(),
    app: {
      name: 'NovelStudio',
      version: readAppVersion(ctx.repoRoot ?? defaultRepoRoot()),
      dbSchemaVersion: loaded.schemaVersion,
    },
    stats: computeStats(partial),
    warnings,
    book: {
      id: loaded.book.id,
      title: loaded.book.title,
      author: loaded.book.author,
      description: loaded.book.description,
      coverAssetId: loaded.book.coverAssetId,
      settings: parseSettingsObject(loaded.book.settings),
      createdAt: loaded.book.createdAt,
      updatedAt: loaded.book.updatedAt,
    },
    ...partial,
  };
  const checked = coldBackupSchema.safeParse(doc);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new ApiError(
      500,
      'BACKUP_INVALID',
      `The backup could not be built: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
    );
  }
  return doc;
}

/** Checks a written file: sidecar checksum, JSON, format, schema and that `stats` match the content. */
export function verifyColdBackup(file: string): VerifyResult {
  const problems: string[] = [];
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return {
      file,
      ok: false,
      checksum: 'missing',
      problems: ['The file could not be read.'],
      stats: null,
    };
  }

  let checksum: VerifyResult['checksum'] = 'missing';
  const sidecar = (() => {
    try {
      return fs.readFileSync(file + CHECKSUM_SUFFIX, 'utf8');
    } catch {
      return null;
    }
  })();
  if (sidecar !== null) {
    const expected = /^([0-9a-f]{64}) [ *](.+?)\s*$/i.exec(sidecar.trim());
    const matches =
      expected !== null &&
      expected[1]?.toLowerCase() === sha256Hex(bytes) &&
      expected[2] === path.basename(file);
    checksum = matches ? 'ok' : 'mismatch';
    if (!matches) problems.push('The file does not match its .sha256 checksum.');
  }

  let doc: ColdBackupDoc | null = null;
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch (err) {
    problems.push(
      err instanceof RangeError
        ? 'The file is too large to read in one piece (too many or too large images).'
        : 'The file is not valid JSON.',
    );
  }
  if (json !== undefined) {
    const header = json as { format?: unknown; formatVersion?: unknown } | null;
    if (header?.format !== COLD_BACKUP_FORMAT) {
      problems.push('This is not a NovelStudio cold backup.');
    } else if (
      typeof header.formatVersion === 'number' &&
      header.formatVersion > COLD_BACKUP_VERSION
    ) {
      problems.push(
        `The file uses format version ${header.formatVersion}; this app supports up to ${COLD_BACKUP_VERSION}.`,
      );
    } else {
      const parsed = coldBackupSchema.safeParse(json);
      if (parsed.success) doc = parsed.data;
      else {
        const issue = parsed.error.issues[0];
        problems.push(
          `Invalid structure at ${issue?.path.join('.') ?? '?'}: ${issue?.message ?? ''}`,
        );
      }
    }
  }
  if (doc) {
    const actual = computeStats(doc);
    for (const key of Object.keys(actual) as (keyof typeof actual)[]) {
      if (actual[key] !== doc.stats[key]) {
        problems.push(`stats.${key} says ${doc.stats[key]} but the file contains ${actual[key]}.`);
      }
    }
  }
  return { file, ok: problems.length === 0, checksum, problems, stats: doc?.stats ?? null };
}

/** How much of a v1 file is searched for its book id; it sits near the top, after the warnings. */
const V1_ID_SEARCH_BYTES = 1024 * 1024;
const V2_BOOK_FILE_MAX_BYTES = 1024 * 1024;

const isRegularFile = (file: string): boolean => {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * The book id a completed backup belongs to, or `null` when that cannot be told cheaply and for
 * sure. A v1 file needs its `.sha256` sidecar and names the id near its top; a v2 folder needs a
 * regular `manifest.json`, `SHA256SUMS` and `book.json`, which holds the id.
 */
function backupBookId(file: string, directory: boolean): string | null {
  try {
    if (directory) {
      const bookFile = path.join(file, BOOK_PATH);
      if (!isRegularFile(path.join(file, MANIFEST_PATH))) return null;
      if (!isRegularFile(path.join(file, INVENTORY_PATH))) return null;
      const stat = fs.lstatSync(bookFile);
      if (!stat.isFile() || stat.size > V2_BOOK_FILE_MAX_BYTES) return null;
      const id = (JSON.parse(fs.readFileSync(bookFile, 'utf8')) as { id?: unknown }).id;
      return typeof id === 'string' ? id : null;
    }
    if (!isRegularFile(file + CHECKSUM_SUFFIX)) return null;
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(V1_ID_SEARCH_BYTES);
      const read = fs.readSync(fd, head, 0, head.length, 0);
      const match = /"book":\s*\{\s*"id":\s*"([^"\\]+)"/.exec(
        head.subarray(0, read).toString('utf8'),
      );
      return match ? match[1]! : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Deletes the oldest completed backups beyond `keep`, only among this book's own (COLD-06). A backup
 * is a v1 file (with its sidecar) or a v2 folder; both count together, newest by their timestamp.
 * Only backups that name this book's full id count (two books whose ids share the first eight
 * characters share a book folder). Anything else is left alone and not counted: unknown names, a
 * folder still being written (`.…partial-…`), a folder without a manifest, `SHA256SUMS` or
 * `book.json`, a v1 file without its sidecar, and symbolic links. Runs only after a successful
 * export, never for the one just written.
 */
function applyRetention(folder: string, keep: number, justWritten: string, bookId: string): void {
  const order = (name: string): [string, number] => {
    const m = /^(\d{4}-\d{2}-\d{2}_\d{6}Z)(?:-(\d+))?__/.exec(name);
    return [m?.[1] ?? name, Number(m?.[2] ?? 1)];
  };
  const completed = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => {
      if (entry.isFile()) {
        if (!BACKUP_FILE_PATTERN.test(entry.name)) return false;
      } else if (!entry.isDirectory() || !EXPORT_FOLDER_PATTERN.test(entry.name)) {
        return false;
      }
      return backupBookId(path.join(folder, entry.name), entry.isDirectory()) === bookId;
    })
    .map((entry) => ({ name: entry.name, directory: entry.isDirectory() }))
    .sort((a, b) => {
      const [sa, na] = order(a.name);
      const [sb, nb] = order(b.name);
      return sa === sb ? na - nb : sa < sb ? -1 : 1;
    });
  for (const { name, directory } of completed.slice(0, Math.max(0, completed.length - keep))) {
    if (name === justWritten) continue;
    fs.rmSync(path.join(folder, name), { recursive: directory, force: true });
    if (!directory) fs.rmSync(path.join(folder, name + CHECKSUM_SUFFIX), { force: true });
  }
}

/** Verifies a backup of either format: a v2 folder or a v1 file. Reads only. */
export async function verifyColdBackupPath(target: string): Promise<VerifyResult> {
  let isFolder = false;
  try {
    isFolder = fs.lstatSync(target).isDirectory();
  } catch {
    // Missing: the v1 verifier reports it as unreadable.
  }
  if (!isFolder) return verifyColdBackup(target);
  const result = await verifyColdBackupV2(target);
  return {
    file: target,
    ok: result.ok,
    checksum: result.checksum,
    problems: result.problems,
    stats: result.stats,
  };
}

export class ColdBackupService {
  constructor(private readonly ctx: ColdBackupContext) {}

  private now(): Date {
    return this.ctx.now ? this.ctx.now() : new Date();
  }

  settings(): ColdBackupSettingsResponse {
    const { coldBackup } = readConfig(this.ctx.paths.dataDir);
    return {
      settings: {
        dir: coldBackup.dir,
        keepNewestPerBook: coldBackup.keepNewestPerBook,
        includeSnapshots: coldBackup.includeSnapshots,
        reminderDays: coldBackup.reminderDays,
        autoDaily: coldBackup.autoDaily,
      },
      last: coldBackup.last,
      autoDailyLast: coldBackup.autoDailyLast,
      pickerSupported: process.platform === 'darwin',
    };
  }

  /** The folder may be unavailable right now (unplugged drive); only the policy is enforced here. */
  updateSettings(body: PutColdBackupSettingsBody): ColdBackupSettingsResponse {
    const config = readConfig(this.ctx.paths.dataDir);
    const next: ColdBackupSettings = { ...this.settings().settings };
    if (body.dir !== undefined)
      next.dir = body.dir === null ? null : assertLocationAllowed(body.dir, this.ctx);
    if (body.keepNewestPerBook !== undefined) next.keepNewestPerBook = body.keepNewestPerBook;
    if (body.includeSnapshots !== undefined) next.includeSnapshots = body.includeSnapshots;
    if (body.reminderDays !== undefined) next.reminderDays = body.reminderDays;
    if (body.autoDaily !== undefined) next.autoDaily = body.autoDaily;
    writeConfig(this.ctx.paths.dataDir, {
      ...config,
      coldBackup: { ...config.coldBackup, ...next },
    });
    return this.settings();
  }

  validate(dir: string): ValidateLocationResponse {
    try {
      const location = checkLocation(dir, this.ctx);
      return {
        ok: true,
        willCreate: !location.exists,
        message: location.exists
          ? 'This folder is ready for cold backups.'
          : 'This folder does not exist yet and will be created on the first export.',
      };
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === LOCATION_UNAVAILABLE || err.code === LOCATION_INVALID)
      ) {
        return { ok: false, code: err.code, message: err.message, willCreate: false };
      }
      throw err;
    }
  }

  private resolveDir(oneOff: string | undefined): string {
    const dir = oneOff ?? this.settings().settings.dir;
    if (!dir) {
      throw new ApiError(
        400,
        'COLD_BACKUP_NOT_CONFIGURED',
        'Set a cold backup folder in Settings first, or choose a folder to export to.',
      );
    }
    return dir;
  }

  /** Where an export would go and with which options. Writes nothing (CLI-04). */
  previewExport() {
    const { includeSnapshots, keepNewestPerBook } = this.settings().settings;
    const location = checkLocation(this.resolveDir(undefined), this.ctx, { probe: false });
    return { dir: location.dir, includeSnapshots, keepNewestPerBook };
  }

  /** Writes one book as a v2 backup folder (COLD-12) and returns where it is. */
  async exportBook(bookId: string, options: ExportOptions = {}): Promise<ExportResult> {
    const location = checkLocation(this.resolveDir(options.dir), this.ctx);
    return this.writeBook(bookId, location.dir, location.exists, options);
  }

  /**
   * @deprecated M12: writes the v1 single file. New backups are v2 folders (`exportBook`); this stays
   * so tests and fixtures can still produce the old format that restore and verify must keep reading.
   */
  exportBookV1(bookId: string, options: ExportOptions = {}): ExportResultV1 {
    const location = checkLocation(this.resolveDir(options.dir), this.ctx);
    return this.writeBookV1(bookId, location.dir, location.exists, options);
  }

  /** Live books only. The location is checked once up front, so an unavailable one writes nothing. */
  async exportAll(options: ExportOptions = {}): Promise<ExportAllResponse> {
    const location = checkLocation(this.resolveDir(options.dir), this.ctx);
    let exists = location.exists;
    const results: ExportAllResponse['results'] = [];
    for (const book of listBooks(this.ctx.db, { trashed: false, sort: 'title' })) {
      try {
        results.push({
          ok: true,
          bookId: book.id,
          title: book.title,
          result: await this.writeBook(book.id, location.dir, exists, options),
        });
        exists = true;
      } catch (err) {
        const apiError =
          err instanceof ApiError
            ? err
            : new ApiError(500, 'EXPORT_FAILED', (err as Error).message);
        results.push({
          ok: false,
          bookId: book.id,
          title: book.title,
          error: { code: apiError.code, message: apiError.message },
        });
      }
    }
    return { results };
  }

  /** Verifies the newest backup of each book: a v1 file or a v2 folder, whichever was written last. */
  async verifyLast(bookId?: string): Promise<(VerifyResult & { bookId: string })[]> {
    const { last } = this.settings();
    const results: (VerifyResult & { bookId: string })[] = [];
    for (const [id, entry] of Object.entries(last)) {
      if (bookId !== undefined && id !== bookId) continue;
      results.push({ bookId: id, ...(await verifyColdBackupPath(entry.file)) });
    }
    return results;
  }

  /**
   * COLD-11: once per local day, on the first start after it is switched on, back up the live books
   * changed since their last cold backup. Uses the normal exporter, so the location checks, atomic
   * writes, never-overwrite and retention rules all apply. A failure is recorded in config.json (and
   * shown in Settings) and retried at the next start; it is never silent.
   */
  async runAutoDaily(): Promise<AutoDailyLast | null> {
    const now = this.now();
    const today = localDateString(now);
    const config = readConfig(this.ctx.paths.dataDir);
    const cold = config.coldBackup;
    if (!cold.autoDaily) return null;
    if (cold.autoDailyLast?.date === today && cold.autoDailyLast.ok) return cold.autoDailyLast;

    const record = (ok: boolean, message: string): AutoDailyLast => {
      const outcome: AutoDailyLast = { date: today, at: now.toISOString(), ok, message };
      const fresh = readConfig(this.ctx.paths.dataDir);
      writeConfig(this.ctx.paths.dataDir, {
        ...fresh,
        coldBackup: { ...fresh.coldBackup, autoDailyLast: outcome },
      });
      return outcome;
    };

    if (!cold.dir) {
      return record(false, 'Automatic backup is on, but no cold backup folder is set.');
    }
    let location: CheckedLocation;
    try {
      location = checkLocation(cold.dir, this.ctx);
    } catch (err) {
      return record(false, `Not backed up: ${(err as Error).message}`);
    }

    const changed = listBooks(this.ctx.db, { trashed: false, sort: 'title' }).filter((book) => {
      const lastAt = cold.last[book.id]?.at;
      return lastAt === undefined || book.updatedAt > lastAt;
    });
    let exists = location.exists;
    const failures: string[] = [];
    for (const book of changed) {
      try {
        await this.writeBook(book.id, location.dir, exists, {});
        exists = true;
      } catch (err) {
        failures.push(`"${book.title}": ${(err as Error).message}`);
      }
    }
    if (failures.length > 0) {
      return record(false, `Some books were not backed up. ${failures.join(' ')}`);
    }
    return record(
      true,
      changed.length === 0
        ? 'No books changed since their last cold backup.'
        : `Backed up ${changed.length} changed ${changed.length === 1 ? 'book' : 'books'}.`,
    );
  }

  /**
   * One book as a v2 folder: written, verified and published by `exportBookV2` (which also records
   * the time for the reminder badge). Retention runs only after that succeeded and never fails it.
   */
  private async writeBook(
    bookId: string,
    baseDir: string,
    baseExists: boolean,
    options: ExportOptions,
  ): Promise<ExportResult> {
    const config = readConfig(this.ctx.paths.dataDir).coldBackup;
    const done = await exportBookV2(this.ctx, bookId, baseDir, baseExists, {
      includeSnapshots: options.includeSnapshots ?? config.includeSnapshots,
    });
    const warnings = [...done.warnings];
    if (config.keepNewestPerBook !== null) {
      try {
        applyRetention(
          path.dirname(done.folder),
          config.keepNewestPerBook,
          path.basename(done.folder),
          bookId,
        );
      } catch (err) {
        warnings.push(
          `The backup was written, but older backups could not be removed: ${(err as Error).message}`,
        );
      }
    }
    return {
      bookId: done.bookId,
      title: done.title,
      folder: done.folder,
      bytes: done.bytes,
      files: done.files,
      exportedAt: done.exportedAt,
      stats: done.stats,
      warnings,
    };
  }

  /** @deprecated M12: the v1 single-file writer behind `exportBookV1`. */
  private writeBookV1(
    bookId: string,
    baseDir: string,
    baseExists: boolean,
    options: ExportOptions,
  ): ExportResultV1 {
    const now = this.now();
    const config = readConfig(this.ctx.paths.dataDir).coldBackup;
    const doc = buildColdBackup(this.ctx, bookId, {
      includeSnapshots: options.includeSnapshots ?? config.includeSnapshots,
      now,
    });
    const bytes = (() => {
      try {
        return Buffer.from(JSON.stringify(doc, null, 2) + '\n', 'utf8');
      } catch (err) {
        if (!(err instanceof RangeError)) throw err;
        throw tooLarge(
          doc.book.title,
          doc.assets.reduce((sum, a) => sum + a.bytes, 0),
        );
      }
    })();
    const hash = sha256Hex(bytes);

    const createdDirs: string[] = [];
    const written: string[] = [];
    try {
      if (!baseExists && !fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { mode: 0o700 });
        createdDirs.push(baseDir);
      }
      let folder = findBookFolder(baseDir, bookId);
      if (!folder) {
        folder = path.join(baseDir, bookFolderName(doc.book.title, bookId));
        fs.mkdirSync(folder, { mode: 0o700 });
        createdDirs.push(folder);
      }

      let attempt = 1;
      let name = backupFileName(now, doc.book.title, attempt);
      while (
        fs.existsSync(path.join(folder, name)) ||
        fs.existsSync(path.join(folder, name + CHECKSUM_SUFFIX))
      ) {
        attempt += 1;
        name = backupFileName(now, doc.book.title, attempt);
      }
      const file = path.join(folder, name);
      const sidecar = file + CHECKSUM_SUFFIX;
      writeFileAtomic(file, bytes);
      written.push(file);
      writeFileAtomic(sidecar, `${hash}  ${name}\n`);
      written.push(sidecar);

      const verified = verifyColdBackup(file);
      const stats = verified.stats;
      if (
        !verified.ok ||
        verified.checksum !== 'ok' ||
        !stats ||
        JSON.stringify(stats) !== JSON.stringify(doc.stats)
      ) {
        throw new ApiError(
          500,
          'BACKUP_VERIFY_FAILED',
          `The backup was written but did not verify, so it was removed. ${verified.problems.join(' ')}`.trim(),
        );
      }

      const result: ExportResultV1 = {
        bookId,
        title: doc.book.title,
        file,
        checksumFile: sidecar,
        bytes: bytes.length,
        sha256: hash,
        exportedAt: doc.exportedAt,
        stats: doc.stats,
        warnings: [...doc.warnings],
      };
      this.recordLast(bookId, now, file, result.warnings);
      if (config.keepNewestPerBook !== null)
        applyRetention(folder, config.keepNewestPerBook, name, bookId);
      return result;
    } catch (err) {
      for (const f of written) fs.rmSync(f, { force: true });
      for (const d of createdDirs.reverse()) {
        try {
          fs.rmdirSync(d);
        } catch {
          // Not empty or already gone; leave it.
        }
      }
      throw err;
    }
  }

  private recordLast(bookId: string, at: Date, file: string, warnings: string[]): void {
    recordColdBackupLast(this.ctx, bookId, at, file, warnings);
  }
}
