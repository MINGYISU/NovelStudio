import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverStatusSchema } from '../shared/schemas/server.ts';
import { readConfig, writeConfig } from './config.ts';
import { Harness, HOST } from './test-support.ts';

let harness: Harness | null = null;
afterEach(async () => {
  await harness?.cleanup();
  harness = null;
});

/** Opens the event stream the way a window does; resolves once the server says it is ready. */
function openWindow(port: number): Promise<{ events: () => string; close: () => void }> {
  return new Promise((resolve, reject) => {
    let text = '';
    const request = http.get(
      { host: '127.0.0.1', port, path: '/api/server/events', headers: HOST },
      (response) => {
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
          if (text.includes('event: ready'))
            resolve({ events: () => text, close: () => request.destroy() });
        });
      },
    );
    request.on('error', reject);
  });
}

async function listen(h: Harness): Promise<number> {
  await h.app.listen({ host: '127.0.0.1', port: 0 });
  return (h.app.server.address() as AddressInfo).port;
}

describe('server routes', () => {
  it('reports what is running and where its data is (SRV-01)', async () => {
    harness = await new Harness().start();
    const status = serverStatusSchema.parse(
      (await harness.api('GET', '/api/server/status')).json(),
    );
    expect(status).toMatchObject({
      mode: 'development',
      dataDir: harness.dataDir,
      pid: process.pid,
      stopWhenClosed: false,
      canStop: false,
    });
    expect(status.databaseBytes).toBeGreaterThan(0);
  });

  it('remembers the stop-when-closed option without touching other settings', async () => {
    harness = await new Harness({ stopServer: () => {} }).start();
    const config = readConfig(harness.dataDir);
    writeConfig(harness.dataDir, {
      ...config,
      coldBackup: { ...config.coldBackup, reminderDays: 3 },
    });
    await harness.api('PUT', '/api/server/settings', { stopWhenClosed: true });
    await harness.restart();
    expect(readConfig(harness.dataDir).server.stopWhenClosed).toBe(true);
    expect(readConfig(harness.dataDir).coldBackup.reminderDays).toBe(3);

    const bad = await harness.app.inject({
      method: 'PUT',
      url: '/api/server/settings',
      headers: HOST,
      payload: { stopWhenClosed: 'yes' },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('refuses to stop a server that has no way to, or for another site', async () => {
    harness = await new Harness().start();
    const unable = await harness.app.inject({
      method: 'POST',
      url: '/api/server/shutdown',
      headers: HOST,
    });
    expect(unable.statusCode).toBe(409);

    const foreign = await harness.app.inject({
      method: 'POST',
      url: '/api/server/shutdown',
      headers: { ...HOST, origin: 'http://example.com' },
    });
    expect(foreign.statusCode).toBe(403);

    const listening = await harness.app.inject({
      method: 'GET',
      url: '/api/server/events',
      headers: { ...HOST, 'sec-fetch-site': 'cross-site' },
    });
    expect(listening.statusCode).toBe(403);
  });

  it('warns open windows, then stops (SRV-02)', async () => {
    const stopServer = vi.fn();
    harness = await new Harness({ stopServer, drainMs: 50 }).start();
    const port = await listen(harness);
    const window = await openWindow(port);
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/server/shutdown',
      headers: HOST,
    });
    expect(response.statusCode).toBe(202);
    await vi.waitFor(() => expect(stopServer).toHaveBeenCalledTimes(1));
    expect(window.events()).toContain('event: stopping');
    window.close();
  });

  it('stops after the last window closes only when asked to (SRV-03)', async () => {
    const stopServer = vi.fn();
    harness = await new Harness({ stopServer, idleStopMs: 50, drainMs: 10 }).start();
    const port = await listen(harness);

    (await openWindow(port)).close();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(stopServer).not.toHaveBeenCalled();

    await harness.api('PUT', '/api/server/settings', { stopWhenClosed: true });
    (await openWindow(port)).close();
    await vi.waitFor(() => expect(stopServer).toHaveBeenCalledTimes(1));
  });

  it('closes promptly while a window is still connected', async () => {
    harness = await new Harness({ stopServer: () => {} }).start();
    const window = await openWindow(await listen(harness));
    const started = Date.now();
    await harness.app.close();
    expect(Date.now() - started).toBeLessThan(2000);
    window.close();
  });
});
