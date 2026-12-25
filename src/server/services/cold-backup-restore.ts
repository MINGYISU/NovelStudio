import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { repairFields } from '../../shared/codex.ts';
import { CODEX_SUMMARY_MAX, CODEX_TITLE_MAX } from '../../shared/schemas/codex.ts';
import { collectImageAssetIds, remapImageAssetIds } from '../../shared/content-images.ts';
import { extractNoteIds, remapNoteIds } from '../../shared/author-notes.ts';
import { remapAnchorIds } from '../../shared/foreshadow-anchors.ts';
import { remapMapLinks, remapRawMapLinks } from '../../shared/map-links.ts';
import { docToPlainText } from '../../shared/prosemirror-text.ts';
import { DEFAULT_LOCALE, type Locale } from '../../shared/schemas/locale.ts';
import { restoredSuffix } from '../../shared/seed-text.ts';
import {
  MAP_TEMPLATES,
  MAP_TITLE_MAX,
  readMapData,
  repairMapData,
} from '../../shared/schemas/map.ts';
import {
  DEFAULT_THREAD_COLOR,
  FORESHADOW_STATUSES,
  OCCURRENCE_TEXT_MAX,
  THREAD_TEXT_MAX,
  THREAD_TITLE_MAX,
} from '../../shared/schemas/foreshadow.ts';
import { normalizeContent } from '../../shared/content-normalize.ts';
import { contentSchema, docFromPlainText, type ContentDoc } from '../../shared/schemas/content.ts';
import {
  COLD_BACKUP_FORMAT,
  COLD_BACKUP_VERSION,
  coldBackupSchema,
  type ColdBackupDoc,
  type ColdNote,
  type ColdSection,
} from '../../shared/schemas/cold-backup.ts';
import type { Book } from '../../shared/schemas/book.ts';
import { assertTreeInvariants, TreeInvariantError } from '../../shared/tree.ts';
import { countWords } from '../../shared/wordcount.ts';
import type { DataPaths } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { ApiError } from '../errors.ts';
import { insertAsset, type AssetRow } from '../repos/assets.ts';
import { getBook } from '../repos/books.ts';
import {
  anyIdExists,
  insertBookRow,
  insertFullNodeRow,
  titleExists,
  type FullNodeRow,
} from '../repos/cold-backup.ts';
import { insertCategory, insertEntry } from '../repos/codex.ts';
import { insertMap } from '../repos/maps.ts';
import { insertNote, insertNoteRevision, insertSnapshotNote } from '../repos/notes.ts';
import {
  insertOccurrence,
  insertThread,
  type NewOccurrenceRow,
  type NewThreadRow,
} from '../repos/foreshadows.ts';
import { listNodes } from '../repos/nodes.ts';
import { insertSnapshot } from '../repos/snapshots.ts';
import { writeFileAtomic } from '../config.ts';
import { assetFilePath, cleanFileName, sniffImage } from './assets.ts';

const TITLE_MAX = 200;

export interface RestoreOptions {
  /** Hash from the `.sha256` sidecar, when the caller has it. */
  expectedSha256?: string | null;
  ignoreChecksum?: boolean;
  now?: Date;
  /** Language of the title suffix of a restored book (I18N-06); default `en`. */
  locale?: Locale;
}

export interface RestoreResult {
  book: Book;
  warnings: string[];
  remapped: boolean;
  /**
   * The backup did not match its checksums and was restored because the user said so. A flag, not
   * a warning sentence, so each interface can say it in its own language.
   */
  checksumOverridden: boolean;
}

/** What the command line prints for `checksumOverridden`. */
export const CHECKSUM_OVERRIDDEN_MESSAGE =
  'The backup does not match its checksums; it was restored anyway, as asked.';

const invalid = (message: string) => new ApiError(400, 'INVALID_BACKUP', message);

