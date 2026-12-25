import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
let tmp: string | null = null;
let child: ChildProcess | null = null;

afterEach(() => {
  if (child && child.exitCode === null) child.kill('SIGKILL');
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  child = null;
  tmp = null;
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Starts the real server on a throwaway data directory and waits until it answers. */
async function startServer(): Promise<{ port: number; dataDir: string; exit: Promise<number> }> {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'novelstudio-test-'));
  const dataDir = path.join(tmp, 'data');
  const port = await freePort();
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'development', NOVEL_DATA_DIR: dataDir, PORT: String(port) },
    stdio: 'ignore',
  });
  const exit = new Promise<number>((resolve) => child!.once('exit', (code) => resolve(code ?? -1)));
  for (;;) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return { port, dataDir, exit };
}

describe('stopping the real server', () => {
  it('ends the process cleanly when asked, with the database closed (SRV-02)', async () => {
    const { port, dataDir, exit } = await startServer();
    const url = `http://127.0.0.1:${port}`;
    const created = await fetch(`${url}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Made-up Book' }),
    });
    expect(created.status).toBe(201);

    // A window stays connected, as the Settings page does.
    const window = http.get(`${url}/api/server/events`);
    await new Promise((resolve) => window.once('response', resolve));

    expect((await fetch(`${url}/api/server/shutdown`, { method: 'POST' })).status).toBe(202);
    expect(await exit).toBe(0);
    window.destroy();
    // Closing the database folds the write-ahead log back into the file.
    expect(fs.existsSync(path.join(dataDir, 'novelstudio.db-wal'))).toBe(false);
    await expect(fetch(`${url}/api/health`)).rejects.toThrow();
  }, 30_000);
});
