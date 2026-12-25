/** How long after the last window closes before the server stops; a reload reconnects well within. */
export const IDLE_STOP_MS = 15_000;
/** Time given to open windows to send their pending saves once a stop was asked for. */
export const DRAIN_MS = 2_000;
const SETTLE_MS = 250;

/** One open connection from the interface. */
export interface LifecycleClient {
  stopping(): void;
  end(): void;
}

export interface ServerLifecycleOptions {
  /** Closes the app and the database and ends the process. */
  stop: () => void;
  stopWhenClosed: () => boolean;
  idleMs?: number;
  drainMs?: number;
}

/**
 * Decides when the server may stop itself (SRV-02, SRV-03): on request, or once every window that
 * had connected is gone. Either way it first waits for requests that are still being handled, so
 * an export or a save is never cut off.
 */
export class ServerLifecycle {
  private readonly clients = new Set<LifecycleClient>();
  private readonly busy = new Set<object>();
  private timer: NodeJS.Timeout | null = null;
  private isStopping = false;

  constructor(private readonly options: ServerLifecycleOptions) {}

  get stopping(): boolean {
    return this.isStopping;
  }

  /** Returns the function to call when this connection closes. */
  connect(client: LifecycleClient): () => void {
    if (!this.isStopping) this.cancelTimer();
    this.clients.add(client);
    return () => {
      if (!this.clients.delete(client)) return;
      if (this.clients.size === 0 && !this.isStopping) this.waitThenStopIfIdle();
    };
  }

  begin(request: object): void {
    this.busy.add(request);
  }

  finish(request: object): void {
    this.busy.delete(request);
  }

  requestStop(): void {
    if (this.isStopping) return;
    this.isStopping = true;
    for (const client of this.clients) client.stopping();
    this.schedule(this.options.drainMs ?? DRAIN_MS, () => this.stopWhenSettled());
  }

  dispose(): void {
    this.cancelTimer();
    const clients = [...this.clients];
    this.clients.clear();
    for (const client of clients) client.end();
  }

  private waitThenStopIfIdle(): void {
    this.schedule(this.options.idleMs ?? IDLE_STOP_MS, () => {
      if (!this.options.stopWhenClosed()) return;
      if (this.busy.size > 0) this.waitThenStopIfIdle();
      else this.requestStop();
    });
  }

  private stopWhenSettled(): void {
    if (this.busy.size > 0) this.schedule(SETTLE_MS, () => this.stopWhenSettled());
    else this.options.stop();
  }

  private schedule(ms: number, run: () => void): void {
    this.cancelTimer();
    this.timer = setTimeout(run, ms);
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
