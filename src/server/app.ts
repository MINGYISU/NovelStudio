import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { readConfig, type DataPaths } from './config.ts';
import type { Db } from './db/connection.ts';
import { ApiError } from './errors.ts';
import { getSchemaVersion } from './db/migrate.ts';
import { registerAssetRoutes } from './routes/assets.ts';
import { registerAutomationRoutes } from './routes/automation.ts';
import { registerBookRoutes } from './routes/books.ts';
import { registerColdBackupRoutes } from './routes/cold-backup.ts';
import { registerCodexRoutes } from './routes/codex.ts';
import { registerContentRoutes } from './routes/content.ts';
import { registerExportRoutes } from './routes/export.ts';
import { registerHotBackupRoutes } from './routes/hot-backups.ts';
import { registerImportTextRoutes } from './routes/import-text.ts';
import { registerSearchRoutes } from './routes/search.ts';
import { registerForeshadowRoutes } from './routes/foreshadows.ts';
import { registerMapRoutes } from './routes/maps.ts';
import { registerNodeRoutes } from './routes/nodes.ts';
import { registerNoteRoutes } from './routes/notes.ts';
import { registerServerRoutes, SERVER_EVENTS_URL } from './routes/server.ts';
import { registerWindowRoutes } from './routes/windows.ts';
import { registerSecurity } from './security.ts';
import { AutomationReadService } from './services/automation-read.ts';
import { AutomationWriteService } from './services/automation-write.ts';
import { CodexService } from './services/codex.ts';
import { ForeshadowService } from './services/foreshadows.ts';
import { MapService } from './services/maps.ts';
import { NoteService } from './services/notes.ts';
import { ColdBackupService } from './services/cold-backup.ts';
import { ContentService } from './services/content.ts';
import { chooseFolderWithOsascript, type FolderPicker } from './services/folder-picker.ts';
import { LibraryService } from './services/library.ts';
import { ManuscriptService } from './services/manuscript.ts';
import { SearchReplaceService } from './services/search-replace.ts';
import { ServerLifecycle } from './services/server-lifecycle.ts';
import { SnapshotService } from './services/snapshots.ts';
import { WindowControlService } from './services/window-control.ts';
import { WindowHub, type WindowHubOptions } from './services/window-hub.ts';

export const JSON_BODY_LIMIT = 25 * 1024 * 1024;
export const LISTEN_HOST = '127.0.0.1';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by a request that is not a read by its method but changed nothing (a preview). */
    changedNothing: boolean;
  }
  interface FastifyInstance {
    /** The connected windows; present when the app has a database. */
    windowHub?: WindowHub;
  }
}

