import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { buildIndexPages, prettyJson } from '../../shared/cold-backup-v2-index.ts';
import {
  BOOK_PATH,
  CODEX_CATEGORIES_PATH,
  CODEX_ENTRIES_PATH,
  COLD_BACKUP_V2_README,
  COLD_BACKUP_V2_README_NOTES,
  COLD_BACKUP_V2_VERSION,
  DEFAULT_V2_LIMITS,
  entryDirName,
  exportFolderName,
  FORESHADOWS_PATH,
  imagePath,
  inventoryLine,
  inventoryPagePath,
  limitsProblem,
  MANIFEST_PATH,
  mapFilePath,
  NOTES_PATH,
  paginateInventory,
  partialFolderName,
  README_PATH,
  sectionFilePath,
  SNAPSHOTS_PATH,
  WARNINGS_PATH,
  type Collection,
  type V2Limits,
} from '../../shared/cold-backup-v2-paths.ts';
import { RecordTooLargeError } from '../../shared/cold-backup-v2-records.ts';
import { computeDisplayTitles, UNTITLED } from '../../shared/numbering.ts';
import { COLD_BACKUP_FORMAT, type ColdBackupStats } from '../../shared/schemas/cold-backup.ts';
import {
  blockRecordSchema,
  bookFileSchema,
  categoryRecordSchema,
  contentFormOf,
  contentRecords,
  COLLECTION_ENTRY_SCHEMAS,
  entryRecordSchema,
  foreshadowRecordSchema,
  mapFileSchema,
  mapPartRecordSchema,
  noteRecordSchema,
  sectionFileSchema,
  snapshotRecordSchema,
  type FileInfo,
  type Manifest,
} from '../../shared/schemas/cold-backup-v2.ts';
import { readConfig } from '../config.ts';
import { getSchemaVersion } from '../db/migrate.ts';
import { openSnapshotReader, type SnapshotReader } from '../db/snapshot-reader.ts';
import { ApiError } from '../errors.ts';
import { parseSettingsObject, parseStructure } from '../repos/books.ts';
import {
  getBookExportRow,
  getNodeBody,
  listBookAssets,
  listBookSnapshotIds,
  listEntryIds,
  listMapIds,
  listNodeMetas,
  listThreadIds,
  type NodeMeta,
} from '../repos/cold-backup.ts';
import { getEntry, listCategories } from '../repos/codex.ts';
import { getThread } from '../repos/foreshadows.ts';
import { getMap, getMapRawData } from '../repos/maps.ts';
import { getNote, listBookNoteIds, listNoteRevisions, listSnapshotNotes } from '../repos/notes.ts';
import { getSnapshot } from '../repos/snapshots.ts';
import { assetFilePath } from './assets.ts';
import { beginBookExport } from './book-export-lock.ts';
import {
  findBookFolder,
  parseJsonObject,
  readAppVersion,
  recordColdBackupLast,
  type ColdBackupContext,
} from './cold-backup-common.ts';
import { defaultRepoRoot } from './cold-backup-location.ts';
import {
  COPY_CHUNK_BYTES,
  ExportInternalError,
  FolderWriter,
  JsonlWriter,
  type FaultHook,
} from './cold-backup-v2-files.ts';
import { verifyColdBackupV2 } from './cold-backup-v2-verify.ts';
import { bookFolderName } from '../../shared/cold-backup.ts';

export interface ExportV2Options {
  dir?: string;
  includeSnapshots?: boolean;
  /** Lower limits make a small book exercise every splitting rule; only tests pass this. */
  limits?: V2Limits;
  /** Makes an export fail at a chosen step; only tests pass this. */
  fault?: FaultHook;
}

export interface ExportV2Result {
  bookId: string;
  title: string;
  /** The finished backup folder. */
  folder: string;
  /** Total size of every file in it. */
  bytes: number;
  files: number;
  exportedAt: string;
  stats: ColdBackupStats;
  warnings: string[];
  /** Largest buffer used while copying and writing, in bytes (memory stays bounded by this, not by book size). */
  largestBuffer: number;
}

