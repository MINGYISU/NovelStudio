import {
  entryDirName,
  imagePath,
  indexPagePath,
  INVENTORY_PATH,
  mapFilePath,
  MAX_PARTS,
  NOTES_PATH,
  README_PATH,
  sectionFilePath,
  CODEX_CATEGORIES_PATH,
  CODEX_ENTRIES_PATH,
  FORESHADOWS_PATH,
  SNAPSHOTS_PATH,
  WARNINGS_PATH,
  BOOK_PATH,
  type Collection,
} from '../../shared/cold-backup-v2-paths.ts';
import type { ColdBackupStats } from '../../shared/schemas/cold-backup.ts';
import {
  blockRecordSchema,
  bookFileSchema,
  categoryRecordSchema,
  entryDirsProblem,
  entryRecordSchema,
  foreshadowRecordSchema,
  imageIndexPageSchema,
  mapFileSchema,
  mapIndexPageSchema,
  mapPartRecordSchema,
  noteRecordSchema,
  sectionDepthsProblem,
  sectionFileSchema,
  sectionIndexPageSchema,
  snapshotRecordSchema,
  warningRecordSchema,
  type FileInfo,
} from '../../shared/schemas/cold-backup-v2.ts';
import {
  FolderReader,
  V2ReadError,
  type IssueKind,
  type V2ReadErrorCode,
} from './cold-backup-v2-reader.ts';

export interface V2Issue {
  kind: IssueKind;
  message: string;
  code?: V2ReadErrorCode;
}

export interface VerifyV2Result {
  folder: string;
  ok: boolean;
  /** `ok`: every listed hash matched. `mismatch`: a file differs or the list is unreadable. `missing`: no `SHA256SUMS`. */
  checksum: 'ok' | 'mismatch' | 'missing';
  /** Every problem found; `structure` ones can never be overridden, `checksum` ones are a changed file in a complete backup. */
  issues: V2Issue[];
  problems: string[];
  /** What was actually counted, or `null` if the structure could not be read completely. */
  stats: ColdBackupStats | null;
  /**
   * SHA-256 of every physical file the hash pass read (checksum pages excepted), or `null` if that
   * pass did not finish. Restore reads exactly these bytes again (`FolderReader.expectHashes`).
   */
  fileHashes: ReadonlyMap<string, string> | null;
}

const MAX_ISSUES = 25;

const emptyStats = (): ColdBackupStats => ({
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
});

/**
 * The one verifier behind the export read-back, `verify:cold` and restore (COLD-13, COLD-15). It
 * proves that the folder holds exactly the files its structure implies, that every part has the
 * right size and hash, that `SHA256SUMS` lists every file, that every record matches its schema,
 * and that the manifest's counts equal what was read. It never follows a symbolic link and never
 * holds a whole file in memory.
 */
