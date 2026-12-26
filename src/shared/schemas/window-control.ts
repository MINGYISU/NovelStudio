import { z } from 'zod';

/**
 * Showing something in an open window from the command line (CLI-05, CLI-06). None of it is stored,
 * and none of it edits the manuscript.
 */
export const VIEWS = ['manuscript', 'maps', 'foreshadow', 'codex'] as const;
export type View = (typeof VIEWS)[number];
export const PAGES = ['library', 'trash', 'settings', ...VIEWS] as const;

const id = z.uuid();
const offset = z.number().int().min(0);

/** What the command line asks for. */
export const windowActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('open'), bookId: id }),
  z.strictObject({ type: z.literal('navigate'), sectionId: id }),
  z.strictObject({
    type: z.literal('highlight'),
    sectionId: id,
    rev: offset,
    start: offset,
    end: offset,
  }),
  z.strictObject({ type: z.literal('view'), view: z.enum(VIEWS) }),
  z.strictObject({ type: z.literal('focus'), on: z.boolean() }),
]);
export type WindowAction = z.infer<typeof windowActionSchema>;

/** The same, checked against what is stored and filled in for the window. */
export const windowCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('open'), bookId: id }),
  z.strictObject({ type: z.literal('navigate'), bookId: id, sectionId: id }),
  z.strictObject({
    type: z.literal('highlight'),
    bookId: id,
    sectionId: id,
    rev: offset,
    start: offset,
    end: offset,
    /** The text at that range, which the window must find there too. */
    text: z.string(),
  }),
  z.strictObject({ type: z.literal('view'), view: z.enum(VIEWS) }),
  z.strictObject({ type: z.literal('focus'), on: z.boolean() }),
]);
export type WindowCommand = z.infer<typeof windowCommandSchema>;

/** What a window says about itself. Without command control it gives only its id. */
export const windowStateSchema = z.discriminatedUnion('control', [
  z.strictObject({ windowId: id, control: z.literal(false) }),
  z.strictObject({
    windowId: id,
    control: z.literal(true),
    page: z.enum(PAGES),
    bookId: z.string().nullable(),
    sectionId: z.string().nullable(),
    focusMode: z.boolean(),
    visible: z.boolean(),
    focused: z.boolean(),
  }),
]);
export type WindowState = z.infer<typeof windowStateSchema>;

/** One connection's answer to "which windows are there?". */
export const rollReplySchema = z.strictObject({
  requestId: z.string(),
  connectionId: z.string(),
  windows: z.array(windowStateSchema).max(200),
  /** Windows of this connection that did not answer in time. */
  silent: z.number().int().min(0),
});
export type RollReply = z.infer<typeof rollReplySchema>;

export const ACTION_RESULTS = [
  'done',
  'control_off',
  /** Unsaved or failed work, an open dialog or input composition. */
  'busy',
  /** The passage is no longer what was found. */
  'stale',
  /** The action does not apply to what the window shows. */
  'wrong_view',
  'not_shown',
] as const;
export type ActionOutcome = (typeof ACTION_RESULTS)[number];

export const actionResultSchema = z.strictObject({
  requestId: z.string(),
  windowId: z.string(),
  result: z.enum(ACTION_RESULTS),
  /** False when the window is in a background tab or minimized. */
  visible: z.boolean(),
});
export type ActionResult = z.infer<typeof actionResultSchema>;

export const actionRequestSchema = z.strictObject({
  /** A window id, or its first characters as the window shows them. */
  windowId: z
    .string()
    .regex(/^[0-9a-f-]{8,36}$/i)
    .optional(),
  action: windowActionSchema,
});
export type ActionRequest = z.infer<typeof actionRequestSchema>;