export interface AppOptions {
  port: number;
  production: boolean;
  db?: Db;
  /** Data directory layout; library routes are registered only when both db and paths are given. */
  paths?: DataPaths;
  /** Directory with the built client; served only when it exists. */
  clientDir?: string;
  extraOriginPorts?: number[];
  logger?: boolean;
  /** Called after every successful write request, so the hourly hot backup knows something changed. */
  onWrite?: () => void;
  /** Ends the process (SRV-02). Without it the interface cannot stop the server. */
  stopServer?: () => void;
  /** Test overrides for how long a write waits for open windows. */
  windowHub?: WindowHubOptions;
  /** Test overrides for how long stopping waits. */
  idleStopMs?: number;
  drainMs?: number;
  /** Replaces the macOS folder picker (tests). */
  pickFolder?: FolderPicker;
  /** Test overrides for the cold backup location policy. */
  repoRoot?: string;
  homedir?: string;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: JSON_BODY_LIMIT });

  registerSecurity(app, {
    port: options.port,
    extraOriginPorts: options.production ? [] : options.extraOriginPorts,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.message } });
    }
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number((error as { statusCode: unknown }).statusCode)
        : 500;
    const status = statusCode >= 400 && statusCode < 600 ? statusCode : 500;
    if (status >= 500) app.log.error(error);
    reply.code(status).send({
      error: {
        code: status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
        message: status >= 500 ? 'Internal server error.' : String((error as Error).message),
      },
    });
  });

  app.decorateRequest('changedNothing', false);
  if (options.onWrite) {
    const onWrite = options.onWrite;
    app.addHook('onResponse', async (request, reply) => {
      const read = request.method === 'GET' || request.method === 'HEAD';
      if (!read && !request.changedNothing && reply.statusCode < 400) onWrite();
    });
  }

  app.get('/api/health', async () => ({
    status: 'ok',
    app: 'novelstudio',
    mode: options.production ? 'production' : 'development',
    schemaVersion: options.db ? getSchemaVersion(options.db) : null,
  }));

  if (options.db && options.paths) {
    const paths = options.paths;
    const lifecycle = new ServerLifecycle({
      stop: options.stopServer ?? (() => {}),
      stopWhenClosed: () =>
        options.stopServer !== undefined && readConfig(paths.dataDir).server.stopWhenClosed,
      idleMs: options.idleStopMs,
      drainMs: options.drainMs,
    });
    // Requests still being handled hold back a stop; the event stream is not one of them.
    app.addHook('preHandler', async (request) => {
      if (request.routeOptions.url !== SERVER_EVENTS_URL) lifecycle.begin(request);
    });
    app.addHook('onSend', async (request) => {
      lifecycle.finish(request);
    });
    app.addHook('preClose', async () => lifecycle.dispose());
    const hub = new WindowHub(options.windowHub);
    app.decorate('windowHub', hub);
    registerServerRoutes(app, {
      db: options.db,
      paths,
      lifecycle,
      hub,
      mode: options.production ? 'production' : 'development',
      port: options.port,
      canStop: options.stopServer !== undefined,
    });

    const library = new LibraryService(options.db, options.paths);
    registerBookRoutes(app, options.db, library);
    registerAssetRoutes(app, options.db, options.paths, library);
    const manuscript = new ManuscriptService(options.db, library);
    registerNodeRoutes(app, manuscript);
    const codex = new CodexService(options.db, library);
    registerCodexRoutes(app, codex);
    registerMapRoutes(app, new MapService(options.db, library));
    registerForeshadowRoutes(app, new ForeshadowService(options.db, library));
    const snapshots = new SnapshotService(options.db, library);
    const content = new ContentService(options.db, library, snapshots);
    registerContentRoutes(app, content, snapshots);
    registerNoteRoutes(app, new NoteService(options.db, library, content));
    registerSearchRoutes(app, new SearchReplaceService(options.db, library, snapshots));
    registerExportRoutes(app, options.db, library);
    registerImportTextRoutes(app, options.db);
    registerHotBackupRoutes(app, options.db, options.paths);
    const coldBackup = new ColdBackupService({
      db: options.db,
      paths: options.paths,
      repoRoot: options.repoRoot,
      homedir: options.homedir,
    });
    registerColdBackupRoutes(app, {
      db: options.db,
      paths: options.paths,
      service: coldBackup,
      pickFolder: options.pickFolder ?? chooseFolderWithOsascript,
    });
    const read = new AutomationReadService(options.db, library);
    const write = new AutomationWriteService({
      db: options.db,
      paths: options.paths,
      library,
      manuscript,
      codex,
      snapshots,
      coldBackup,
      read,
      hub,
      isStopping: () => lifecycle.stopping,
    });
    registerAutomationRoutes(app, { read, write, hub });
    const control = new WindowControlService({
      library,
      read,
      hub,
      isStopping: () => lifecycle.stopping,
    });
    registerWindowRoutes(app, { control, hub });
  }

  const indexFile = options.clientDir ? path.join(options.clientDir, 'index.html') : null;
  if (options.clientDir && indexFile && fs.existsSync(indexFile)) {
    await app.register(fastifyStatic, { root: options.clientDir });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    });
  } else {
    app.setNotFoundHandler((_request, reply) =>
      reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } }),
    );
  }

  return app;
}