type Ordered = { node: NodeMeta; depth: number };

const byPositionThenId = (a: NodeMeta, b: NodeMeta): number =>
  a.position - b.position || a.id.localeCompare(b.id);

/** Maps a failure while writing to the error the user sees; programming errors stay internal. */
export function mapExportError(err: unknown): unknown {
  if (err instanceof ApiError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    return new ApiError(
      507,
      'COLD_BACKUP_DISK_FULL',
      'There is not enough free space in the cold backup folder.',
    );
  }
  if (typeof code === 'string' && /^E[A-Z0-9]+$/.test(code)) {
    return new ApiError(500, 'COLD_BACKUP_WRITE_FAILED', (err as Error).message);
  }
  if (
    err instanceof ExportInternalError ||
    err instanceof RecordTooLargeError ||
    err instanceof RangeError
  ) {
    return new ApiError(500, 'BACKUP_INVALID', `The backup could not be built: ${err.message}`);
  }
  return err;
}

function fsyncDirectory(dir: string): void {
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Validates a record and returns the **original** value, never Zod's parsed copy: parsing rebuilds
 * objects and silently drops a key such as `__proto__` (and `z.object` strips unknown keys), while
 * the backup must keep everything the database holds, as v1 does. Fails with a message naming the
 * offending record, so a bug is visible and never a half-valid file.
 */
function checked<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ExportInternalError(
      `${what}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
    );
  }
  return value as z.output<S>;
}

/** An image in the data folder that could not be read: the data folder's problem, not the backup folder's. */
function unreadableImage(asset: { id: string; fileName: string }, err: unknown): ApiError {
  return new ApiError(
    500,
    'EXPORT_FAILED',
    `Image ${asset.id} (${asset.fileName}) could not be read from the NovelStudio data folder: ${(err as Error).message}`,
  );
}

/**
 * Writes one book as a v2 cold backup folder (COLD_BACKUP_FORMAT §9, COLD-12, COLD-13).
 *
 * - One consistent view: a dedicated read-only connection holds a single database snapshot while
 *   the files are written, so a save during the export cannot split the backup.
 * - Bounded memory: structure first, then one section / entry / thread / image at a time, streamed
 *   to disk. Nothing the size of the book is ever held.
 * - Safe publication: everything is written into a hidden `.partial-…` folder, flushed, read back
 *   and verified; only then is it renamed to its final name and the parent flushed. A failure
 *   removes only this export's own folder and leaves earlier exports and `coldBackup.last` alone.
 * - Size never fails an export (D5): oversized values are split by the format's own rules.
 */
export async function exportBookV2(
  ctx: ColdBackupContext,
  bookId: string,
  baseDir: string,
  baseExists: boolean,
  options: ExportV2Options = {},
): Promise<ExportV2Result> {
  const limits = options.limits ?? DEFAULT_V2_LIMITS;
  const problem = limitsProblem(limits);
  if (problem)
    throw new ApiError(500, 'BACKUP_INVALID', `The backup could not be built: ${problem}`);

  const now = ctx.now ? ctx.now() : new Date();
  const config = readConfig(ctx.paths.dataDir).coldBackup;
  const includeSnapshots = options.includeSnapshots ?? config.includeSnapshots;

  const release = beginBookExport(bookId);
  let snapshot: SnapshotReader | null = null;
  const createdDirs: string[] = [];
  let ownFolder: string | null = null;
  let writer: FolderWriter | null = null;
  try {
    snapshot = openSnapshotReader(ctx.paths.dbFile);
    const db = snapshot.db;
    const book = getBookExportRow(db, bookId);
    if (!book) throw new ApiError(404, 'NOT_FOUND', 'Book not found.');

    // -- Where it goes ------------------------------------------------------------------------
    if (!baseExists && !fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { mode: 0o700 });
      createdDirs.push(baseDir);
    }
    let bookFolder = findBookFolder(baseDir, bookId);
    if (!bookFolder) {
      bookFolder = path.join(baseDir, bookFolderName(book.title, bookId));
      fs.mkdirSync(bookFolder, { mode: 0o700 });
      createdDirs.push(bookFolder);
    }
    const firstName = exportFolderName(now, book.title);
    const partial = path.join(
      bookFolder,
      partialFolderName(firstName, crypto.randomBytes(4).toString('hex')),
    );
    await options.fault?.('create-folder', partial);
    fs.mkdirSync(partial, { mode: 0o700 });
    ownFolder = partial;
    writer = new FolderWriter(partial, limits, options.fault);
    const w = writer;

    // -- What it holds ------------------------------------------------------------------------
    const warnings: string[] = [];
    const stats: ColdBackupStats = {
      sections: 0,
      trashedSections: 0,
      words: 0,
      codexCategories: 0,
      codexEntries: 0,
      maps: 0,
      foreshadows: 0,
      occurrences: 0,
      assets: 0,
      snapshots: 0,
    };

    const noteIds = listBookNoteIds(db, bookId);
    const readme =
      noteIds.length > 0
        ? `${COLD_BACKUP_V2_README}\n${COLD_BACKUP_V2_README_NOTES}`
        : COLD_BACKUP_V2_README;
    await w.writeSmall(README_PATH, `${readme}\n`);
    const bookInfo = await w.writeSmall(
      BOOK_PATH,
      prettyJson(
        checked(
          bookFileSchema,
          {
            id: book.id,
            title: book.title,
            author: book.author,
            description: book.description,
            coverAssetId: book.coverAssetId,
            settings: parseSettingsObject(book.settings),
            createdAt: book.createdAt,
            updatedAt: book.updatedAt,
          },
          'book',
        ),
      ),
    );

    // Sections: manuscript in reading order, then the trash.
    const metas = listNodeMetas(db, bookId);
    const titles = computeDisplayTitles(metas, parseStructure(book.settings));
    const childrenOf = new Map<string | null, NodeMeta[]>();
    for (const node of metas) {
      if (node.deletedAt !== null) continue;
      const list = childrenOf.get(node.parentId);
      if (list) list.push(node);
      else childrenOf.set(node.parentId, [node]);
    }
    let placed = 0;
    const flatten = (roots: NodeMeta[]): Ordered[] => {
      const out: Ordered[] = [];
      const visit = (node: NodeMeta, depth: number) => {
        placed += 1;
        out.push({ node, depth });
        for (const child of (childrenOf.get(node.id) ?? []).sort(byPositionThenId))
          visit(child, depth + 1);
      };
      for (const root of roots) visit(root, 0);
      return out;
    };
    const manuscript = flatten((childrenOf.get(null) ?? []).sort(byPositionThenId));
    const trashRoots = metas
      .filter((n) => n.deletedAt !== null)
      .sort(
        (a, b) =>
          (a.deletedAt as string).localeCompare(b.deletedAt as string) ||
          a.position - b.position ||
          a.id.localeCompare(b.id),
      );
    const trash = flatten(trashRoots);
    if (placed !== metas.length) {
      warnings.push(`${metas.length - placed} sections could not be placed in the tree.`);
    }

    const writeSections = async (collection: 'manuscript' | 'trash', ordered: Ordered[]) => {
      const entries: unknown[] = [];
      for (const [i, { node, depth }] of ordered.entries()) {
        const dir = entryDirName(i + 1, ordered.length, node.id);
        const displayTitle = titles.get(node.id) ?? (node.title || UNTITLED);
        const body = getNodeBody(db, node.id);
        if (!body)
          throw new ExportInternalError(`Section ${node.id} disappeared from the snapshot.`);

        const text = await w.open(sectionFilePath(collection, dir, 'text.txt'));
        await text.write(Buffer.from(`${body.plainText}\n`, 'utf8'));
        const textInfo = await text.close();

        const stored = parseJsonObject(body.content);
        let contentInfo: FileInfo | null = null;
        let contentForm: 'blocks' | 'whole' | null = null;
        if (stored === null) {
          warnings.push(
            `Section ${node.id}: its formatted text could not be read; plainText is kept.`,
          );
        } else {
          contentForm = contentFormOf(stored);
          const jsonl = new JsonlWriter(w, sectionFilePath(collection, dir, 'content.jsonl'));
          for (const record of contentRecords(stored)) {
            await jsonl.append(checked(blockRecordSchema, record, `section ${node.id} content`));
          }
          contentInfo = await jsonl.close();
        }

        const isTrashRoot = collection === 'trash' && depth === 0;
        const section = checked(
          sectionFileSchema,
          {
            id: node.id,
            kind: node.kind,
            title: node.title,
            displayTitle,
            numbered: node.numbered,
            status: node.status,
            synopsis: body.synopsis,
            wordCount: node.wordCount,
            headerAssetId: node.headerAssetId,
            rev: node.rev,
            createdAt: node.createdAt,
            updatedAt: node.updatedAt,
            text: textInfo,
            content: contentInfo,
            contentForm,
            ...(isTrashRoot
              ? { deletedAt: node.deletedAt as string, originalParentId: node.parentId }
              : {}),
          },
          `section ${node.id}`,
        );
        await w.writeSmall(sectionFilePath(collection, dir, 'section.json'), prettyJson(section));
        entries.push({ id: node.id, depth, kind: node.kind, displayTitle, dir });
        if (collection === 'manuscript') {
          stats.sections += 1;
          stats.words += node.wordCount;
        } else stats.trashedSections += 1;
      }
      return entries;
    };
    const manuscriptEntries = await writeSections('manuscript', manuscript);
    const trashEntries = await writeSections('trash', trash);

    // Codex.
    const categories = listCategories(db, bookId);
    const categoryOrder = new Map(categories.map((c, i) => [c.id, i]));
    const categoryFile = new JsonlWriter(w, CODEX_CATEGORIES_PATH);
    for (const c of categories) {
      await categoryFile.append(
        checked(
          categoryRecordSchema,
          { id: c.id, name: c.name, position: c.position, fieldTemplate: c.fieldTemplate },
          `category ${c.id}`,
        ),
      );
      stats.codexCategories += 1;
    }
    const codexCategories = await categoryFile.close();
    const entryFile = new JsonlWriter(w, CODEX_ENTRIES_PATH);
    const entryIds = listEntryIds(db, bookId).sort(
      (a, b) => (categoryOrder.get(a.categoryId) ?? 0) - (categoryOrder.get(b.categoryId) ?? 0),
    );
    for (const { id } of entryIds) {
      const e = getEntry(db, id);
      if (!e) throw new ExportInternalError(`Codex entry ${id} disappeared from the snapshot.`);
      await entryFile.append(
        checked(
          entryRecordSchema,
          {
            id: e.id,
            categoryId: e.categoryId,
            title: e.title,
            summary: e.summary,
            fields: e.fields,
            imageAssetId: e.imageAssetId,
            position: e.position,
            createdAt: e.createdAt,
            updatedAt: e.updatedAt,
          },
          `codex entry ${e.id}`,
        ),
      );
      stats.codexEntries += 1;
    }
    const codexEntries = await entryFile.close();

    // Maps.
    const mapIds = listMapIds(db, bookId);
    const mapEntries: unknown[] = [];
    for (const [i, id] of mapIds.entries()) {
      const m = getMap(db, id);
      if (!m) throw new ExportInternalError(`Map ${id} disappeared from the snapshot.`);
      const dir = entryDirName(i + 1, mapIds.length, m.id);
      const { nodes, edges, ...view } = m.data;
      const nodeFile = new JsonlWriter(w, mapFilePath(dir, 'nodes.jsonl'));
      for (const node of nodes)
        await nodeFile.append(checked(mapPartRecordSchema, node, `map ${m.id} node`));
      const nodesInfo = await nodeFile.close();
      const edgeFile = new JsonlWriter(w, mapFilePath(dir, 'edges.jsonl'));
      for (const edge of edges)
        await edgeFile.append(checked(mapPartRecordSchema, edge, `map ${m.id} edge`));
      const edgesInfo = await edgeFile.close();
      let rawInfo: FileInfo | null = null;
      if (m.damaged) {
        // MAP-08: a damaged map also carries its stored text, so nothing is lost on restore.
        const raw = getMapRawData(db, m.id);
        if (raw !== null) {
          const rawFile = await w.open(mapFilePath(dir, 'raw.txt'));
          await rawFile.write(Buffer.from(raw, 'utf8'));
          rawInfo = await rawFile.close();
        }
        warnings.push(
          `Map "${m.title}": part of its stored data could not be read; the backup keeps it unchanged in "rawData".`,
        );
      }
      await w.writeSmall(
        mapFilePath(dir, 'map.json'),
        prettyJson(
          checked(
            mapFileSchema,
            {
              id: m.id,
              title: m.title,
              template: m.template,
              createdAt: m.createdAt,
              updatedAt: m.updatedAt,
              view,
              nodes: nodesInfo,
              edges: edgesInfo,
              raw: rawInfo,
            },
            `map ${m.id}`,
          ),
        ),
      );
      mapEntries.push({ id: m.id, title: m.title, template: m.template, dir });
      stats.maps += 1;
    }

    // Foreshadows.
    const threadFile = new JsonlWriter(w, FORESHADOWS_PATH);
    for (const id of listThreadIds(db, bookId)) {
      const t = getThread(db, id);
      if (!t) throw new ExportInternalError(`Foreshadow ${id} disappeared from the snapshot.`);
      await threadFile.append(
        checked(
          foreshadowRecordSchema,
          {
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
          },
          `foreshadow ${t.id}`,
        ),
      );
      stats.foreshadows += 1;
      stats.occurrences += t.occurrences.length;
    }
    const foreshadows = await threadFile.close();

    // Passage notes with their histories, one note at a time.
    let notesInfo: FileInfo | null = null;
    if (noteIds.length > 0) {
      const noteFile = new JsonlWriter(w, NOTES_PATH);
      for (const id of noteIds) {
        const n = getNote(db, id);
        if (!n) throw new ExportInternalError(`Note ${id} disappeared from the snapshot.`);
        await noteFile.append(
          checked(
            noteRecordSchema,
            {
              id: n.id,
              nodeId: n.nodeId,
              body: n.body,
              excerpt: n.excerpt,
              rev: n.rev,
              anchorState: n.anchorState,
              createdAt: n.createdAt,
              updatedAt: n.updatedAt,
              deletedAt: n.deletedAt,
              history: listNoteRevisions(db, id),
            },
            `note ${id}`,
          ),
        );
      }
      notesInfo = await noteFile.close();
    }

    // Snapshots (optional).
    let snapshotsInfo: FileInfo | null = null;
    if (includeSnapshots) {
      const snapshotFile = new JsonlWriter(w, SNAPSHOTS_PATH);
      for (const id of listBookSnapshotIds(db, bookId)) {
        const s = getSnapshot(db, id);
        if (!s) throw new ExportInternalError(`Snapshot ${id} disappeared from the snapshot.`);
        const notes = listSnapshotNotes(db, id);
        await snapshotFile.append(
          checked(
            snapshotRecordSchema,
            {
              id: s.id,
              nodeId: s.nodeId,
              content: parseJsonObject(s.content),
              wordCount: s.wordCount,
              reason: s.reason,
              createdAt: s.createdAt,
              ...(notes.length > 0 ? { notes } : {}),
            },
            `snapshot ${s.id}`,
          ),
        );
        stats.snapshots += 1;
      }
      snapshotsInfo = await snapshotFile.close();
    }

    // Images: copied in chunks, never read whole.
    const imageEntries: unknown[] = [];
    let missingImages = 0;
    const chunk = Buffer.allocUnsafeSlow(COPY_CHUNK_BYTES);
    for (const asset of listBookAssets(db, bookId)) {
      let handle: fs.promises.FileHandle;
      try {
        handle = await fs.promises.open(assetFilePath(ctx.paths.assetsDir, asset), 'r');
      } catch (err) {
        if ((err as { code?: string }).code !== 'ENOENT') throw unreadableImage(asset, err);
        missingImages += 1;
        warnings.push(
          `Image ${asset.id} (${asset.fileName}) is missing on disk and was not included.`,
        );
        continue;
      }
      let target;
      try {
        target = await w.open(imagePath(asset.id, asset.mime));
        for (;;) {
          let bytesRead: number;
          try {
            ({ bytesRead } = await handle.read(chunk, 0, COPY_CHUNK_BYTES, null));
          } catch (err) {
            throw unreadableImage(asset, err);
          }
          if (bytesRead === 0) break;
          w.stats.largestRead = Math.max(w.stats.largestRead, bytesRead);
          await target.write(chunk.subarray(0, bytesRead));
        }
      } finally {
        await handle.close();
      }
      const file = await target.close();
      if (target.sha256 !== asset.sha256) {
        warnings.push(
          `Image ${asset.id} (${asset.fileName}) does not match its checksum; included as found.`,
        );
      }
      imageEntries.push({
        id: asset.id,
        fileName: asset.fileName,
        mime: asset.mime,
        bytes: file.bytes,
        sha256: target.sha256,
        file,
      });
      stats.assets += 1;
    }
    // The in-process lock cannot see a purge by another process (the CLI next to the running app).
    // Purge commits the deletion before it removes the files, so a missing image of a book that is
    // gone from the live database means this backup would be the book without its pictures.
    if (missingImages > 0 && !getBookExportRow(ctx.db, bookId)) {
      throw new ApiError(
        404,
        'NOT_FOUND',
        'The book was permanently deleted while it was being backed up, so this backup was not kept.',
      );
    }

    // Last, so a book without notes has exactly the counts an earlier version wrote.
    if (notesInfo) stats.notes = noteIds.length;

    // Warnings, then the indexes, which need every size.
    let warningsInfo: FileInfo | null = null;
    if (warnings.length > 0) {
      const warningFile = new JsonlWriter(w, WARNINGS_PATH);
      for (const message of warnings) await warningFile.append(message);
      warningsInfo = await warningFile.close();
    }
    const writeIndex = async (collection: Collection, entries: unknown[]): Promise<FileInfo> => {
      const schema = COLLECTION_ENTRY_SCHEMAS[collection];
      for (const entry of entries) checked(schema, entry, `${collection} index entry`);
      const pages = buildIndexPages(collection, entries, limits);
      for (const page of pages) await w.writeSmall(page.path, page.text);
      return { bytes: pages[0]!.bytes, parts: 1 };
    };
    const files: Omit<Manifest['files'], 'inventoryPages'> = {
      book: bookInfo,
      manuscript: await writeIndex('manuscript', manuscriptEntries),
      trash: await writeIndex('trash', trashEntries),
      maps: await writeIndex('maps', mapEntries),
      images: await writeIndex('images', imageEntries),
      codexCategories,
      codexEntries,
      foreshadows,
      snapshots: snapshotsInfo,
      warnings: warningsInfo,
      ...(notesInfo ? { notes: notesInfo } : {}),
    };

    // The manifest names the number of checksum pages and the checksum pages list the manifest, so
    // find the number that is consistent with both (it settles after one or two rounds).
    const dbSchemaVersion = getSchemaVersion(db);
    // Every database read is done: let SQLite checkpoint again while the files are flushed and verified.
    snapshot.close();
    snapshot = null;

    let inventoryPages = 1;
    let manifestText = '';
    let pages: string[][] = [];
    for (let round = 0; ; round++) {
      if (round > 5) throw new ExportInternalError('The checksum list did not settle.');
      const manifest: Manifest = {
        format: COLD_BACKUP_FORMAT,
        formatVersion: COLD_BACKUP_V2_VERSION,
        exportedAt: now.toISOString(),
        app: {
          name: 'NovelStudio',
          version: readAppVersion(ctx.repoRoot ?? defaultRepoRoot()),
          dbSchemaVersion,
        },
        limits,
        snapshotsIncluded: includeSnapshots,
        stats,
        files: { ...files, inventoryPages },
      };
      manifestText = prettyJson(manifest);
      const listed = [...w.files.entries()].map(([p, f]) => [p, f.sha256] as const);
      listed.push([MANIFEST_PATH, crypto.createHash('sha256').update(manifestText).digest('hex')]);
      listed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      pages = paginateInventory(
        listed.map(([p, h]) => inventoryLine(h, p)),
        limits.maxFileBytes,
      );
      if (pages.length === inventoryPages) break;
      inventoryPages = pages.length;
    }
    await w.writeSmall(MANIFEST_PATH, manifestText);
    for (const [i, lines] of pages.entries()) {
      await w.writeSmall(inventoryPagePath(i + 1), `${lines.join('\n')}\n`);
    }

    // -- Flush, read back, publish ----------------------------------------------------------------
    await w.trip('fsync-folders', partial);
    for (const dir of [...w.directories(), partial]) fsyncDirectory(dir);

    await w.trip('verify', partial);
    const verified = await verifyColdBackupV2(partial);
    if (
      !verified.ok ||
      verified.checksum !== 'ok' ||
      !verified.stats ||
      JSON.stringify(verified.stats) !== JSON.stringify(stats)
    ) {
      throw new ApiError(
        500,
        'BACKUP_VERIFY_FAILED',
        `The backup was written but did not verify, so it was removed. ${verified.problems.join(' ')}`.trim(),
      );
    }

    await w.trip('publish-rename', partial);
    let attempt = 1;
    let finalFolder = path.join(bookFolder, exportFolderName(now, book.title, attempt));
    while (fs.existsSync(finalFolder)) {
      attempt += 1;
      finalFolder = path.join(bookFolder, exportFolderName(now, book.title, attempt));
    }
    fs.renameSync(partial, finalFolder);
    ownFolder = finalFolder;
    await w.trip('fsync-parent', bookFolder);
    fsyncDirectory(bookFolder);
    // A folder this export created is only durable once its own parent is flushed too.
    for (const d of createdDirs) fsyncDirectory(path.dirname(d));

    await w.trip('record-last', finalFolder);
    const resultWarnings = [...warnings];
    recordColdBackupLast(ctx, bookId, now, finalFolder, resultWarnings);
    ownFolder = null; // published; nothing to clean up any more

    let bytes = 0;
    let count = 0;
    for (const f of w.files.values()) {
      bytes += f.bytes;
      count += 1;
    }
    return {
      bookId,
      title: book.title,
      folder: finalFolder,
      bytes,
      files: count,
      exportedAt: now.toISOString(),
      stats,
      warnings: resultWarnings,
      largestBuffer: Math.max(w.stats.largestRead, w.stats.largestWrite),
    };
  } catch (err) {
    await writer?.abort();
    try {
      if (ownFolder) fs.rmSync(ownFolder, { recursive: true, force: true });
    } catch {
      // The drive may be gone; the original error below is what the user must see.
    }
    for (const d of createdDirs.reverse()) {
      try {
        fs.rmdirSync(d);
      } catch {
        // Not empty or already gone; leave it.
      }
    }
    throw mapExportError(err);
  } finally {
    snapshot?.close();
    release();
  }
}
