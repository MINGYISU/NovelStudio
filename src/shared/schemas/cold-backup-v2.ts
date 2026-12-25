import { z } from 'zod';
import { NODE_KINDS, NODE_STATUSES } from '../types.ts';
import {
  COLLECTIONS,
  COLD_BACKUP_V2_VERSION,
  ENTRY_DIR_PATTERN,
  IMAGE_EXTENSIONS,
  MAX_PARTS,
  type Collection,
  entryDirName,
  limitsProblem,
} from '../cold-backup-v2-paths.ts';
import {
  COLD_BACKUP_FORMAT,
  codexSchema,
  coldBookSchema,
  coldForeshadowSchema,
  coldNoteSchema,
  coldSnapshotSchema,
  statsSchema,
} from './cold-backup.ts';

/**
 * Schemas of the v2 folder format (COLD_BACKUP_FORMAT §9). Pretty JSON files (manifest, book,
 * index pages, section.json, map.json) are bounded by the app's own limits; everything that can
 * grow is a JSONL file whose records are validated one by one.
 */

const id = z.uuid();
const timestamp = z.string().min(1);

/** Where a logical file's bytes are: how many bytes in total, in how many physical files. */
export const fileInfoSchema = z.object({
  bytes: z.number().int().nonnegative(),
  parts: z.number().int().min(1).max(MAX_PARTS),
});
export type FileInfo = z.infer<typeof fileInfoSchema>;

