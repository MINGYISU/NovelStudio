import { z } from 'zod';
import { CODEX_SUMMARY_MAX, CODEX_TITLE_MAX, CODEX_VALUE_MAX } from './codex.ts';
import { localeSchema } from './locale.ts';
import { nodeKindSchema, NODE_TITLE_MAX } from './node.ts';
import { SEARCH_QUERY_MAX, REPLACEMENT_MAX } from './search.ts';

/**
 * Request bodies of `/api/cli/*` (CLI-03, CLI-04). Every write states `apply`: false previews it.
 * Preconditions are optional in a preview, which reports the current values, and required to apply.
 */

const apply = z.boolean();
const nodeTitle = z.string().trim().max(NODE_TITLE_MAX);

export const cliCreateBookSchema = z.strictObject({
  apply,
  title: z.string().trim().min(1).max(200),
  author: z.string().trim().max(200).optional(),
  locale: localeSchema.optional(),
});
export type CliCreateBook = z.infer<typeof cliCreateBookSchema>;

export const cliCreateSectionSchema = z.strictObject({
  apply,
  kind: nodeKindSchema,
  parentId: z.uuid().nullable(),
  index: z.number().int().nonnegative().optional(),
  title: nodeTitle.optional(),
  numbered: z.boolean().optional(),
});
export type CliCreateSection = z.infer<typeof cliCreateSectionSchema>;

export const cliRenameSchema = z.strictObject({
  apply,
  title: nodeTitle,
  expectTitle: z.string().optional(),
});
export type CliRename = z.infer<typeof cliRenameSchema>;

export const cliMoveSchema = z.strictObject({
  apply,
  parentId: z.uuid().nullable(),
  index: z.number().int().nonnegative(),
  expectTree: z.string().optional(),
});
export type CliMove = z.infer<typeof cliMoveSchema>;

export const cliTrashSchema = z.strictObject({
  apply,
  expectTree: z.string().optional(),
  confirm: z.string().optional(),
});
export type CliTrash = z.infer<typeof cliTrashSchema>;

export const cliEditSchema = z.strictObject({
  apply,
  /** The range only means something in one revision, so it is needed for a preview too. */
  rev: z.number().int().nonnegative(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  expect: z.string().min(1).max(100_000),
  replacement: z.string().max(REPLACEMENT_MAX),
});
export type CliEdit = z.infer<typeof cliEditSchema>;

/** Field values by key; fields are not added, renamed or removed from the command line. */
const fieldValues = z.record(z.string(), z.string().max(CODEX_VALUE_MAX));
const entryTitle = z.string().trim().min(1).max(CODEX_TITLE_MAX);
const entrySummary = z.string().trim().max(CODEX_SUMMARY_MAX);

export const cliCreateEntrySchema = z.strictObject({
  apply,
  categoryId: z.uuid(),
  title: entryTitle,
  summary: entrySummary.optional(),
  fields: fieldValues.optional(),
});
export type CliCreateEntry = z.infer<typeof cliCreateEntrySchema>;

export const cliEditEntrySchema = z
  .strictObject({
    apply,
    title: entryTitle.optional(),
    summary: entrySummary.optional(),
    fields: fieldValues.optional(),
    expectUpdatedAt: z.string().optional(),
  })
  .refine((b) => b.title !== undefined || b.summary !== undefined || b.fields !== undefined, {
    message: 'Nothing to update.',
  });
export type CliEditEntry = z.infer<typeof cliEditEntrySchema>;

export const cliBackupSchema = z.strictObject({ apply });

export const cliSearchSchema = z.strictObject({
  query: z.string().min(1).max(SEARCH_QUERY_MAX),
  caseSensitive: z.boolean().default(false),
});

/** Values read from standard input, so that text never has to be a command-line argument. */
export const cliPassageInputSchema = z.strictObject({
  expect: z.string().min(1),
  replacement: z.string(),
});

export const cliEntryInputSchema = z.strictObject({
  summary: z.string().optional(),
  fields: z.record(z.string(), z.string()).optional(),
});

/** Responses of `/api/cli/*`, as the command line reads them. */
const field = z.object({ key: z.string(), label: z.string(), type: z.string(), value: z.string() });
const count = z.number().int();

export const cliBooksResponseSchema = z.object({
  books: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      author: z.string(),
      wordCount: count,
      updatedAt: z.string(),
    }),
  ),
});

export const cliTreeResponseSchema = z.object({
  bookId: z.string(),
  title: z.string(),
  treeToken: z.string(),
  sections: z.array(
    z.object({
      id: z.string(),
      parentId: z.string().nullable(),
      kind: z.string(),
      depth: count,
      index: count,
      title: z.string(),
      displayTitle: z.string(),
      numbered: z.boolean(),
      status: z.string(),
      synopsis: z.string(),
      wordCount: count,
    }),
  ),
});

export const cliSectionResponseSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  kind: z.string(),
  title: z.string(),
  displayTitle: z.string(),
  rev: count,
  status: z.string(),
  synopsis: z.string(),
  wordCount: count,
  text: z.string(),
});

export const cliSearchResponseSchema = z.object({
  bookId: z.string(),
  query: z.string(),
  matches: z.array(
    z.object({
      sectionId: z.string(),
      displayTitle: z.string(),
      rev: count,
      start: count,
      end: count,
      match: z.string(),
      before: z.string(),
      after: z.string(),
      editable: z.boolean(),
    }),
  ),
  truncated: z.boolean(),
  skipped: count,
});

export const cliCodexResponseSchema = z.object({
  bookId: z.string(),
  categories: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      fields: z.array(z.object({ key: z.string(), label: z.string(), type: z.string() })),
    }),
  ),
  entries: z.array(
    z.object({
      id: z.string(),
      categoryId: z.string(),
      title: z.string(),
      summary: z.string(),
      fields: z.array(field),
      updatedAt: z.string(),
    }),
  ),
});

export const cliMapsResponseSchema = z.object({
  bookId: z.string(),
  maps: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      template: z.string(),
      damaged: z.boolean(),
      nodes: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          description: z.string(),
          storyTime: z.string(),
          links: z.array(z.unknown()),
        }),
      ),
      edges: z.array(z.unknown()),
    }),
  ),
});

export const cliForeshadowsResponseSchema = z.object({
  bookId: z.string(),
  threads: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
      status: z.string(),
      notes: z.string(),
      occurrences: z.array(
        z.object({
          id: z.string(),
          sectionId: z.string().nullable(),
          displayTitle: z.string().nullable(),
          role: z.string(),
          excerpt: z.string(),
          note: z.string(),
          anchorState: z.string().nullable(),
        }),
      ),
      warnings: z.array(z.string()),
    }),
  ),
});

/** A write answers with what it did, or in a preview would do. */
export const cliWriteResponseSchema = z.looseObject({ applied: z.boolean() });

export const cliWindowsResponseSchema = z.object({
  windows: z.array(
    z.object({
      windowId: z.string(),
      page: z.string(),
      bookId: z.string().nullable(),
      bookTitle: z.string().nullable(),
      sectionId: z.string().nullable(),
      sectionTitle: z.string().nullable(),
      focusMode: z.boolean(),
      visible: z.boolean(),
      focused: z.boolean(),
    }),
  ),
  /** Open windows that have command control off, and windows that did not answer. */
  notEnabled: count,
  silent: count,
});

export const cliActionResponseSchema = z.object({
  windowId: z.string(),
  action: z.string(),
  /** False when the window is in a background tab or minimized. */
  visible: z.boolean(),
});
