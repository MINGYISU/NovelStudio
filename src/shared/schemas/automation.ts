import { z } from 'zod';
import { windowCommandSchema } from './window-control.ts';

/**
 * Messages from the server to open windows: around a write made from outside them (CLI-07), and to
 * show something in one of them (CLI-05). They travel over the server-event stream and are never
 * stored.
 */

/** What a write is about to change. A window with unsaved work on any of it refuses. */
export const affectedSchema = z.object({
  bookId: z.string(),
  /** Sections whose text changes, or leaves the manuscript. */
  text: z.array(z.string()),
  /** Sections whose title or synopsis changes, or leaves the manuscript. */
  titles: z.array(z.string()),
  /** Codex entries whose values change. */
  entries: z.array(z.string()),
  /** True when the order or nesting of sections changes. */
  tree: z.boolean(),
});
export type Affected = z.infer<typeof affectedSchema>;

export const changeSchema = z.object({
  /** null when a book was added and nothing inside an existing one changed. */
  bookId: z.string().nullable(),
  sections: z.array(z.string()),
  entries: z.array(z.string()),
});
export type Change = z.infer<typeof changeSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), connectionId: z.string() }),
  z.object({ type: z.literal('guard'), requestId: z.string(), affected: affectedSchema }),
  z.object({ type: z.literal('release'), requestId: z.string() }),
  z.object({ type: z.literal('changed'), change: changeSchema }),
  /** Which windows are there, and which may be controlled? */
  z.object({ type: z.literal('roll'), requestId: z.string() }),
  z.object({
    type: z.literal('act'),
    requestId: z.string(),
    windowId: z.string(),
    /** Milliseconds since the epoch; a window that gets this later ignores it. */
    expiresAt: z.number(),
    command: windowCommandSchema,
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export const guardReplySchema = z.strictObject({
  requestId: z.string(),
  connectionId: z.string(),
  /** `busy` has unsaved work there; `unresponsive` means a window did not answer. */
  answer: z.enum(['ok', 'busy', 'unresponsive']),
});
export type GuardReply = z.infer<typeof guardReplySchema>;
