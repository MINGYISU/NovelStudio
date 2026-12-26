import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '../shared/schemas/automation.ts';
import type {
  ActionOutcome,
  WindowCommand,
  WindowState,
} from '../shared/schemas/window-control.ts';
import { Harness, paragraphs } from './test-support.ts';

const onWrite = vi.fn();
let h: Harness;

beforeEach(async () => {
  h = await new Harness({
    onWrite,
    windowHub: { guardTimeoutMs: 200, actionTimeoutMs: 200, handoverMs: 0 },
  }).start();
});
afterEach(() => h.cleanup());

const enabled = (windowId: string = crypto.randomUUID()): WindowState => ({
  windowId,
  control: true,
  page: 'library',
  bookId: null,
  sectionId: null,
  focusMode: false,
  visible: true,
  focused: false,
});
const disabled = (): WindowState => ({ windowId: crypto.randomUUID(), control: false });

/** A browser connected to this server; it answers over HTTP as a real one does. */
function browser(
  windows: WindowState[],
  options: { silent?: number; result?: ActionOutcome | null } = {},
) {
  const { silent = 0, result = 'done' } = options;
  const commands: WindowCommand[] = [];
  let connectionId = '';
  h.app.windowHub!.connect({
    send: (message: ServerMessage) => {
      if (message.type === 'hello') connectionId = message.connectionId;
      if (message.type === 'roll') {
        const { requestId } = message;
        void h.api('POST', '/api/server/automation/windows', {
          requestId,
          connectionId,
          windows,
          silent,
        });
      }
      if (message.type === 'act') {
        commands.push(message.command);
        if (result === null) return;
        const { requestId, windowId } = message;
        void h.api('POST', '/api/server/automation/results', {
          requestId,
          windowId,
          result,
          visible: true,
        });
      }
    },
  });
  return commands;
}

async function seed() {
  const bookId = (await h.createBook('Seen')).id;
  const sectionId = (await h.createNode(bookId, 'chapter', null, 'Lamps')).id;
  await h.api('PUT', `/api/nodes/${sectionId}/content`, {
    rev: 0,
    content: paragraphs('灯 and 🏮 lamp.', 'Another lamp.'),
  });
  return { bookId, sectionId };
}

const act = (action: object, windowId?: string) =>
  h.api('POST', '/api/cli/windows/actions', { windowId, action });

async function code(action: object, windowId?: string): Promise<string | undefined> {
  const res = await act(action, windowId);
  return res.json<{ error?: { code: string } }>().error?.code;
}

const view = { type: 'view', view: 'codex' };

describe('the windows a command may use (CLI-05, CLI-06)', () => {
  it('lists only windows with command control on, and counts the rest', async () => {
    const { bookId, sectionId } = await seed();
    const window = enabled();
    browser([{ ...window, page: 'manuscript', bookId, sectionId } as WindowState, disabled()], {
      silent: 1,
    });
    const res = await h.api('GET', '/api/cli/windows');
    expect(res.json()).toMatchObject({
      windows: [{ windowId: window.windowId, bookTitle: 'Seen', sectionId }],
      notEnabled: 1,
      silent: 1,
    });
  });

  it('infers the only window, and otherwise asks for one by name', async () => {
    expect(await code(view)).toBe('NO_WINDOW');
    const off = disabled();
    browser([off]);
    expect(await code(view)).toBe('NO_WINDOW');
    expect(await code(view, off.windowId)).toBe('CONTROL_DISABLED');
    expect(await code(view, crypto.randomUUID())).toBe('WINDOW_NOT_FOUND');

    const first = enabled();
    const asked = browser([first]);
    expect((await act(view)).json()).toEqual({
      windowId: first.windowId,
      action: 'view',
      visible: true,
    });

    const second = enabled();
    const other = browser([second]);
    expect(await code(view)).toBe('AMBIGUOUS_WINDOW');
    expect((await act(view, second.windowId.slice(0, 8))).statusCode).toBe(200);
    expect(asked).toHaveLength(1);
    expect(other).toHaveLength(1);
  });

  it('does not assume a target while a window stays silent', async () => {
    const only = enabled();
    const asked = browser([only], { silent: 1 });
    expect(await code(view)).toBe('AMBIGUOUS_WINDOW');
    expect(asked).toEqual([]);
    expect(await code(view, only.windowId)).toBeUndefined();
  });
});

describe('showing something (CLI-05, CLI-06)', () => {
  it('checks a passage against the saved text before any window is asked', async () => {
    const { bookId, sectionId } = await seed();
    const asked = browser([enabled()]);
    const found = await h.api('POST', `/api/cli/books/${bookId}/search`, { query: 'lamp' });
    const { matches } = found.json<{ matches: { rev: number; start: number; end: number }[] }>();
    const second = matches[1]!;
    const highlight = { type: 'highlight', sectionId, ...{ rev: second.rev } };

    const stale = { ...highlight, rev: 0, start: second.start, end: second.end };
    expect(await code(stale)).toBe('STALE_REVISION');
    expect(await code({ ...highlight, start: 0, end: 500 })).toBe('PASSAGE_MISMATCH');
    expect(await code({ type: 'navigate', sectionId: crypto.randomUUID() })).toBe('NOT_FOUND');
    expect(await code({ type: 'open', bookId: crypto.randomUUID() })).toBe('NOT_FOUND');
    expect(await code({ type: 'run', script: 'x' })).toBe('VALIDATION_ERROR');
    expect(await code({ type: 'open', bookId, url: 'http://elsewhere' })).toBe('VALIDATION_ERROR');
    expect(asked).toEqual([]);

    await act({ ...highlight, start: second.start, end: second.end });
    expect(asked).toEqual([
      { ...highlight, bookId, start: second.start, end: second.end, text: 'lamp' },
    ]);
  });

  it.each([
    ['control_off', 'CONTROL_DISABLED'],
    ['busy', 'WINDOW_BUSY'],
    ['stale', 'STALE_REVISION'],
    ['wrong_view', 'WINDOW_CANNOT_SHOW'],
    ['not_shown', 'WINDOW_CANNOT_SHOW'],
  ] as const)('reports a window that answers %s', async (result, expected) => {
    browser([enabled()], { result });
    expect(await code(view)).toBe(expected);
  });

  it('claims no success when the window says nothing, and does not ask again', async () => {
    const asked = browser([enabled()], { result: null });
    const res = await act(view);
    expect(res.statusCode).toBe(504);
    expect(res.json()).toMatchObject({ error: { code: 'UNKNOWN_OUTCOME' } });
    expect(asked).toHaveLength(1);
  });

  it('changes nothing stored and nothing to back up', async () => {
    const { bookId, sectionId } = await seed();
    const rows = () =>
      (
        h.store.db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
          )
          .all() as { name: string }[]
      ).map(({ name }) => h.store.db.prepare(`SELECT * FROM "${name}"`).all());
    const before = rows();
    onWrite.mockClear();
    browser([enabled()]);
    await h.api('GET', '/api/cli/windows');
    for (const action of [
      { type: 'open', bookId },
      { type: 'navigate', sectionId },
      { type: 'highlight', sectionId, rev: 1, start: 0, end: 1 },
      { type: 'focus', on: true },
    ]) {
      expect((await act(action)).statusCode).toBe(200);
    }
    expect(rows()).toEqual(before);
    expect(onWrite).not.toHaveBeenCalled();
  });
});
