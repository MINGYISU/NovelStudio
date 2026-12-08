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

export const sectionFileSchema = z.object({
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
  /** `content.jsonl`: one top-level block per record. `null` when the stored text could not be read. */
  content: fileInfoSchema.nullable(),
  /** Only on the top section of a trashed subtree. */
  deletedAt: timestamp.optional(),
  originalParentId: id.nullable().optional(),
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

// -- JSONL records ----------------------------------------------------------------------------

/** One top-level ProseMirror block of `content.jsonl`; checked against the editor schema on restore. */
export const blockRecordSchema = z.record(z.string(), z.unknown());
export const categoryRecordSchema = codexSchema.shape.categories.element;
export const entryRecordSchema = codexSchema.shape.entries.element;
export const foreshadowRecordSchema = coldForeshadowSchema;
export const snapshotRecordSchema = coldSnapshotSchema;
export const warningRecordSchema = z.string();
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
