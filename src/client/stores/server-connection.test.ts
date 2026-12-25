import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectServer, type Channel, type ServerState } from './server-connection.ts';

type Listener = () => void;

class FakeStream {
  listeners = new Map<string, Listener>();
  closed = false;
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string) {
    this.listeners.get(type)?.();
  }
}

/** Windows of one browser: they share a lock and a channel. */
function browser() {
  const streams: FakeStream[] = [];
  const receivers: ((message: never) => void)[] = [];
  let holder: Promise<void> | null = null;

  const openWindow = (shared = true) => {
    const states: ServerState[] = [];
    const onStopping = vi.fn();
    const index = receivers.length;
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
    });
    return { states, onStopping };
  };
  return { streams, openWindow };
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
});
