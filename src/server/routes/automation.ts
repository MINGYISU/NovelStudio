import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { guardReplySchema } from '../../shared/schemas/automation.ts';
import {
  cliBackupSchema,
  cliCreateBookSchema,
  cliCreateEntrySchema,
  cliCreateSectionSchema,
  cliEditEntrySchema,
  cliEditSchema,
  cliMoveSchema,
  cliRenameSchema,
  cliSearchSchema,
  cliTrashSchema,
} from '../../shared/schemas/cli.ts';
import { parseOrThrow } from '../errors.ts';
import type { AutomationReadService } from '../services/automation-read.ts';
import type { AutomationWriteService } from '../services/automation-write.ts';
import type { WindowHub } from '../services/window-hub.ts';

const idParams = z.object({ id: z.uuid() });
const foreshadowQuery = z.object({ unresolved: z.enum(['0', '1']).default('0') });

/** The routes the command line uses, and the one open windows answer on (CLI-01..04, CLI-07). */
export function registerAutomationRoutes(
  app: FastifyInstance,
  deps: { read: AutomationReadService; write: AutomationWriteService; hub: WindowHub },
): void {
  const { read, write, hub } = deps;
  const id = (request: FastifyRequest) => parseOrThrow(idParams, request.params).id;

  /** A preview changes nothing, so it must not count as something to back up. */
  const written = <T extends { applied: boolean }>(request: FastifyRequest, result: T): T => {
    request.changedNothing = !result.applied;
    return result;
  };

  app.get('/api/cli/books', async () => read.books());
  app.get('/api/cli/books/:id/tree', async (request) => read.tree(id(request)));
  app.get('/api/cli/sections/:id', async (request) => read.section(id(request)));
  app.get('/api/cli/books/:id/codex', async (request) => read.codex(id(request)));
  app.get('/api/cli/books/:id/maps', async (request) => read.maps(id(request)));
  app.get('/api/cli/books/:id/foreshadows', async (request) => {
    const { unresolved } = parseOrThrow(foreshadowQuery, request.query);
    return read.foreshadows(id(request), unresolved === '1');
  });
  app.post('/api/cli/books/:id/search', async (request) => {
    const { query, caseSensitive } = parseOrThrow(cliSearchSchema, request.body);
    request.changedNothing = true;
    return read.search(id(request), query, caseSensitive);
  });

  app.post('/api/cli/books', async (request) =>
    written(request, await write.createBook(parseOrThrow(cliCreateBookSchema, request.body))),
  );
  app.post('/api/cli/books/:id/sections', async (request) => {
    const body = parseOrThrow(cliCreateSectionSchema, request.body);
    return written(request, await write.createSection(id(request), body));
  });
  app.post('/api/cli/sections/:id/rename', async (request) => {
    const body = parseOrThrow(cliRenameSchema, request.body);
    return written(request, await write.rename(id(request), body));
  });
  app.post('/api/cli/sections/:id/move', async (request) => {
    const body = parseOrThrow(cliMoveSchema, request.body);
    return written(request, await write.move(id(request), body));
  });
  app.post('/api/cli/sections/:id/edit', async (request) => {
    const body = parseOrThrow(cliEditSchema, request.body);
    return written(request, await write.edit(id(request), body));
  });
  app.post('/api/cli/sections/:id/trash', async (request) => {
    const body = parseOrThrow(cliTrashSchema, request.body);
    return written(request, await write.trash(id(request), body));
  });
  app.post('/api/cli/books/:id/codex/entries', async (request) => {
    const body = parseOrThrow(cliCreateEntrySchema, request.body);
    return written(request, await write.createEntry(id(request), body));
  });
  app.post('/api/cli/codex/:id/edit', async (request) => {
    const body = parseOrThrow(cliEditEntrySchema, request.body);
    return written(request, await write.editEntry(id(request), body));
  });
  app.post('/api/cli/books/:id/backup', async (request) => {
    const { apply } = parseOrThrow(cliBackupSchema, request.body);
    return written(request, await write.backup(id(request), apply));
  });

  app.post('/api/server/automation/replies', async (request, reply) => {
    request.changedNothing = true;
    hub.reply(parseOrThrow(guardReplySchema, request.body));
    return reply.code(204).send();
  });
}
