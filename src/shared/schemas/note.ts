import { z } from 'zod';
import { codePointLength, NOTE_BODY_MAX } from '../author-notes.ts';
import { contentSchema } from './content.ts';

/** A note's text: 1 to 10,000 code points and not only whitespace (NOTE-01). Never trimmed or cut. */
export const noteBodySchema = z
  .string()
  .refine((body) => body.trim() !== '', { message: 'A note cannot be empty.' })
  .refine((body) => codePointLength(body) <= NOTE_BODY_MAX, {
    message: 'A note is at most 10,000 characters.',
  });

const id = z.uuid();
const rev = z.number().int().nonnegative();

export const noteSchema = z.object({
  id,
  bookId: z.string(),
  nodeId: z.string(),
  body: z.string(),
  excerpt: z.string(),
  rev,
  anchorState: z.enum(['present', 'missing']),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type Note = z.infer<typeof noteSchema>;

export const noteRevisionSchema = z.object({
  id,
  body: z.string(),
  excerpt: z.string(),
  deleted: z.boolean(),
  createdAt: z.string(),
});
export type NoteRevision = z.infer<typeof noteRevisionSchema>;

export const noteListResponseSchema = z.object({ notes: z.array(noteSchema) });
export const noteResponseSchema = z.object({ note: noteSchema });
export const noteHistoryResponseSchema = z.object({ revisions: z.array(noteRevisionSchema) });

/** A note write that also saves the section: `content` is the text with the marks already applied. */
const withContent = { content: contentSchema, rev };

export const createNoteBodySchema = z.object({ noteId: id, body: noteBodySchema, ...withContent });
export type CreateNoteBody = z.infer<typeof createNoteBodySchema>;

export const updateNoteBodySchema = z.object({ body: noteBodySchema, noteRev: rev });
export type UpdateNoteBody = z.infer<typeof updateNoteBodySchema>;

export const anchorNoteBodySchema = z.object({ noteRev: rev, ...withContent });
export type AnchorNoteBody = z.infer<typeof anchorNoteBodySchema>;

export const restoreRevisionBodySchema = z.object({ noteRev: rev });

/** Moves notes whose passage was cut and pasted into another section (NOTE-05). */
export const transferNotesBodySchema = z.object({
  fromNodeId: id,
  notes: z
    .array(z.object({ id, noteRev: rev }))
    .min(1)
    .max(500),
});
export type TransferNotesBody = z.infer<typeof transferNotesBodySchema>;

export const noteWriteResponseSchema = z.object({
  note: noteSchema,
  rev,
  wordCount: z.number().int().nonnegative(),
});
export type NoteWriteResponse = z.infer<typeof noteWriteResponseSchema>;