/** One image of a backup; its bytes are read only when it is staged, so one image is in memory at a time. */
export interface RestoreAsset {
  id: string;
  fileName: string;
  sha256: string;
  load(): Buffer;
}

/** What both readers (the v1 file and the v2 folder) hand to the one restore path. */
export type RestoreDoc = Pick<
  ColdBackupDoc,
  'book' | 'manuscript' | 'trash' | 'codex' | 'maps' | 'foreshadows' | 'snapshots'
> & {
  assets: RestoreAsset[];
  /** Only a v2 folder carries passage notes; a v1 file restores with none. */
  notes?: ColdNote[];
};

/** Parses and validates the file; the version check runs first so a newer file gets a clear message. */
export function parseColdBackup(bytes: Buffer): ColdBackupDoc {
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch (err) {
    throw invalid(
      err instanceof RangeError
        ? 'The file is too large to read in one piece (too many or too large images). It cannot be restored with this app.'
        : 'The file is not valid JSON.',
    );
  }
  const header = json as { format?: unknown; formatVersion?: unknown } | null;
  if (typeof header !== 'object' || header === null || header.format !== COLD_BACKUP_FORMAT) {
    throw invalid('This is not a NovelStudio cold backup.');
  }
  if (typeof header.formatVersion !== 'number' || !Number.isInteger(header.formatVersion)) {
    throw invalid('The file has no valid formatVersion.');
  }
  if (header.formatVersion > COLD_BACKUP_VERSION) {
    throw new ApiError(
      400,
      'UNSUPPORTED_FORMAT_VERSION',
      `This backup uses format version ${header.formatVersion}; this app understands up to ${COLD_BACKUP_VERSION}. Update NovelStudio to restore it.`,
    );
  }
  // Older versions would be upgraded here (COLD_BACKUP_FORMAT §8); version 1 is the only one so far.
  const parsed = coldBackupSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`Invalid backup at ${issue?.path.join('.') ?? '?'}: ${issue?.message ?? ''}`);
  }
  return parsed.data;
}

function restoredTitle(db: Db, title: string, now: Date, locale: Locale): string {
  if (!titleExists(db, title)) return title;
  const suffix = restoredSuffix(now.toISOString().slice(0, 10), locale);
  return title.slice(0, TITLE_MAX - suffix.length) + suffix;
}

function collectIds(doc: RestoreDoc): {
  nodeIds: string[];
  assetIds: string[];
  snapshotIds: string[];
  categoryIds: string[];
  entryIds: string[];
  mapIds: string[];
  threadIds: string[];
  occurrenceIds: string[];
  noteIds: string[];
  revisionIds: string[];
} {
  const nodeIds: string[] = [];
  const visit = (s: ColdSection): void => {
    nodeIds.push(s.id);
    s.children.forEach(visit);
  };
  doc.manuscript.forEach(visit);
  doc.trash.forEach(visit);
  return {
    nodeIds,
    assetIds: doc.assets.map((a) => a.id),
    snapshotIds: (doc.snapshots ?? []).map((s) => s.id),
    categoryIds: doc.codex.categories.map((c) => c.id),
    entryIds: doc.codex.entries.map((e) => e.id),
    mapIds: doc.maps.map((m) => m.id),
    threadIds: doc.foreshadows.map((f) => f.id),
    occurrenceIds: doc.foreshadows.flatMap((f) => f.occurrences.map((o) => o.id)),
    noteIds: (doc.notes ?? []).map((n) => n.id),
    revisionIds: (doc.notes ?? []).flatMap((n) => n.history.map((r) => r.id)),
  };
}

function assertNoDuplicates(label: string, ids: readonly string[]): void {
  if (new Set(ids).size !== ids.length)
    throw invalid(`The backup contains duplicate ${label} ids.`);
}

/**
 * `settings.display.backgroundImageAssetId` points at one of the book's images, so it follows the
 * id remap; an image that is not in the file removes the reference (with a warning).
 */
