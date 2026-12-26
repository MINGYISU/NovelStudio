import type { FastifyInstance } from 'fastify';
import {
  actionRequestSchema,
  actionResultSchema,
  rollReplySchema,
} from '../../shared/schemas/window-control.ts';
import { parseOrThrow } from '../errors.ts';
import type { WindowControlService } from '../services/window-control.ts';
import type { WindowHub } from '../services/window-hub.ts';

/** Showing things in open windows (CLI-05, CLI-06). Nothing here changes stored data. */
export function registerWindowRoutes(
  app: FastifyInstance,
  deps: { control: WindowControlService; hub: WindowHub },
): void {
  const { control, hub } = deps;

  app.get('/api/cli/windows', async () => control.list());

  app.post('/api/cli/windows/actions', async (request) => {
    request.changedNothing = true;
    return control.act(parseOrThrow(actionRequestSchema, request.body));
  });

  app.post('/api/server/automation/windows', async (request, reply) => {
    request.changedNothing = true;
    hub.rolled(parseOrThrow(rollReplySchema, request.body));
    return reply.code(204).send();
  });

  app.post('/api/server/automation/results', async (request, reply) => {
    request.changedNothing = true;
    hub.acted(parseOrThrow(actionResultSchema, request.body));
    return reply.code(204).send();
  });
}
