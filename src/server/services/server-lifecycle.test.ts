import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServerLifecycle, type ServerLifecycleOptions } from './server-lifecycle.ts';

const client = () => ({ stopping: vi.fn(), end: vi.fn() });

function setup(options: Partial<ServerLifecycleOptions> = {}) {
  const stop = vi.fn();
  const lifecycle = new ServerLifecycle({
    stop,
    stopWhenClosed: () => true,
    idleMs: 1000,
    drainMs: 200,
    ...options,
  });
  return { stop, lifecycle };
}

describe('server lifecycle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('tells open windows first, then stops after they had time to save (SRV-02)', () => {
    const { stop, lifecycle } = setup();
    const window = client();
    lifecycle.connect(window);
    lifecycle.requestStop();
    lifecycle.requestStop();
    expect(window.stopping).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(199);
    expect(stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('waits for requests still being handled', () => {
    const { stop, lifecycle } = setup();
    const exportRequest = {};
    lifecycle.begin(exportRequest);
    lifecycle.requestStop();
    vi.advanceTimersByTime(60_000);
    expect(stop).not.toHaveBeenCalled();
    lifecycle.finish(exportRequest);
    vi.advanceTimersByTime(250);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops once the last window is gone, but not for a reload (SRV-03)', () => {
    const { stop, lifecycle } = setup();
    const first = lifecycle.connect(client());
    const second = lifecycle.connect(client());
    first();
    vi.advanceTimersByTime(60_000);
    expect(stop).not.toHaveBeenCalled();

    second();
    vi.advanceTimersByTime(500);
    const reloaded = lifecycle.connect(client());
    vi.advanceTimersByTime(60_000);
    expect(stop).not.toHaveBeenCalled();

    reloaded();
    vi.advanceTimersByTime(1200);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('keeps running when the option is off, and before any window has opened', () => {
    const off = setup({ stopWhenClosed: () => false });
    off.lifecycle.connect(client())();
    const unopened = setup();
    vi.advanceTimersByTime(60_000);
    expect(off.stop).not.toHaveBeenCalled();
    expect(unopened.stop).not.toHaveBeenCalled();
  });

  it('does not stop on its own while a request is running', () => {
    const { stop, lifecycle } = setup();
    const request = {};
    lifecycle.begin(request);
    lifecycle.connect(client())();
    vi.advanceTimersByTime(10_000);
    expect(stop).not.toHaveBeenCalled();
    lifecycle.finish(request);
    vi.advanceTimersByTime(1200);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('ends every connection when the app closes', () => {
    const { lifecycle } = setup();
    const window = client();
    lifecycle.connect(window);
    lifecycle.dispose();
    expect(window.end).toHaveBeenCalledTimes(1);
  });
});