function remapBackgroundImage(
  settings: Record<string, unknown>,
  ids: ReadonlyMap<string, string>,
  assetIdSet: ReadonlySet<string>,
  warnings: string[],
): Record<string, unknown> {
  const display = settings.display;
  if (typeof display !== 'object' || display === null || Array.isArray(display)) return settings;
  const background = (display as Record<string, unknown>).backgroundImageAssetId;
  if (typeof background !== 'string') return settings;
  const mappedId = ids.get(background);
  if (mappedId && assetIdSet.has(mappedId)) {
    return { ...settings, display: { ...display, backgroundImageAssetId: mappedId } };
  }
  warnings.push('The background image was not available and was removed.');
  return { ...settings, display: { ...display, backgroundImageAssetId: null } };
}

/**
 * Restores a v1 cold backup file as a NEW book (COLD-07); see `restoreDocument` for what that means.
 * The checksum of the file is checked here; the format checks come from `parseColdBackup`.
 */
export function restoreColdBackup(
  db: Db,
  paths: DataPaths,
  bytes: Buffer,
  options: RestoreOptions = {},
): RestoreResult {
  const warnings: string[] = [];
  let checksumOverridden = false;

  if (options.expectedSha256) {
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actual !== options.expectedSha256.toLowerCase()) {
      if (!options.ignoreChecksum) {
        throw new ApiError(
          409,
          'CHECKSUM_MISMATCH',
          'The file does not match its .sha256 checksum. It may be damaged or edited.',
        );
      }
      checksumOverridden = true;
    }
  }

  const doc = parseColdBackup(bytes);
  const result = restoreDocument(
    db,
    paths,
    {
      ...doc,
      assets: doc.assets.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        sha256: a.sha256,
        load: () => Buffer.from(a.dataBase64, 'base64'),
      })),
    },
    options,
    warnings,
  );
  return { ...result, checksumOverridden };
}

/**
 * Restores a backup as a NEW book (COLD-07), whichever format it came from. If any id already exists
 * in this database, every id is regenerated and every reference remapped. Positions come from array
 * order; plain text and word counts are recomputed. Images are staged one at a time; everything else
 * is inserted in one transaction. On any error the rows roll back and only the files staged here go.
 */
