import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { putServerSettingsBodySchema } from '../../shared/schemas/server.ts';
import { readConfig, writeConfig, type DataPaths } from '../config.ts';
import { getSchemaVersion } from '../db/migrate.ts';
import type { Db } from '../db/connection.ts';
import { ApiError, parseOrThrow } from '../errors.ts';
import type { ServerLifecycle } from '../services/server-lifecycle.ts';
import type { WindowHub } from '../services/window-hub.ts';

export const SERVER_EVENTS_URL = '/api/server/events';
const HEARTBEAT_MS = 25_000;

function sizeOf(file: string): number {
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

/** Server status, its one setting, stopping it, and the connection each window holds (SRV-01..03). */
export function registerServerRoutes(
  app: FastifyInstance,
  deps: {
    db: Db;
    paths: DataPaths;
    lifecycle: ServerLifecycle;
    hub: WindowHub;
    mode: 'development' | 'production';
    port: number;
    canStop: boolean;
  },
): void {
  const { db, paths, lifecycle, hub, mode, port, canStop } = deps;
  const startedAt = new Date().toISOString();

  const status = () => ({
    mode,
    port,
    pid: process.pid,
    startedAt,
    dataDir: paths.dataDir,
    databaseBytes: sizeOf(paths.dbFile) + sizeOf(`${paths.dbFile}-wal`),
    schemaVersion: getSchemaVersion(db),
    stopWhenClosed: readConfig(paths.dataDir).server.stopWhenClosed,
    canStop,
  });

  app.get('/api/server/status', async () => status());

  app.put('/api/server/settings', async (request) => {
    const body = parseOrThrow(putServerSettingsBodySchema, request.body);
    const config = readConfig(paths.dataDir);
    writeConfig(paths.dataDir, { ...config, server: { ...config.server, ...body } });
    return status();
  });

  app.post('/api/server/shutdown', async (_request, reply) => {
    if (!canStop) {
      throw new ApiError(409, 'SERVER_STOP_UNAVAILABLE', 'This server cannot stop itself.');
    }
    reply.raw.once('finish', () => lifecycle.requestStop());
    return reply.code(202).send({ stopping: true });
  });

  app.get(SERVER_EVENTS_URL, (request, reply) => {
    // Only our own pages may hold a connection: another site must not keep the server alive.
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      throw new ApiError(403, 'FORBIDDEN_ORIGIN', 'Origin not allowed.');
    }
    if (lifecycle.stopping) {
      throw new ApiError(503, 'SERVER_STOPPING', 'The server is stopping.');
    }
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      // Ending the stream must free the socket, or closing the server would wait for it.
      Connection: 'close',
      'X-Content-Type-Options': 'nosniff',
    });
    stream.write('retry: 2000\n\nevent: ready\ndata: {}\n\n');
    const heartbeat = setInterval(() => stream.write(':\n\n'), HEARTBEAT_MS);
    const disconnect = lifecycle.connect({
      stopping: () => stream.write('event: stopping\ndata: {}\n\n'),
      end: () => stream.end(),
    });
    const windows = hub.connect({
      send: (message) => stream.write(`event: automation\ndata: ${JSON.stringify(message)}\n\n`),
    });
    stream.once('close', () => {
      clearInterval(heartbeat);
      disconnect();
      windows.disconnect();
    });
  });
}
