import { create } from 'zustand';

export type ServerState = 'connecting' | 'running' | 'stopping' | 'stopped';

const LOCK = 'novelstudio-server-connection';
const EVENTS_URL = '/api/server/events';
const RETRY_MS = 500;
const SLOW_RETRY_MS = 2_000;

type Message = { kind: 'state'; state: ServerState } | { kind: 'ask' };

export interface EventStream {
  addEventListener(type: 'ready' | 'stopping' | 'error', listener: () => void): void;
  close(): void;
}

export interface Channel {
  post(message: Message): void;
  listen(receive: (message: Message) => void): void;
}

export interface ConnectionEnv {
  open(url: string): EventStream;
  /** With both, one window holds the connection and tells the others; otherwise each has its own. */
  locks: { request(name: string, hold: () => Promise<void>): unknown } | null;
  channel: Channel | null;
  onState(state: ServerState): void;
  /** The server is about to stop: send what is not saved yet. */
  onStopping(): void;
}

/**
 * Holds the connection by which the server knows a window is open (SRV-03). A browser allows only
 * a few connections to one address, so all windows share a single one: otherwise enough open tabs
 * would leave no connection free for saving.
 */
export function connectServer(env: ConnectionEnv): void {
  let state: ServerState = 'connecting';
  let leader = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const apply = (next: ServerState) => {
    if (next === state) return;
    state = next;
    env.onState(next);
    if (next === 'stopping') env.onStopping();
  };

  const publish = (next: ServerState) => {
    env.channel?.post({ kind: 'state', state: next });
    apply(next);
  };

  const open = () => {
    retry = null;
    const stream = env.open(EVENTS_URL);
    stream.addEventListener('ready', () => {
      failures = 0;
      publish('running');
    });
    stream.addEventListener('stopping', () => publish('stopping'));
    stream.addEventListener('error', () => {
      stream.close();
      failures += 1;
      // One dropped connection is not yet a stopped server.
      if (failures > 1 || state === 'stopping') publish('stopped');
      retry = setTimeout(open, failures > 1 ? SLOW_RETRY_MS : RETRY_MS);
    });
  };

  const lead = () => {
    leader = true;
    open();
  };

  if (env.locks && env.channel) {
    const channel = env.channel;
    channel.listen((message) => {
      if (message.kind === 'state') apply(message.state);
      else if (leader) {
        channel.post({ kind: 'state', state });
        // A new window: try now, as timers in a window left in the background run late.
        if (retry !== null && state === 'stopped') {
          clearTimeout(retry);
          open();
        }
      }
    });
    channel.post({ kind: 'ask' });
    // Held until this window closes; the next one waiting then takes over.
    env.locks.request(LOCK, () => {
      lead();
      return new Promise<void>(() => {});
    });
  } else {
    lead();
  }
}

export const useServerStore = create<{ state: ServerState }>(() => ({ state: 'connecting' }));

function broadcastChannel(): Channel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel(LOCK);
  return {
    post: (message) => channel.postMessage(message),
    listen: (receive) => {
      channel.onmessage = (event: MessageEvent<Message>) => receive(event.data);
    },
  };
}

export function startServerConnection(onStopping: () => void): void {
  if (typeof EventSource === 'undefined') return;
  connectServer({
    open: (url) => new EventSource(url),
    locks: navigator.locks ?? null,
    channel: broadcastChannel(),
    onState: (state) => useServerStore.setState({ state }),
    onStopping,
  });
}
