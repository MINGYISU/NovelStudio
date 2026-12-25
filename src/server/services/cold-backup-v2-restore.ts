import type { z } from 'zod';
import {
  BOOK_PATH,
  CODEX_CATEGORIES_PATH,
  CODEX_ENTRIES_PATH,
  FORESHADOWS_PATH,
  imagePath,
  indexPagePath,
  mapFilePath,
  MAX_PARTS,
  NOTES_PATH,
  SNAPSHOTS_PATH,
  sectionFilePath,
  type Collection,
} from '../../shared/cold-backup-v2-paths.ts';
import type { ColdSection, ColdTrashedSection } from '../../shared/schemas/cold-backup.ts';
import {
  bookFileSchema,
  categoryRecordSchema,
  contentFromRecords,
  entryRecordSchema,
  foreshadowRecordSchema,
  imageIndexPageSchema,
  mapFileSchema,
  mapIndexPageSchema,
  noteRecordSchema,
  sectionFileSchema,
  sectionIndexPageSchema,
  snapshotRecordSchema,
  type FileInfo,
  type ImageIndexEntry,
} from '../../shared/schemas/cold-backup-v2.ts';
import type { DataPaths } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import { FolderReader, V2ReadError } from './cold-backup-v2-reader.ts';
import { verifyColdBackupV2 } from './cold-backup-v2-verify.ts';
import {
  restoreDocument,
  type RestoreAsset,
  type RestoreDoc,
  type RestoreOptions,
  type RestoreResult,
} from './cold-backup-restore.ts';

/** A problem found while reading: a changed file asks for consent, anything else is refused. */
function readError(err: V2ReadError): ApiError {
  if (err.kind === 'checksum') {
    return new ApiError(
      409,
      'CHECKSUM_MISMATCH',
      `The backup folder does not match its checksums (SHA256SUMS): ${err.message}`,
    );
  }
  if (err.code === 'BACKUP_CHANGED_WHILE_READING') {
    return new ApiError(409, err.code, err.message);
  }
  return new ApiError(400, err.code ?? 'INVALID_BACKUP', err.message);
}

/** Pages of an index, in order, validated against `schema`. */
async function pagesOf<T>(
  reader: FolderReader,
  collection: Collection,
  first: FileInfo,
  schema: z.ZodType<{ page: number; entries: T[]; next: FileInfo | null }>,
): Promise<T[]> {
  const entries: T[] = [];
  let info: FileInfo | null = first;
  for (let page = 1; info; page++) {
    if (page > MAX_PARTS) throw new V2ReadError('structure', `${collection} has too many pages.`);
    const parsed: { page: number; entries: T[]; next: FileInfo | null } = await reader.json(
      indexPagePath(collection, page),
      schema,
      info,
    );
    for (const entry of parsed.entries) entries.push(entry);
    info = parsed.next;
  }
  return entries;
}

async function recordsOf<S extends z.ZodType>(
  reader: FolderReader,
  logical: string,
  info: FileInfo,
  schema: S,
): Promise<z.output<S>[]> {
  const out: z.output<S>[] = [];
  await reader.forEachRecord(logical, info, schema, (record) => {
    out.push(record);
  });
  return out;
}

async function rawRecords(reader: FolderReader, logical: string, info: FileInfo) {
  const out: unknown[] = [];
  for await (const record of reader.records(logical, info)) out.push(record);
  return out;
}

/** Sections of one collection in reading order; `depth` in the index rebuilds the tree. */
async function readSections(
  reader: FolderReader,
  collection: 'manuscript' | 'trash',
  first: FileInfo,
): Promise<ColdTrashedSection[]> {
  const entries = await pagesOf(reader, collection, first, sectionIndexPageSchema);
  const roots: ColdTrashedSection[] = [];
  const stack: ColdSection[] = [];
  for (const entry of entries) {
    const file = await reader.json(
      sectionFilePath(collection, entry.dir, 'section.json'),
      sectionFileSchema,
    );
    let content: Record<string, unknown> | null = null;
    if (file.content !== null && file.contentForm !== null) {
      content = contentFromRecords(
        file.contentForm,
        await rawRecords(
          reader,
          sectionFilePath(collection, entry.dir, 'content.jsonl'),
          file.content,
        ),
      );
    }
    const text = await reader.text(sectionFilePath(collection, entry.dir, 'text.txt'), file.text);
    const section: ColdSection = {
      id: file.id,
      kind: file.kind,
      title: file.title,
      displayTitle: file.displayTitle,
      numbered: file.numbered,
      status: file.status,
      synopsis: file.synopsis,
      wordCount: file.wordCount,
      plainText: text.endsWith('\n') ? text.slice(0, -1) : text,
      content,
      headerAssetId: file.headerAssetId,
      rev: file.rev,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
      children: [],
    };
    if (entry.depth === 0) {
      if (collection === 'trash') {
        if (file.deletedAt === undefined || file.originalParentId === undefined) {
          throw new V2ReadError('structure', `trash/${entry.dir}/section.json has no deletedAt.`);
        }
        roots.push({
          ...section,
          deletedAt: file.deletedAt,
          originalParentId: file.originalParentId,
        });
        stack.length = 0;
        stack[0] = roots[roots.length - 1]!;
      } else {
        roots.push(section as ColdTrashedSection);
        stack.length = 0;
        stack[0] = section;
      }
    } else {
      const parent = stack[entry.depth - 1];
      if (!parent) throw new V2ReadError('structure', `${collection}/index.json skips a level.`);
      parent.children.push(section);
      stack.length = entry.depth;
      stack[entry.depth] = section;
    }
  }
  return roots;
}