export function restoreDocument(
  db: Db,
  paths: DataPaths,
  doc: RestoreDoc,
  options: RestoreOptions,
  warnings: string[],
): RestoreResult {
  const now = options.now ?? new Date();
  const {
    nodeIds,
    assetIds,
    snapshotIds,
    categoryIds,
    entryIds,
    mapIds,
    threadIds,
    occurrenceIds,
    noteIds,
    revisionIds,
  } = collectIds(doc);
  assertNoDuplicates('section', nodeIds);
  assertNoDuplicates('image', assetIds);
  assertNoDuplicates('snapshot', snapshotIds);
  assertNoDuplicates('codex category', categoryIds);
  assertNoDuplicates('codex entry', entryIds);
  assertNoDuplicates('map', mapIds);
  assertNoDuplicates('foreshadow thread', threadIds);
  assertNoDuplicates('foreshadow occurrence', occurrenceIds);
  assertNoDuplicates('note', noteIds);
  assertNoDuplicates('note version', revisionIds);

  const remapped =
    anyIdExists(db, 'books', [doc.book.id]) ||
    anyIdExists(db, 'nodes', nodeIds) ||
    anyIdExists(db, 'assets', assetIds) ||
    anyIdExists(db, 'snapshots', snapshotIds) ||
    anyIdExists(db, 'codex_categories', categoryIds) ||
    anyIdExists(db, 'codex_entries', entryIds) ||
    anyIdExists(db, 'maps', mapIds) ||
    anyIdExists(db, 'foreshadows', threadIds) ||
    anyIdExists(db, 'foreshadow_occurrences', occurrenceIds) ||
    anyIdExists(db, 'author_notes', noteIds) ||
    anyIdExists(db, 'author_note_revisions', revisionIds);
  const ids = new Map<string, string>();
  for (const id of [
    doc.book.id,
    ...nodeIds,
    ...assetIds,
    ...snapshotIds,
    ...categoryIds,
    ...entryIds,
    ...mapIds,
    ...threadIds,
    ...occurrenceIds,
    ...noteIds,
    ...revisionIds,
  ]) {
    ids.set(id, remapped ? crypto.randomUUID() : id);
  }
  const mapped = (id: string): string => ids.get(id) as string;
  const bookId = mapped(doc.book.id);

  const writtenFiles: string[] = [];
  try {
    // Spaced 1 ms apart so the restored images keep the order of the file (assets sort by created_at).
    const assets: AssetRow[] = [];
    doc.assets.forEach((asset, index) => {
      const data = asset.load();
      const mime = sniffImage(data);
      if (!mime) {
        warnings.push(`Image "${asset.fileName}" is not a supported image type and was skipped.`);
        return;
      }
      const sha256 = crypto.createHash('sha256').update(data).digest('hex');
      if (sha256 !== asset.sha256) {
        warnings.push(`Image "${asset.fileName}" does not match its checksum; restored anyway.`);
      }
      const row: AssetRow = {
        id: mapped(asset.id),
        bookId,
        fileName: cleanFileName(asset.fileName),
        mime,
        bytes: data.length,
        sha256,
        createdAt: new Date(now.getTime() + index).toISOString(),
      };
      const file = assetFilePath(paths.assetsDir, row);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      // Listed before writing: the atomic write can fail after the file is already in place (the
      // directory flush comes after the rename), and a failed restore must leave no file behind.
      // A file that was already there is not this restore's to remove.
      if (!fs.existsSync(file)) writtenFiles.push(file);
      writeFileAtomic(file, data);
      assets.push(row);
    });
    const assetIdSet = new Set(assets.map((a) => a.id));

    const nodes: FullNodeRow[] = [];
    /** Restored section id → the note ids its restored text anchors. */
    const anchoredNotes = new Map<string, Set<string>>();
    const rebuild = (
      section: ColdSection,
    ): { content: string; plainText: string; wordCount: number } => {
      let content: ContentDoc;
      const parsed = contentSchema.safeParse(normalizeContent(section.content));
      if (parsed.success) {
        content = parsed.data;
      } else {
        content = docFromPlainText(section.plainText);
        warnings.push(
          `Section "${section.title || section.displayTitle}": its formatting could not be read, so it was rebuilt from plain text.`,
        );
      }
      content = remapAnchorIds(content, (id) => ids.get(id));
      content = remapNoteIds(content, (id) => ids.get(id));
      // An image whose file is not in the backup is kept: it shows as missing (IMG-07).
      let missingImages = 0;
      for (const assetId of collectImageAssetIds(content)) {
        if (!assetIdSet.has(ids.get(assetId) ?? assetId)) missingImages += 1;
      }
      if (missingImages > 0) {
        warnings.push(
          `Section "${section.title || section.displayTitle}": ${missingImages} image(s) are not in this backup and show as missing.`,
        );
      }
      content = remapImageAssetIds(content, (id) => ids.get(id));
      const plainText = docToPlainText(content);
      return { content: JSON.stringify(content), plainText, wordCount: countWords(plainText) };
    };
    const addSection = (
      section: ColdSection,
      parentId: string | null,
      position: number,
      deletedAt: string | null,
    ): void => {
      const text = rebuild(section);
      anchoredNotes.set(mapped(section.id), extractNoteIds(JSON.parse(text.content) as ContentDoc));
      let headerAssetId: string | null = null;
      if (section.headerAssetId !== null) {
        const mappedHeader = ids.get(section.headerAssetId);
        if (mappedHeader && assetIdSet.has(mappedHeader)) headerAssetId = mappedHeader;
        else {
          warnings.push(
            `Section "${section.title || section.displayTitle}": its header image is not in this backup and was removed.`,
          );
        }
      }
      nodes.push({
        id: mapped(section.id),
        bookId,
        parentId,
        kind: section.kind,
        title: section.title,
        position,
        numbered: section.numbered,
        status: section.status,
        synopsis: section.synopsis,
        content: text.content,
        plainText: text.plainText,
        wordCount: text.wordCount,
        rev: section.rev,
        createdAt: section.createdAt,
        updatedAt: section.updatedAt,
        deletedAt,
        headerAssetId,
      });
      section.children.forEach((child, i) => addSection(child, mapped(section.id), i, null));
    };
    doc.manuscript.forEach((s, i) => addSection(s, null, i, null));

    const subtreeIds = (section: ColdSection): Set<string> => {
      const set = new Set<string>();
      const visit = (s: ColdSection): void => {
        set.add(s.id);
        s.children.forEach(visit);
      };
      visit(section);
      return set;
    };
    doc.trash.forEach((entry, i) => {
      let parent: string | null = null;
      if (entry.originalParentId !== null) {
        if (ids.has(entry.originalParentId) && !subtreeIds(entry).has(entry.originalParentId)) {
          parent = mapped(entry.originalParentId);
        } else {
          warnings.push(
            `Trashed section "${entry.title}" lost its original parent and is restored to the book root.`,
          );
        }
      }
      addSection(entry, parent, i, entry.deletedAt);
    });
    const nodeIdSet = new Set(nodes.map((n) => n.id));

    let coverAssetId: string | null = null;
    if (doc.book.coverAssetId !== null) {
      const mappedCover = ids.get(doc.book.coverAssetId);
      if (mappedCover && assetIdSet.has(mappedCover)) coverAssetId = mappedCover;
      else warnings.push('The cover image was not available and was removed.');
    }
    const settings = remapBackgroundImage(doc.book.settings, ids, assetIdSet, warnings);

    const snapshots = (doc.snapshots ?? []).flatMap((s) => {
      const parsed = contentSchema.safeParse(normalizeContent(s.content));
      if (!parsed.success || !nodeIdSet.has(mapped(s.nodeId))) {
        warnings.push('A snapshot could not be restored and was skipped.');
        return [];
      }
      return [
        {
          notes: s.notes ?? [],
          id: mapped(s.id),
          nodeId: mapped(s.nodeId),
          content: JSON.stringify(
            remapNoteIds(
              remapImageAssetIds(
                remapAnchorIds(parsed.data, (id) => ids.get(id)),
                (id) => ids.get(id),
              ),
              (id) => ids.get(id),
            ),
          ),
          wordCount: countWords(docToPlainText(parsed.data)),
          reason: s.reason,
          createdAt: s.createdAt,
        },
      ];
    });

    const categories = doc.codex.categories.map((c, position) => {
      const template = repairFields(c.fieldTemplate);
      for (const problem of template.problems)
        warnings.push(`Codex category "${c.name}": ${problem}`);
      return {
        id: mapped(c.id),
        bookId,
        name: c.name.trim().slice(0, 100) || 'Untitled category',
        position,
        fieldTemplate: template.items,
      };
    });
    const categoryIdSet = new Set(categories.map((c) => c.id));
    const entryCounts = new Map<string, number>();
    const entries = doc.codex.entries.flatMap((e) => {
      const categoryId = mapped(e.categoryId);
      if (!categoryIdSet.has(categoryId)) {
        warnings.push(`Codex entry "${e.title}" has no category in the file and was skipped.`);
        return [];
      }
      const fields = repairFields(e.fields);
      for (const problem of fields.problems) warnings.push(`Codex entry "${e.title}": ${problem}`);
      let imageAssetId: string | null = null;
      if (e.imageAssetId !== null) {
        const mappedImage = ids.get(e.imageAssetId);
        if (mappedImage && assetIdSet.has(mappedImage)) imageAssetId = mappedImage;
        else
          warnings.push(`The image of codex entry "${e.title}" was not available and was removed.`);
      }
      const position = entryCounts.get(categoryId) ?? 0;
      entryCounts.set(categoryId, position + 1);
      return [
        {
          id: mapped(e.id),
          bookId,
          categoryId,
          title: e.title.trim().slice(0, CODEX_TITLE_MAX) || 'Untitled',
          summary: e.summary.slice(0, CODEX_SUMMARY_MAX),
          fields: fields.items,
          imageAssetId,
          position,
          createdAt: e.createdAt,
          updatedAt: e.updatedAt,
        },
      ];
    });

    const sectionIdSet = new Set(nodes.map((n) => n.id));
    const entryIdSet = new Set(entries.map((e) => e.id));
    const maps = doc.maps.map((m, position) => {
      // MAP-08: a map the exporting app could not fully read comes with its stored text. Restoring
      // that text keeps every part; the map then opens read-only, as it did before the backup.
      const raw = m.rawData ?? null;
      const repaired = raw !== null ? readMapData(raw) : repairMapData(m.data);
      for (const problem of repaired.problems) warnings.push(`Map "${m.title}": ${problem}`);
      if (raw !== null && repaired.problems.length > 0) {
        warnings.push(
          `Map "${m.title}": restored exactly as it was stored, including the parts this version cannot read; it stays read-only.`,
        );
      }
      let template = m.template;
      if (!(MAP_TEMPLATES as readonly string[]).includes(template)) {
        warnings.push(`Map "${m.title}": unknown template "${template}" was changed to blank.`);
        template = 'blank';
      }
      // Links are kept even when their target is not in the file; the map then shows "(missing)".
      let dangling = 0;
      for (const node of repaired.data.nodes) {
        for (const link of node.data.links) {
          if (!(link.type === 'node' ? sectionIdSet : entryIdSet).has(ids.get(link.id) ?? link.id))
            dangling += 1;
        }
      }
      if (dangling > 0) {
        warnings.push(
          `Map "${m.title}": ${dangling} link(s) point to a section or codex entry that is not in this backup; they are kept and show "(missing)".`,
        );
      }
      return {
        id: mapped(m.id),
        bookId,
        title: m.title.trim().slice(0, MAP_TITLE_MAX) || 'Untitled map',
        template,
        data:
          raw !== null
            ? remapRawMapLinks(raw, (id) => ids.get(id))
            : JSON.stringify(remapMapLinks(repaired.data, (id) => ids.get(id))),
        position,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      };
    });

    const threads: NewThreadRow[] = [];
    const occurrences: NewOccurrenceRow[] = [];
    for (const f of doc.foreshadows) {
      const label = f.title.trim() || 'Untitled thread';
      let status = f.status;
      if (!(FORESHADOW_STATUSES as readonly string[]).includes(status)) {
        warnings.push(`Foreshadow "${label}": unknown status "${status}" was changed to planned.`);
        status = 'planned';
      }
      let color = f.color;
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
        warnings.push(`Foreshadow "${label}": invalid color was reset to the default.`);
        color = DEFAULT_THREAD_COLOR;
      }
      const threadId = mapped(f.id);
      threads.push({
        id: threadId,
        bookId,
        title: label.slice(0, THREAD_TITLE_MAX),
        description: f.description.slice(0, THREAD_TEXT_MAX),
        status,
        color,
        notes: f.notes.slice(0, THREAD_TEXT_MAX),
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      });
      let unlinked = 0;
      for (const o of f.occurrences) {
        const target = o.nodeId === null ? null : (ids.get(o.nodeId) ?? null);
        const nodeId = target !== null && sectionIdSet.has(target) ? target : null;
        if (nodeId === null && o.nodeId !== null) unlinked += 1;
        occurrences.push({
          id: mapped(o.id),
          foreshadowId: threadId,
          nodeId,
          role: o.role,
          excerpt: o.excerpt.slice(0, OCCURRENCE_TEXT_MAX),
          note: o.note.slice(0, OCCURRENCE_TEXT_MAX),
          anchored: o.anchored,
          anchorState: o.anchorState,
          createdAt: o.createdAt,
        });
      }
      if (unlinked > 0) {
        warnings.push(
          `Foreshadow "${label}": ${unlinked} occurrence(s) pointed to a section that is not in this backup; they are kept without a section.`,
        );
      }
    }

    // Notes keep their bodies whatever happens to their passage: presence is read from the restored
    // text, and a note whose section is not in the backup is attached to the first one.
    const notes = (doc.notes ?? []).map((n) => {
      let nodeId = ids.get(n.nodeId);
      if (nodeId === undefined || !nodeIdSet.has(nodeId)) {
        const first = nodes[0];
        if (!first) throw invalid('The backup has passage notes but no section to hold them.');
        warnings.push(
          'A passage note belonged to a section that is not in this backup; it was attached to the first section.',
        );
        nodeId = first.id;
      }
      const id = mapped(n.id);
      return {
        row: {
          id,
          bookId,
          nodeId,
          body: n.body,
          excerpt: n.excerpt,
          rev: n.rev,
          anchorState:
            n.deletedAt === null && anchoredNotes.get(nodeId)?.has(id)
              ? ('present' as const)
              : ('missing' as const),
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
          deletedAt: n.deletedAt,
        },
        // Stored newest first; inserted oldest first so equal timestamps keep their order.
        history: n.history.map((r) => ({ ...r, id: mapped(r.id) })).reverse(),
      };
    });
    const noteIdSet = new Set(notes.map((n) => n.row.id));

    db.transaction(() => {
      db.pragma('defer_foreign_keys = ON');
      insertBookRow(db, {
        id: bookId,
        title: restoredTitle(db, doc.book.title, now, options.locale ?? DEFAULT_LOCALE),
        author: doc.book.author,
        description: doc.book.description,
        coverAssetId,
        settings: JSON.stringify(settings),
        createdAt: doc.book.createdAt,
        updatedAt: doc.book.updatedAt,
      });
      for (const node of nodes) insertFullNodeRow(db, node);
      for (const row of assets) insertAsset(db, row);
      for (const category of categories) insertCategory(db, category);
      for (const entry of entries) insertEntry(db, entry);
      for (const note of notes) {
        insertNote(db, note.row);
        for (const revision of note.history) insertNoteRevision(db, note.row.id, revision);
      }
      for (const snapshot of snapshots) {
        insertSnapshot(db, snapshot);
        for (const record of snapshot.notes) {
          const noteId = ids.get(record.noteId);
          if (noteId === undefined || !noteIdSet.has(noteId)) {
            warnings.push('A note kept with a snapshot is not in this backup and was skipped.');
            continue;
          }
          insertSnapshotNote(db, snapshot.id, { ...record, noteId });
        }
      }
      for (const map of maps) insertMap(db, map);
      for (const thread of threads) insertThread(db, thread);
      for (const occurrence of occurrences) insertOccurrence(db, occurrence);
      try {
        assertTreeInvariants(listNodes(db, bookId));
      } catch (err) {
        if (err instanceof TreeInvariantError)
          throw invalid(`The section tree is invalid: ${err.problems[0] ?? ''}`);
        throw err;
      }
    })();
  } catch (err) {
    for (const f of writtenFiles) fs.rmSync(f, { force: true });
    try {
      fs.rmdirSync(path.join(paths.assetsDir, bookId));
    } catch {
      // Missing or not empty (belongs to someone else); leave it.
    }
    throw err;
  }

  const book = getBook(db, bookId);
  if (!book) throw new ApiError(500, 'RESTORE_FAILED', 'The restored book could not be read back.');
  return { book, warnings, remapped, checksumOverridden: false };
}
