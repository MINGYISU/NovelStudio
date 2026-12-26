import crypto from 'node:crypto';
import type {
  Affected,
  Change,
  GuardReply,
  ServerMessage,
} from '../../shared/schemas/automation.ts';
import type {
  ActionResult,
  RollReply,
  WindowCommand,
  WindowState,
} from '../../shared/schemas/window-control.ts';
import { ApiError } from '../errors.ts';

/** How long an open window has to confirm that it has nothing unsaved. */
export const GUARD_TIMEOUT_MS = 3_000;
/**
 * After a connection closes, another window of that browser takes over. A write waits this long
 * first, so it is not made while those windows cannot be asked.
 */
export const HANDOVER_MS = 1_500;
/**
 * Windows that were open before a restart come back within their slowest retry (2 s), so the first
 * write of a new server waits until they have had the chance to.
 */
export const STARTUP_MS = 2_500;
/** A window acts on a request only this long after it was sent ... */
export const ACTION_EXPIRY_MS = 6_000;
/** ... and the server waits a little longer to hear what came of it. */
export const ACTION_TIMEOUT_MS = 8_000;

export interface HubConnection {
  send(message: ServerMessage): void;
}

interface Pending {
  affected: Affected;
  waiting: Set<string>;
  settle(answer: GuardReply['answer']): void;
}

interface Roll {
  answer(connectionId: string, windows: WindowState[], silent: number): void;
  lost(connectionId: string): void;
}

interface Act {
  windowId: string;
  finish(answer: ActAnswer | null): void;
}

export type ConnectedWindow = WindowState & { connectionId: string };
export type ActAnswer = Pick<ActionResult, 'result' | 'visible'>;

export interface WindowHubOptions {
  guardTimeoutMs?: number;
  handoverMs?: number;
  /** Zero unless this server may have had windows before it started. */
  startupMs?: number;
  actionExpiryMs?: number;
  actionTimeoutMs?: number;
}

const unconfirmed = () =>
  new ApiError(
    409,
    'EDITOR_UNCONFIRMED',
    'An open window did not confirm that its changes are saved. Nothing was changed.',
  );

/**
 * The windows connected to this server, as seen through one event stream per browser. Before a
 * write from outside, every connection must answer for its windows and afterwards they are told
 * what changed (CLI-07); one window can also be asked to show something (CLI-05, CLI-06). All of it
 * is transient: nothing here is stored.
 */
export class WindowHub {
  private readonly connections = new Map<string, HubConnection>();
  private readonly pending = new Map<string, Pending>();
  private readonly rolls = new Map<string, Roll>();
  private readonly acts = new Map<string, Act>();
  private quietUntil: number;
  private readonly guardTimeoutMs: number;
  private readonly handoverMs: number;
  private readonly actionExpiryMs: number;
  private readonly actionTimeoutMs: number;

  constructor(options: WindowHubOptions = {}) {
    this.guardTimeoutMs = options.guardTimeoutMs ?? GUARD_TIMEOUT_MS;
    this.handoverMs = options.handoverMs ?? HANDOVER_MS;
    this.actionExpiryMs = options.actionExpiryMs ?? ACTION_EXPIRY_MS;
    this.actionTimeoutMs = options.actionTimeoutMs ?? ACTION_TIMEOUT_MS;
    this.quietUntil = Date.now() + (options.startupMs ?? 0);
  }

  connect(connection: HubConnection): { id: string; disconnect: () => void } {
    const id = crypto.randomUUID();
    this.connections.set(id, connection);
    connection.send({ type: 'hello', connectionId: id });
    // A window that connects in the middle of a guard is asked too.
    for (const [requestId, guard] of this.pending) {
      guard.waiting.add(id);
      connection.send({ type: 'guard', requestId, affected: guard.affected });
    }
    return {
      id,
      disconnect: () => {
        if (!this.connections.delete(id)) return;
        this.quietUntil = Math.max(this.quietUntil, Date.now() + this.handoverMs);
        for (const guard of this.pending.values()) {
          if (guard.waiting.has(id)) guard.settle('unresponsive');
        }
        for (const roll of this.rolls.values()) roll.lost(id);
      },
    };
  }