/** An image is read when it is staged, one at a time; its parts are checked against the index again. */
function imageAsset(reader: FolderReader, entry: ImageIndexEntry): RestoreAsset {
  return {
    id: entry.id,
    fileName: entry.fileName,
    sha256: entry.sha256,
    load: () => {
      try {
        const data = reader.readWhole(imagePath(entry.id, entry.mime), entry.file);
        if (data.length !== entry.bytes) throw new Error('its size changed');
        return data;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (err instanceof V2ReadError) throw readError(err);
        throw new ApiError(
          500,
          'RESTORE_STAGING_FAILED',
          `Image "${entry.fileName}" could not be read from the backup folder: ${(err as Error).message}`,
        );
      }
    },
  };
}

/** The same entities as the v1 file, read from the folder; images stay on disk until staged. */
async function readRestoreDoc(reader: FolderReader): Promise<RestoreDoc> {
  const { files } = reader.manifest;
  const book = await reader.json(BOOK_PATH, bookFileSchema, files.book);
  const manuscript = await readSections(reader, 'manuscript', files.manuscript);
  const trash = await readSections(reader, 'trash', files.trash);

  const maps = [];
  for (const [position, entry] of (
    await pagesOf(reader, 'maps', files.maps, mapIndexPageSchema)
  ).entries()) {
    const map = await reader.json(mapFilePath(entry.dir, 'map.json'), mapFileSchema);
    maps.push({
      id: map.id,
      title: map.title,
      template: map.template,
      position,
      createdAt: map.createdAt,
      updatedAt: map.updatedAt,
      data: {
        ...map.view,
        nodes: await rawRecords(reader, mapFilePath(entry.dir, 'nodes.jsonl'), map.nodes),
        edges: await rawRecords(reader, mapFilePath(entry.dir, 'edges.jsonl'), map.edges),
      },
      ...(map.raw
        ? { rawData: await reader.text(mapFilePath(entry.dir, 'raw.txt'), map.raw) }
        : {}),
    });
  }

  const images = await pagesOf(reader, 'images', files.images, imageIndexPageSchema);
  return {
    book,
    manuscript,
    trash,
    codex: {
      categories: await recordsOf(
        reader,
        CODEX_CATEGORIES_PATH,
        files.codexCategories,
        categoryRecordSchema,
      ),
      entries: await recordsOf(reader, CODEX_ENTRIES_PATH, files.codexEntries, entryRecordSchema),
    },
    maps,
    foreshadows: await recordsOf(
      reader,
      FORESHADOWS_PATH,
      files.foreshadows,
      foreshadowRecordSchema,
    ),
    assets: images.map((entry) => imageAsset(reader, entry)),
    notes: files.notes ? await recordsOf(reader, NOTES_PATH, files.notes, noteRecordSchema) : [],
    snapshots: files.snapshots
      ? await recordsOf(reader, SNAPSHOTS_PATH, files.snapshots, snapshotRecordSchema)
      : null,
  };
}

/**
 * Restores a v2 backup folder as a NEW book (COLD-07, COLD-15). The folder is verified first by the
 * same verifier as `verify:cold`: a structure problem (a missing part, an unlisted file, a bad
 * record, a newer format) always refuses; a changed file in an otherwise complete backup is
 * `CHECKSUM_MISMATCH` unless `ignoreChecksum` is set. The entities then go through the same restore
 * as a v1 file, so id remapping, repairs and warnings are identical.
 */
export async function restoreColdBackupFolder(
  db: Db,
  paths: DataPaths,
  folder: string,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const warnings: string[] = [];
  let checksumOverridden = false;
  const verified = await verifyColdBackupV2(folder);
  const blocking = verified.issues.find((issue) => issue.kind === 'structure');
  if (blocking) {
    throw readError(new V2ReadError('structure', blocking.message, blocking.code));
  }
  if (verified.issues.length > 0) {
    if (!options.ignoreChecksum) {
      throw new ApiError(
        409,
        'CHECKSUM_MISMATCH',
        `The backup folder does not match its checksums (SHA256SUMS). It may be damaged or edited. ${verified.problems[0] ?? ''}`.trim(),
      );
    }
    checksumOverridden = true;
  }

  if (!verified.fileHashes) {
    throw new ApiError(400, 'INVALID_BACKUP', 'The backup folder could not be read completely.');
  }

  // The folder is read a second time below. Every file is hashed again as it is read and must be
  // byte for byte what the verifier read, so nothing that changed after the verification (even with
  // a matching new SHA256SUMS line, and even with the override) is ever restored.
  let doc: RestoreDoc;
  try {
    const reader = await FolderReader.open(folder);
    reader.expectHashes(verified.fileHashes);
    doc = await readRestoreDoc(reader);
  } catch (err) {
    if (err instanceof V2ReadError) throw readError(err);
    throw err;
  }
  return { ...restoreDocument(db, paths, doc, options, warnings), checksumOverridden };
}
