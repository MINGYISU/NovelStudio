import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Affected, ServerMessage } from '../../shared/schemas/automation.ts';
import type { WindowState } from '../../shared/schemas/window-control.ts';
import {
  connectServer,
  WINDOW_ANSWER_MS,
  type Channel,
  type ServerState,
  type WindowAutomation,
} from './server-connection.ts';

type Listener = (event?: { data?: unknown }) => void;

class FakeStream {
  listeners = new Map<string, Listener>();
  closed = false;
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data?: unknown) {
    this.listeners.get(type)?.({ data });
  }
  send(message: ServerMessage) {
    this.emit('automation', JSON.stringify(message));
  }
}

/** Windows of one browser: they share a lock and a channel. */
function browser() {
  const streams: FakeStream[] = [];
  const receivers: ((message: never) => void)[] = [];
  let holder: Promise<void> | null = null;

  const windows: string[] = [];
  const reply = vi.fn<WindowAutomation['reply']>();
  const replyRoll = vi.fn<WindowAutomation['replyRoll']>();

  const openWindow = (shared = true, answer: 'ok' | 'busy' = 'ok') => {
    const states: ServerState[] = [];
    const onStopping = vi.fn();
    const index = receivers.length;
    const windowId = `window-${index}`;
    windows.push(windowId);
    const automation = {
      windowId,
      liveWindows: () => Promise.resolve([...windows]),
      reply,
      replyRoll,
      describe: (): WindowState => ({ windowId, control: false }),
      check: vi.fn<WindowAutomation['check']>(() => answer),
      receive: vi.fn<WindowAutomation['receive']>(),
      resync: vi.fn<WindowAutomation['resync']>(),
    };
    const channel: Channel = {
      post: (message) =>
        receivers.forEach((receive, i) => i !== index && receive?.(message as never)),
      listen: (receive) => {
        receivers[index] = receive;
      },
    };
    connectServer({
      open: () => {
        const stream = new FakeStream();
        streams.push(stream);
        return stream;
      },
      locks: shared
        ? {
            request: (_name, hold) => {
              holder ??= hold();
            },
          }
        : null,
      channel: shared ? channel : null,
      onState: (state) => states.push(state),
      onStopping,
      automation,
    });
    return { states, onStopping, automation };
  };
  /** Counted as open although it never answers, like a frozen tab. */
  const frozenWindow = () => windows.push('frozen');
  return { streams, openWindow, frozenWindow, reply, replyRoll };
}

