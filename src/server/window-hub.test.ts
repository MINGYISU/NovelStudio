import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Affected, GuardReply, ServerMessage } from '../shared/schemas/automation.ts';
import {
  ACTION_EXPIRY_MS,
  ACTION_TIMEOUT_MS,
  GUARD_TIMEOUT_MS,
  HANDOVER_MS,
  STARTUP_MS,
  WindowHub,
} from './services/window-hub.ts';

const affected: Affected = {
  bookId: 'book',
  text: ['section'],
  titles: [],
  entries: [],
  tree: false,
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A connected browser that records what it is told and answers when the test says so. */
function open(hub: WindowHub) {
  const messages: ServerMessage[] = [];
  const connection = hub.connect({ send: (m) => messages.push(m) });
  const answer = (value: GuardReply['answer']) => {
    const guard = messages.findLast((m) => m.type === 'guard')!;
    hub.reply({
      requestId: (guard as { requestId: string }).requestId,
      connectionId: connection.id,
      answer: value,
    });
  };
  return { ...connection, messages, answer, types: () => messages.map((m) => m.type) };
}

/** The outcome of a guard without leaving a rejection unhandled while the clock is moved. */
const settle = (guard: Promise<() => void>) =>
  guard.then(
    (release) => ({ release, code: undefined }),
    (error: { code: string }) => ({ release: undefined, code: error.code }),
  );

describe('asking open windows before a write from outside (CLI-07)', () => {
  it('goes ahead at once with no window open', async () => {
    await expect(new WindowHub().guard(affected)).resolves.toBeTypeOf('function');
  });

  it('waits for every connection, then releases them', async () => {
    const hub = new WindowHub();
    const first = open(hub);
    const second = open(hub);
    const outcome = settle(hub.guard(affected));
    first.answer('ok');
    second.answer('ok');
    const { release } = await outcome;
    expect(first.types()).toEqual(['hello', 'guard']);
    release!();
    expect(second.types()).toEqual(['hello', 'guard', 'release']);
  });

  it.each([
    ['busy', 'EDITOR_BUSY'],
    ['unresponsive', 'EDITOR_UNCONFIRMED'],
  ] as const)('refuses when one answers %s, and releases all', async (answer, code) => {
    const hub = new WindowHub();
    const first = open(hub);
    const second = open(hub);
    const outcome = settle(hub.guard(affected));
    first.answer('ok');
    second.answer(answer);
    expect((await outcome).code).toBe(code);
    expect(first.types()).toEqual(['hello', 'guard', 'release']);
  });

  it('refuses when a window never answers', async () => {
    const hub = new WindowHub();
    open(hub);
    const outcome = settle(hub.guard(affected));
    await vi.advanceTimersByTimeAsync(GUARD_TIMEOUT_MS);
    expect((await outcome).code).toBe('EDITOR_UNCONFIRMED');
  });

  it('refuses when a connection closes while it is being asked', async () => {
    const hub = new WindowHub();
    const window = open(hub);
    const outcome = settle(hub.guard(affected));
    window.disconnect();
    expect((await outcome).code).toBe('EDITOR_UNCONFIRMED');
  });

  it('asks a window that connects in the middle', async () => {
    const hub = new WindowHub();
    const first = open(hub);
    const outcome = settle(hub.guard(affected));
    const late = open(hub);
    first.answer('ok');
    late.answer('busy');
    expect((await outcome).code).toBe('EDITOR_BUSY');
  });

  it('ignores answers from connections it did not ask', async () => {
    const hub = new WindowHub();
    const window = open(hub);
    const outcome = settle(hub.guard(affected));
    const guard = window.messages.at(-1) as { requestId: string };
    hub.reply({ requestId: guard.requestId, connectionId: crypto.randomUUID(), answer: 'ok' });
    await vi.advanceTimersByTimeAsync(GUARD_TIMEOUT_MS);
    expect((await outcome).code).toBe('EDITOR_UNCONFIRMED');
  });

  it.each([
    [
      'a window took over the connection',
      (hub: WindowHub) => open(hub).disconnect(),
      {},
      HANDOVER_MS,
    ],
    ['the server started', () => {}, { startupMs: STARTUP_MS }, STARTUP_MS],
  ])('waits for windows to come back after %s', async (_name, act, options, wait) => {
    const hub = new WindowHub(options);
    act(hub);
    const done = vi.fn();
    void hub.guard(affected).then(done);
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });
});

const WINDOW = '00000000-0000-4000-8000-000000000001';
const command = { type: 'view', view: 'codex' } as const;

const rollId = (messages: ServerMessage[]) =>
  (messages.findLast((m) => m.type === 'roll') as { requestId: string }).requestId;
const acted = (messages: ServerMessage[]) =>
  messages.filter((m) => m.type === 'act') as Extract<ServerMessage, { type: 'act' }>[];

describe('listing windows and asking one to show something (CLI-05, CLI-06)', () => {
  it('gathers the windows of every connection, and counts the ones that stay silent', async () => {
    const hub = new WindowHub();
    const first = open(hub);
    open(hub);
    const roll = hub.rollCall();
    await vi.advanceTimersByTimeAsync(0);
    const state = { windowId: WINDOW, control: false } as const;
    hub.rolled({
      requestId: rollId(first.messages),
      connectionId: first.id,
      windows: [state],
      silent: 1,
    });
    await vi.advanceTimersByTimeAsync(GUARD_TIMEOUT_MS);
    await expect(roll).resolves.toEqual({
      windows: [{ ...state, connectionId: first.id }],
      silent: 2,
    });
  });

  it('sends a request once, to one connection, with an expiry', async () => {
    const hub = new WindowHub();
    const target = open(hub);
    const other = open(hub);
    const answer = hub.act(target.id, WINDOW, command);
    const [message] = acted(target.messages);
    expect(message).toMatchObject({ windowId: WINDOW, command });
    expect(message!.expiresAt).toBe(Date.now() + ACTION_EXPIRY_MS);
    expect(acted(other.messages)).toEqual([]);

    const result = { requestId: message!.requestId, result: 'done', visible: true } as const;
    // Another window cannot answer for the target.
    hub.acted({ ...result, windowId: 'another' });
    hub.acted({ ...result, windowId: WINDOW });
    await expect(answer).resolves.toEqual({ result: 'done', visible: true });
  });

  it('tells a window never asked apart from one that did not answer', async () => {
    const hub = new WindowHub();
    const target = open(hub);
    const unanswered = hub.act(target.id, WINDOW, command);
    target.disconnect();
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS);
    await expect(unanswered).resolves.toBeNull();
    await expect(hub.act(target.id, WINDOW, command)).resolves.toBe('gone');
    // Nothing is kept for a connection that comes later.
    expect(acted(open(hub).messages)).toEqual([]);
  });
});