  reply({ requestId, connectionId, answer }: GuardReply): void {
    const guard = this.pending.get(requestId);
    if (!guard || !guard.waiting.has(connectionId)) return;
    if (answer !== 'ok') return guard.settle(answer);
    guard.waiting.delete(connectionId);
    if (guard.waiting.size === 0) guard.settle('ok');
  }

  /**
   * Resolves once every window has confirmed it has nothing unsaved on what is about to change and
   * is holding it still. Call the returned function when the write is done.
   */
  async guard(affected: Affected): Promise<() => void> {
    const coming = this.settled();
    if (coming) await coming;

    const requestId = crypto.randomUUID();
    const release = () => this.broadcast({ type: 'release', requestId });
    if (this.connections.size === 0) return release;

    const answer = await new Promise<GuardReply['answer']>((resolve) => {
      const timer = setTimeout(() => guard.settle('unresponsive'), this.guardTimeoutMs);
      const guard: Pending = {
        affected,
        waiting: new Set(this.connections.keys()),
        settle: (result) => {
          clearTimeout(timer);
          this.pending.delete(requestId);
          resolve(result);
        },
      };
      this.pending.set(requestId, guard);
      this.broadcast({ type: 'guard', requestId, affected });
    });

    if (answer === 'ok') return release;
    release();
    if (answer === 'busy') {
      throw new ApiError(
        409,
        'EDITOR_BUSY',
        'An open window has unsaved changes there. Nothing was changed.',
      );
    }
    throw unconfirmed();
  }

  changed(change: Change): void {
    this.broadcast({ type: 'changed', change });
  }

  /** Every open window, as it describes itself now; `silent` counts those that did not. */
  async rollCall(): Promise<{ windows: ConnectedWindow[]; silent: number }> {
    const coming = this.settled();
    if (coming) await coming;
    if (this.connections.size === 0) return { windows: [], silent: 0 };

    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const waiting = new Set(this.connections.keys());
      const windows: ConnectedWindow[] = [];
      let silent = 0;
      const finish = () => {
        clearTimeout(timer);
        this.rolls.delete(requestId);
        resolve({ windows, silent: silent + waiting.size });
      };
      const heard = (connectionId: string, without: number) => {
        silent += without;
        if (waiting.size === 0) finish();
      };
      const timer = setTimeout(finish, this.guardTimeoutMs);
      this.rolls.set(requestId, {
        answer: (connectionId, states, without) => {
          if (!waiting.delete(connectionId)) return;
          windows.push(...states.map((state) => ({ ...state, connectionId })));
          heard(connectionId, without);
        },
        lost: (connectionId) => {
          if (waiting.delete(connectionId)) heard(connectionId, 1);
        },
      });
      this.broadcast({ type: 'roll', requestId });
    });
  }

  rolled({ requestId, connectionId, windows, silent }: RollReply): void {
    this.rolls.get(requestId)?.answer(connectionId, windows, silent);
  }

  /**
   * Asks one window to show something, once. `gone` means it was never asked; null that it was and
   * nothing came back, so it may or may not have happened.
   */
  act(
    connectionId: string,
    windowId: string,
    command: WindowCommand,
  ): Promise<ActAnswer | 'gone' | null> {
    const connection = this.connections.get(connectionId);
    if (!connection) return Promise.resolve('gone');

    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (answer: ActAnswer | null) => {
        clearTimeout(timer);
        this.acts.delete(requestId);
        resolve(answer);
      };
      // A window that lost its connection still answers for itself, so only time gives up.
      const timer = setTimeout(() => finish(null), this.actionTimeoutMs);
      this.acts.set(requestId, { windowId, finish });
      const expiresAt = Date.now() + this.actionExpiryMs;
      connection.send({ type: 'act', requestId, windowId, expiresAt, command });
    });
  }

  acted({ requestId, windowId, result, visible }: ActionResult): void {
    const act = this.acts.get(requestId);
    if (act?.windowId === windowId) act.finish({ result, visible });
  }

  /** Waits for the windows that may still be on their way back; null when there are none. */
  private settled(): Promise<void> | null {
    const wait = this.quietUntil - Date.now();
    return wait > 0 ? new Promise((resolve) => setTimeout(resolve, wait)) : null;
  }

  private broadcast(message: ServerMessage): void {
    for (const connection of this.connections.values()) connection.send(message);
  }
}
