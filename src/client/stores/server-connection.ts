import { create } from 'zustand';
import {
  serverMessageSchema,
  type GuardReply,
  type ServerMessage,
} from '../../shared/schemas/automation.ts';
import { apiRequest } from '../api/http.ts';
import type { WindowAgent } from '../features/automation/window-agent.ts';

export type ServerState = 'connecting' | 'running' | 'stopping' | 'stopped';

const LOCK = 'novelstudio-server-connection';
const EVENTS_URL = '/api/server/events';
const WINDOW_LOCK = 'novelstudio-window:';
const RETRY_MS = 500;
const SLOW_RETRY_MS = 2_000;
/** How long the other windows of this browser have to answer; the server waits a little longer. */
export const WINDOW_ANSWER_MS = 2_000;

type Answer = GuardReply['answer'];

type Message =
  | { kind: 'state'; state: ServerState }
  | { kind: 'ask' }
  | { kind: 'automation'; message: ServerMessage }
  | { kind: 'answer'; requestId: string; windowId: string; answer: Answer }
  | { kind: 'resync' };

export interface EventStream {
  addEventListener(
    type: 'ready' | 'stopping' | 'error' | 'automation',
    listener: (event?: { data?: unknown }) => void,
  ): void;
  close(): void;
}

/** This window's part in changes made from outside the app (CLI-07). */
export interface WindowAutomation extends WindowAgent {
  windowId: string;
  /** Every open window that shares this connection, this one included. */
  liveWindows(): Promise<string[]>;
  /** Tells the server whether every window of this connection is ready. */
  reply(body: GuardReply): void;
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
  automation?: WindowAutomation;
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
  let connectionId = '';
  const collecting = new Map<string, (windowId: string, answer: Answer) => void>();
  const shared = env.locks && env.channel ? env.channel : null;

  /** Asks every window of this browser and answers the server once, for all of them. */
  const collect = async (guard: Extract<ServerMessage, { type: 'guard' }>) => {
    const automation = env.automation!;
    const connection = connectionId;
    const waiting = new Set([automation.windowId]);
    let finished = false;
    const finish = (answer: Answer) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      collecting.delete(guard.requestId);
      automation.reply({ requestId: guard.requestId, connectionId: connection, answer });
    };
    const timer = setTimeout(() => finish('unresponsive'), WINDOW_ANSWER_MS);
    const record = (windowId: string, answer: Answer) => {
      if (answer !== 'ok') return finish(answer);
      waiting.delete(windowId);
      if (waiting.size === 0) finish('ok');
    };
    if (shared) for (const id of await automation.liveWindows()) waiting.add(id);
    if (finished) return;
    collecting.set(guard.requestId, record);
    shared?.post({ kind: 'automation', message: guard });
    record(automation.windowId, automation.check(guard.requestId, guard.affected));
  };

  const fromServer = (data: unknown) => {
    if (!env.automation || typeof data !== 'string') return;
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = serverMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === 'hello') connectionId = message.connectionId;
    else if (message.type === 'guard') void collect(message);
    else {
      shared?.post({ kind: 'automation', message });
      env.automation.receive(message);
    }
  };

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
      // Anything but the first connection of a new page may have missed changes.
      const missed = failures > 0 || state !== 'connecting';
      failures = 0;
      publish('running');
      if (missed) {
        shared?.post({ kind: 'resync' });
        env.automation?.resync();
      }
    });
    stream.addEventListener('automation', (event) => fromServer(event?.data));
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
      else if (message.kind === 'resync') env.automation?.resync();
      else if (message.kind === 'automation') {
        const { automation } = env;
        const received = message.message;
        if (!automation || received.type === 'hello') return;
        if (received.type !== 'guard') return automation.receive(received);
        channel.post({
          kind: 'answer',
          requestId: received.requestId,
          windowId: automation.windowId,
          answer: automation.check(received.requestId, received.affected),
        });
      } else if (message.kind === 'answer') {
        collecting.get(message.requestId)?.(message.windowId, message.answer);
      } else if (leader) {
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

/** Holds a lock named after this window for as long as it is open, so the others can count it. */
function windowAutomation(agent: WindowAgent): WindowAutomation {
  const windowId = crypto.randomUUID();
  void navigator.locks?.request(WINDOW_LOCK + windowId, () => new Promise<void>(() => {}));
  return {
    ...agent,
    windowId,
    liveWindows: async () => {
      const { held = [] } = (await navigator.locks?.query()) ?? {};
      return held.flatMap(({ name }) =>
        name?.startsWith(WINDOW_LOCK) ? [name.slice(WINDOW_LOCK.length)] : [],
      );
    },
    reply: (body) => {
      // A lost reply only makes the write from outside be refused.
      void apiRequest('/api/server/automation/replies', { method: 'POST', json: body }).catch(
        (error: unknown) => console.error(error),
      );
    },
  };
}

export function startServerConnection(onStopping: () => void, agent: WindowAgent): void {
  if (typeof EventSource === 'undefined') return;
  connectServer({
    open: (url) => new EventSource(url),
    locks: navigator.locks ?? null,
    channel: broadcastChannel(),
    onState: (state) => useServerStore.setState({ state }),
    onStopping,
    automation: windowAutomation(agent),
  });
}