export const limitsSchema = z
  .object({
    maxFileBytes: z.number().int(),
    maxRecordBytes: z.number().int(),
    maxIndexEntries: z.number().int(),
  })
  .superRefine((limits, ctx) => {
    const problem = limitsProblem(limits);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

/** `manifest.json`: small and fixed in size; it only points at the first page of each collection. */
export const manifestSchema = z.object({
  format: z.literal(COLD_BACKUP_FORMAT),
  formatVersion: z.literal(COLD_BACKUP_V2_VERSION),
  exportedAt: timestamp,
  app: z.object({
    name: z.string(),
    version: z.string(),
    dbSchemaVersion: z.number().int().nonnegative(),
  }),
  limits: limitsSchema,
  snapshotsIncluded: z.boolean(),
  stats: statsSchema,
  files: z.object({
    book: fileInfoSchema,
    manuscript: fileInfoSchema,
    trash: fileInfoSchema,
    maps: fileInfoSchema,
    images: fileInfoSchema,
    codexCategories: fileInfoSchema,
    codexEntries: fileInfoSchema,
    foreshadows: fileInfoSchema,
    /** `null` unless snapshots were included. */
    snapshots: fileInfoSchema.nullable(),
    /** `null` when the export noticed no problems; otherwise `warnings.jsonl`, one string per line. */
    warnings: fileInfoSchema.nullable(),
    /**
     * `notes.jsonl` (M13). The key is left out when the book has no passage notes, so such a backup
     * is exactly what an earlier version wrote and can read.
     */
    notes: fileInfoSchema.optional(),
    /** Number of `SHA256SUMS` pages: a deleted page is detected by this count. */
    inventoryPages: z.number().int().min(1).max(MAX_PARTS),
  }),
});
export type Manifest = z.infer<typeof manifestSchema>;

// -- index pages ------------------------------------------------------------------------------

const dir = z.string().regex(ENTRY_DIR_PATTERN);

export const sectionIndexEntrySchema = z.object({
  id,
  /** 0 for a top-level section; a child is exactly one deeper than the entry before it or less. */
  depth: z.number().int().nonnegative(),
  kind: z.enum(NODE_KINDS),
  displayTitle: z.string(),
  dir,
});
export type SectionIndexEntry = z.infer<typeof sectionIndexEntrySchema>;

export const mapIndexEntrySchema = z.object({
  id,
  title: z.string(),
  template: z.string(),
  dir,
});
export type MapIndexEntry = z.infer<typeof mapIndexEntrySchema>;

export const imageIndexEntrySchema = z.object({
  id,
  fileName: z.string(),
  mime: z.enum(Object.keys(IMAGE_EXTENSIONS) as [keyof typeof IMAGE_EXTENSIONS]),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Where the image's bytes are (`images/<id>.<ext>` and its parts). */
  file: fileInfoSchema,
});
export type ImageIndexEntry = z.infer<typeof imageIndexEntrySchema>;

export function indexPageSchema<T extends z.ZodType>(entry: T) {
  return z.object({
    page: z.number().int().min(1).max(MAX_PARTS),
    entries: z.array(entry),
    /** The next page (`index-NNNN.json`), or `null` on the last one. */
    next: fileInfoSchema.nullable(),
  });
}

export const sectionIndexPageSchema = indexPageSchema(sectionIndexEntrySchema);
export const mapIndexPageSchema = indexPageSchema(mapIndexEntrySchema);
export const imageIndexPageSchema = indexPageSchema(imageIndexEntrySchema);

export const COLLECTION_ENTRY_SCHEMAS = {
  manuscript: sectionIndexEntrySchema,
  trash: sectionIndexEntrySchema,
  maps: mapIndexEntrySchema,
  images: imageIndexEntrySchema,
} as const satisfies Record<Collection, z.ZodType>;
export { COLLECTIONS };

// -- per-entry files --------------------------------------------------------------------------

/** `book.json` has the same fields as the `book` object of v1. */
export const bookFileSchema = coldBookSchema;

export const sectionFileSchema = z
  .object({
    id,
    kind: z.enum(NODE_KINDS),
    title: z.string(),
    displayTitle: z.string(),
    numbered: z.boolean(),
    status: z.enum(NODE_STATUSES),
    synopsis: z.string(),
    wordCount: z.number().int().nonnegative(),
    headerAssetId: id.nullable(),
    rev: z.number().int().nonnegative(),
    createdAt: timestamp,
    updatedAt: timestamp,
    /** `text.txt`: the readable text, exactly as v1's `plainText`. */
    text: fileInfoSchema,
    /** `content.jsonl`. `null` when the stored formatted text could not be read (no file then). */
    content: fileInfoSchema.nullable(),
    /**
     * How `content.jsonl` holds the formatted text: `blocks` (one top-level block per record, for a
     * stored document that is exactly `{ type: 'doc', content: [...] }`) or `whole` (one record that
     * is the stored object unchanged, for anything else). `null` exactly when `content` is `null`.
     */
    contentForm: z.enum(['blocks', 'whole']).nullable(),
    /** Only on the top section of a trashed subtree. */
    deletedAt: timestamp.optional(),
    originalParentId: id.nullable().optional(),
  })
  .refine((s) => (s.content === null) === (s.contentForm === null), {
    message: 'contentForm must be null exactly when content is null.',
  });
export type SectionFile = z.infer<typeof sectionFileSchema>;

export const mapFileSchema = z.object({
  id,
  title: z.string(),
  template: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  /** Every key of v1's `data` except `nodes` and `edges` (the viewport and layout direction). */
  view: z.record(z.string(), z.unknown()),
  nodes: fileInfoSchema,
  edges: fileInfoSchema,
  /** `raw.txt`: the stored text of a map this version could not fully read (MAP-08), else `null`. */
  raw: fileInfoSchema.nullable(),
});
export type MapFile = z.infer<typeof mapFileSchema>;

export type ContentForm = 'blocks' | 'whole';

/**
 * The form a section's stored formatted text is written in. Only a document of exactly the editor's
 * shape is cut into blocks; any other stored object (extra keys, a non-list `content`, another root)
 * is kept whole, because v1 exported it unchanged and restore decides what to do with it.
 */
export function contentFormOf(stored: Record<string, unknown>): ContentForm {
  const keys = Object.keys(stored);
  return keys.length === 2 && stored['type'] === 'doc' && Array.isArray(stored['content'])
    ? 'blocks'
    : 'whole';
}

/** The records `content.jsonl` holds for a stored object (see `contentFormOf`). */
export function contentRecords(stored: Record<string, unknown>): unknown[] {
  return contentFormOf(stored) === 'blocks' ? (stored['content'] as unknown[]) : [stored];
}

/** Rebuilds the stored object from the records of `content.jsonl`, or `null` if they do not fit the form. */
export function contentFromRecords(
  form: ContentForm,
  records: readonly unknown[],
): Record<string, unknown> | null {
  if (form === 'blocks') return { type: 'doc', content: [...records] };
  const [only] = records;
  return records.length === 1 && typeof only === 'object' && only !== null && !Array.isArray(only)
    ? (only as Record<string, unknown>)
    : null;
}

// -- JSONL records ----------------------------------------------------------------------------

/** A record of `content.jsonl` (a block, or the whole stored object); checked against the editor schema on restore. */
export const blockRecordSchema = z.record(z.string(), z.unknown());
export const categoryRecordSchema = codexSchema.shape.categories.element;
export const entryRecordSchema = codexSchema.shape.entries.element;
export const foreshadowRecordSchema = coldForeshadowSchema;
export const snapshotRecordSchema = coldSnapshotSchema;
export const warningRecordSchema = z.string();
export const noteRecordSchema = coldNoteSchema;
/** A map node or edge exactly as stored in the map's data; checked by the map repair rules on restore. */
export const mapPartRecordSchema = z.record(z.string(), z.unknown());

// -- structure checks -------------------------------------------------------------------------

/**
 * The entries of one section collection, in file order across all pages, must form a tree in
 * reading order: the first entry is top level and no entry is more than one level below the one
 * before it.
 */
export function sectionDepthsProblem(entries: readonly { depth: number }[]): string | null {
  let previous = -1;
  for (const [i, entry] of entries.entries()) {
    if (entry.depth > previous + 1) return `Entry ${i + 1} is nested too deep.`;
    previous = entry.depth;
  }
  return null;
}

/** Every `dir` must be the one the format derives from the entry's position and id. */
export function entryDirsProblem(entries: readonly { id: string; dir: string }[]): string | null {
  for (const [i, entry] of entries.entries()) {
    if (entry.dir !== entryDirName(i + 1, entries.length, entry.id)) {
      return `Entry ${i + 1} has an unexpected folder name.`;
    }
  }
  return null;
}
