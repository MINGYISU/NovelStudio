import crypto from 'node:crypto';
import type {
  Affected,
  Change,
  GuardReply,
  ServerMessage,
} from '../../shared/schemas/automation.ts';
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

export interface HubConnection {
  send(message: ServerMessage): void;
}

interface Pending {
  affected: Affected;
  waiting: Set<string>;
  settle(answer: GuardReply['answer']): void;
}

export interface WindowHubOptions {
  guardTimeoutMs?: number;
  handoverMs?: number;
  /** Zero unless this server may have had windows before it started. */
  startupMs?: number;
}

const unconfirmed = () =>
  new ApiError(
    409,
    'EDITOR_UNCONFIRMED',
    'An open window did not confirm that its changes are saved. Nothing was changed.',
  );

/**
 * The windows connected to this server, as seen through one event stream per browser (CLI-07).
 * Before a write from outside, every connection must answer for its windows; afterwards they are
 * told what changed. All of it is transient: nothing here is stored.
 */
export class WindowHub {
  private readonly connections = new Map<string, HubConnection>();
  private readonly pending = new Map<string, Pending>();
  private quietUntil: number;
  private readonly guardTimeoutMs: number;
  private readonly handoverMs: number;

  constructor(options: WindowHubOptions = {}) {
    this.guardTimeoutMs = options.guardTimeoutMs ?? GUARD_TIMEOUT_MS;
    this.handoverMs = options.handoverMs ?? HANDOVER_MS;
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
    const wait = this.quietUntil - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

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

  private broadcast(message: ServerMessage): void {
    for (const connection of this.connections.values()) connection.send(message);
  }
}