describe('the connection to the server', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is held once for all windows of a browser, which all learn its state', () => {
    const { streams, openWindow } = browser();
    const first = openWindow();
    streams[0]!.emit('ready');
    const second = openWindow();
    expect(streams).toHaveLength(1);
    expect(second.states).toEqual(['running']);

    streams[0]!.emit('stopping');
    expect(first.onStopping).toHaveBeenCalledTimes(1);
    expect(second.onStopping).toHaveBeenCalledTimes(1);
    streams[0]!.emit('error');
    expect(second.states).toEqual(['running', 'stopping', 'stopped']);
  });

  it('tries again at once when a new window opens while the server was gone', () => {
    const { streams, openWindow } = browser();
    openWindow();
    streams[0]!.emit('error');
    vi.advanceTimersByTime(500);
    streams[1]!.emit('error');
    const late = openWindow();
    expect(streams).toHaveLength(3);
    streams[2]!.emit('ready');
    expect(late.states).toEqual(['stopped', 'running']);
  });

  it('forgives one dropped connection, then reports the server gone and keeps trying', () => {
    const { streams, openWindow } = browser();
    const window = openWindow(false);
    streams[0]!.emit('ready');
    streams[0]!.emit('error');
    expect(streams[0]!.closed).toBe(true);
    expect(window.states).toEqual(['running']);

    vi.advanceTimersByTime(500);
    streams[1]!.emit('error');
    expect(window.states).toEqual(['running', 'stopped']);

    vi.advanceTimersByTime(2000);
    streams[2]!.emit('ready');
    expect(window.states).toEqual(['running', 'stopped', 'running']);
  });

  const affected: Affected = {
    bookId: 'book',
    text: ['section'],
    titles: [],
    entries: [],
    tree: false,
  };
  const guard: ServerMessage = { type: 'guard', requestId: 'request', affected };
  const hello: ServerMessage = { type: 'hello', connectionId: 'connection' };
  const answered = (answer: string) => ({
    requestId: 'request',
    connectionId: 'connection',
    answer,
  });

  it('answers a guard once, after every window of the browser has (CLI-07)', async () => {
    const { streams, openWindow, reply } = browser();
    const first = openWindow();
    const second = openWindow();
    streams[0]!.send(hello);
    streams[0]!.send(guard);
    await vi.advanceTimersByTimeAsync(0);

    expect(first.automation.check).toHaveBeenCalledWith('request', affected);
    expect(second.automation.check).toHaveBeenCalledWith('request', affected);
    expect(reply.mock.calls).toEqual([[answered('ok')]]);
  });

  it('answers busy when any window has unsaved work', async () => {
    const { streams, openWindow, reply } = browser();
    openWindow();
    openWindow(true, 'busy');
    streams[0]!.send(hello);
    streams[0]!.send(guard);
    await vi.advanceTimersByTimeAsync(WINDOW_ANSWER_MS);
    expect(reply.mock.calls).toEqual([[answered('busy')]]);
  });

  it('never answers ok for a window that stays silent', async () => {
    const { streams, openWindow, frozenWindow, reply } = browser();
    openWindow();
    frozenWindow();
    streams[0]!.send(hello);
    streams[0]!.send(guard);
    await vi.advanceTimersByTimeAsync(WINDOW_ANSWER_MS - 1);
    expect(reply).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reply.mock.calls).toEqual([[answered('unresponsive')]]);
  });

  it('passes changes on to every window', () => {
    const { streams, openWindow } = browser();
    const first = openWindow();
    const second = openWindow();
    const changed: ServerMessage = {
      type: 'changed',
      change: { bookId: 'book', sections: ['section'], entries: [] },
    };
    streams[0]!.send(changed);
    streams[0]!.emit('automation', 'not json');
    expect(first.automation.receive.mock.calls).toEqual([[changed]]);
    expect(second.automation.receive.mock.calls).toEqual([[changed]]);
  });

  it('has every window read again after a reconnect, but not on the first connection', () => {
    const { streams, openWindow } = browser();
    const first = openWindow();
    const second = openWindow();
    streams[0]!.emit('ready');
    expect(first.automation.resync).not.toHaveBeenCalled();
    expect(second.automation.resync).not.toHaveBeenCalled();

    streams[0]!.emit('error');
    vi.advanceTimersByTime(500);
    streams[1]!.emit('ready');
    expect(first.automation.resync).toHaveBeenCalledTimes(1);
    expect(second.automation.resync).toHaveBeenCalledTimes(1);
  });

  it('lists every window of the browser once, and counts the silent ones (CLI-05)', async () => {
    const { streams, openWindow, frozenWindow, replyRoll } = browser();
    openWindow();
    openWindow();
    streams[0]!.send(hello);
    streams[0]!.send({ type: 'roll', requestId: 'first' });
    await vi.advanceTimersByTimeAsync(0);
    const described = [
      { windowId: 'window-0', control: false },
      { windowId: 'window-1', control: false },
    ];
    expect(replyRoll.mock.calls.at(-1)![0]).toMatchObject({ requestId: 'first', silent: 0 });
    expect(replyRoll.mock.calls.at(-1)![0].windows).toEqual(expect.arrayContaining(described));

    frozenWindow();
    streams[0]!.send({ type: 'roll', requestId: 'second' });
    await vi.advanceTimersByTimeAsync(WINDOW_ANSWER_MS);
    expect(replyRoll.mock.calls.at(-1)![0]).toMatchObject({ requestId: 'second', silent: 1 });
    expect(replyRoll).toHaveBeenCalledTimes(2);
  });

  it('passes a request to show something on to every window, the target or not', () => {
    const { streams, openWindow } = browser();
    const first = openWindow();
    const second = openWindow();
    const act: ServerMessage = {
      type: 'act',
      requestId: 'request',
      windowId: 'window-1',
      expiresAt: 1,
      command: { type: 'view', view: 'codex' },
    };
    streams[0]!.send(act);
    expect(first.automation.receive.mock.calls).toEqual([[act]]);
    expect(second.automation.receive.mock.calls).toEqual([[act]]);
  });
});