export async function verifyColdBackupV2(folder: string): Promise<VerifyV2Result> {
  const issues: V2Issue[] = [];
  let fileHashes: ReadonlyMap<string, string> | null = null;
  // The list is capped, but never at the cost of hiding the kind of problem: the first structure
  // problem is always kept, so a folder full of changed files cannot pass as "checksum only".
  const add = (kind: IssueKind, message: string, code?: V2Issue['code']) => {
    const firstStructure = kind === 'structure' && !issues.some((i) => i.kind === 'structure');
    if (issues.length < MAX_ISSUES || firstStructure)
      issues.push(code ? { kind, message, code } : { kind, message });
  };
  const finish = (
    checksum: VerifyV2Result['checksum'],
    stats: ColdBackupStats | null,
  ): VerifyV2Result => ({
    folder,
    ok: issues.length === 0,
    checksum,
    issues,
    problems: issues.map((i) => i.message),
    stats: issues.some((i) => i.kind === 'structure') ? null : stats,
    fileHashes,
  });
  const stage = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      if (err instanceof V2ReadError) add(err.kind, err.message, err.code);
      else add('structure', `A file could not be read: ${(err as Error).message}`);
    }
  };

  let reader: FolderReader;
  try {
    reader = await FolderReader.open(folder);
  } catch (err) {
    add(
      err instanceof V2ReadError ? err.kind : 'structure',
      (err as Error).message,
      err instanceof V2ReadError ? err.code : undefined,
    );
    return finish('missing', null);
  }
  const { manifest } = reader;
  const stats = emptyStats();
  let checksum: VerifyV2Result['checksum'] = reader.scan.files.has(INVENTORY_PATH)
    ? 'ok'
    : 'missing';
  let imageHashes = new Map<string, string>();

  // 1. Every file listed with the right hash, nothing unlisted, nothing missing.
  await stage(async () => {
    if (!reader.scan.files.has(README_PATH))
      throw new V2ReadError('structure', 'README.txt is missing.');
    reader.used.add(README_PATH);
    let listed: Map<string, string>;
    try {
      listed = await reader.readInventory();
    } catch (err) {
      if (checksum === 'ok') checksum = 'mismatch';
      throw err;
    }
    const actual = await reader.hashAll();
    imageHashes = actual.logical;
    fileHashes = actual.files;
    // The structure pass below must read the very bytes that were just hashed.
    reader.expectHashes(actual.files);
    for (const [rel, hash] of actual.files) {
      const expected = listed.get(rel);
      if (expected === undefined) add('structure', `${rel} is not listed in ${INVENTORY_PATH}.`);
      else if (expected !== hash) {
        checksum = 'mismatch';
        add('checksum', `${rel} does not match its checksum.`);
      }
    }
    for (const rel of listed.keys()) {
      if (!actual.files.has(rel)) {
        checksum = 'mismatch';
        add('structure', `${rel} is listed in ${INVENTORY_PATH} but missing.`);
      }
    }
  });

  const readPages = async (collection: Collection, first: FileInfo) => {
    const schema = {
      manuscript: sectionIndexPageSchema,
      trash: sectionIndexPageSchema,
      maps: mapIndexPageSchema,
      images: imageIndexPageSchema,
    }[collection];
    const entries: unknown[] = [];
    let info: FileInfo | null = first;
    for (let page = 1; info; page++) {
      if (page > MAX_PARTS)
        throw new V2ReadError('structure', `${collection} has too many index pages.`);
      const parsed: { page: number; entries: unknown[]; next: FileInfo | null } = await reader.json(
        indexPagePath(collection, page),
        schema,
        info,
      );
      if (parsed.page !== page) {
        throw new V2ReadError(
          'structure',
          `${indexPagePath(collection, page)} says it is page ${parsed.page}.`,
        );
      }
      if (parsed.entries.length > manifest.limits.maxIndexEntries) {
        throw new V2ReadError(
          'structure',
          `${indexPagePath(collection, page)} lists too many entries.`,
        );
      }
      for (const entry of parsed.entries) entries.push(entry);
      info = parsed.next;
    }
    return entries;
  };

  /**
   * Ids are unique as the database compares them (exactly). Image ids are also compared lowercased:
   * an image's file name is its id, and two names differing only in case are one file on a
   * case-insensitive disk. Section and map folders carry their position, so they never collide.
   */
  const uniqueIds = (
    what: string,
    entries: readonly { id: string }[],
    seen: Set<string> = new Set<string>(),
    foldCase = false,
  ) => {
    for (const entry of entries) {
      const key = foldCase ? entry.id.toLowerCase() : entry.id;
      if (seen.has(key)) throw new V2ReadError('structure', `${what}: an id appears twice.`);
      seen.add(key);
    }
  };
  // A section may be in the manuscript or in the trash, never in both.
  const sectionIds = new Set<string>();

  await stage(async () => {
    await reader.json(BOOK_PATH, bookFileSchema, manifest.files.book);
  });

  // 2. Sections: manuscript and trash.
  for (const collection of ['manuscript', 'trash'] as const) {
    await stage(async () => {
      const entries = (await readPages(collection, manifest.files[collection])) as ReturnType<
        typeof sectionIndexPageSchema.parse
      >['entries'];
      const dirs = entryDirsProblem(entries) ?? sectionDepthsProblem(entries);
      if (dirs) throw new V2ReadError('structure', `${collection}: ${dirs}`);
      uniqueIds(collection, entries, sectionIds);
      for (const entry of entries) {
        const section = await reader.json(
          sectionFilePath(collection, entry.dir, 'section.json'),
          sectionFileSchema,
        );
        const where = `${collection}/${entry.dir}`;
        if (
          section.id !== entry.id ||
          section.displayTitle !== entry.displayTitle ||
          section.kind !== entry.kind
        ) {
          throw new V2ReadError('structure', `${where}: section.json does not match the index.`);
        }
        const isTrashRoot = collection === 'trash' && entry.depth === 0;
        const stamped = section.deletedAt !== undefined || section.originalParentId !== undefined;
        if (
          isTrashRoot
            ? section.deletedAt === undefined || section.originalParentId === undefined
            : stamped
        ) {
          throw new V2ReadError(
            'structure',
            `${where}: deletion details are on the wrong section.`,
          );
        }
        await reader.checkText(
          sectionFilePath(collection, entry.dir, 'text.txt'),
          section.text,
          true,
        );
        if (section.content !== null) {
          let count = 0;
          await reader.forEachRecord(
            sectionFilePath(collection, entry.dir, 'content.jsonl'),
            section.content,
            blockRecordSchema,
            () => {
              count += 1;
            },
          );
          if (section.contentForm === 'whole' && count !== 1) {
            throw new V2ReadError(
              'structure',
              `${where}: a whole document must be exactly one record.`,
            );
          }
        }
        if (collection === 'manuscript') {
          stats.sections += 1;
          stats.words += section.wordCount;
        } else stats.trashedSections += 1;
      }
    });
  }

  // 3. Maps.
  await stage(async () => {
    const entries = (await readPages('maps', manifest.files.maps)) as ReturnType<
      typeof mapIndexPageSchema.parse
    >['entries'];
    const dirs = entryDirsProblem(entries);
    if (dirs) throw new V2ReadError('structure', `maps: ${dirs}`);
    uniqueIds('maps', entries);
    for (const [i, entry] of entries.entries()) {
      if (entry.dir !== entryDirName(i + 1, entries.length, entry.id)) {
        throw new V2ReadError('structure', 'maps: a folder name is wrong.');
      }
      const map = await reader.json(mapFilePath(entry.dir, 'map.json'), mapFileSchema);
      if (map.id !== entry.id || map.title !== entry.title || map.template !== entry.template) {
        throw new V2ReadError('structure', `maps/${entry.dir}: map.json does not match the index.`);
      }
      await reader.forEachRecord(
        mapFilePath(entry.dir, 'nodes.jsonl'),
        map.nodes,
        mapPartRecordSchema,
        () => {},
      );
      await reader.forEachRecord(
        mapFilePath(entry.dir, 'edges.jsonl'),
        map.edges,
        mapPartRecordSchema,
        () => {},
      );
      if (map.raw) await reader.checkText(mapFilePath(entry.dir, 'raw.txt'), map.raw, false);
      stats.maps += 1;
    }
  });

  // 4. Images.
  await stage(async () => {
    const entries = (await readPages('images', manifest.files.images)) as ReturnType<
      typeof imageIndexPageSchema.parse
    >['entries'];
    uniqueIds('images', entries, new Set<string>(), true);
    for (const entry of entries) {
      if (entry.file.bytes !== entry.bytes) {
        throw new V2ReadError('structure', `images: ${entry.id} has two different sizes.`);
      }
      const logical = imagePath(entry.id, entry.mime);
      reader.describe(logical, entry.file);
      const actual = imageHashes.get(logical);
      if (actual !== undefined && actual !== entry.sha256) {
        checksum = 'mismatch';
        add('checksum', `${logical} does not match the checksum in the image index.`);
      }
      stats.assets += 1;
    }
  });

  // 5. Codex, foreshadows, snapshots and warnings.
  await stage(async () => {
    stats.codexCategories = await reader.forEachRecord(
      CODEX_CATEGORIES_PATH,
      manifest.files.codexCategories,
      categoryRecordSchema,
      () => {},
    );
    stats.codexEntries = await reader.forEachRecord(
      CODEX_ENTRIES_PATH,
      manifest.files.codexEntries,
      entryRecordSchema,
      () => {},
    );
    stats.foreshadows = await reader.forEachRecord(
      FORESHADOWS_PATH,
      manifest.files.foreshadows,
      foreshadowRecordSchema,
      (thread) => {
        stats.occurrences += thread.occurrences.length;
      },
    );
    if (manifest.snapshotsIncluded !== (manifest.files.snapshots !== null)) {
      throw new V2ReadError('structure', 'snapshotsIncluded does not match the files listed.');
    }
    if (manifest.files.snapshots) {
      stats.snapshots = await reader.forEachRecord(
        SNAPSHOTS_PATH,
        manifest.files.snapshots,
        snapshotRecordSchema,
        () => {},
      );
    }
    if (manifest.files.warnings) {
      await reader.forEachRecord(
        WARNINGS_PATH,
        manifest.files.warnings,
        warningRecordSchema,
        () => {},
      );
    }
  });

  // Passage notes, only present in a book that has them.
  await stage(async () => {
    if (!manifest.files.notes) return;
    const ids: { id: string }[] = [];
    const revisionIds: { id: string }[] = [];
    stats.notes = await reader.forEachRecord(
      NOTES_PATH,
      manifest.files.notes,
      noteRecordSchema,
      (note) => {
        ids.push({ id: note.id });
        for (const revision of note.history) revisionIds.push({ id: revision.id });
      },
    );
    uniqueIds('notes', ids);
    uniqueIds('note versions', revisionIds);
  });

  // 6. The manifest's counts, and nothing in the folder that the structure does not account for.
  await stage(async () => {
    if (!issues.some((i) => i.kind === 'structure')) {
      const keys = new Set([...Object.keys(stats), ...Object.keys(manifest.stats)]);
      for (const key of keys as Set<keyof ColdBackupStats>) {
        if ((stats[key] ?? 0) !== (manifest.stats[key] ?? 0)) {
          add(
            'structure',
            `stats.${key} says ${manifest.stats[key] ?? 0} but the folder contains ${stats[key] ?? 0}.`,
          );
        }
      }
    }
    for (const rel of reader.unaccounted()) add('structure', `${rel} is not part of this backup.`);
    for (const rel of reader.scan.unexpected)
      add('structure', `${rel} is not a file the format defines.`);
  });

  return finish(checksum, stats);
}
