import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizeContent } from '../../shared/content-normalize.ts';
import {
  anchorNoteBodySchema,
  createNoteBodySchema,
  restoreRevisionBodySchema,
  transferNotesBodySchema,
  updateNoteBodySchema,
} from '../../shared/schemas/note.ts';
import { parseOrThrow } from '../errors.ts';
import type { NoteService } from '../services/notes.ts';

const idParams = z.object({ id: z.uuid() });
const revisionParams = z.object({ id: z.uuid(), revisionId: z.uuid() });

/** Content is normalized before validation, exactly as for a normal save (ED-02). */
function normalized(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'content' in body
    ? { ...body, content: normalizeContent(body.content) }
    : body;
}

export function registerNoteRoutes(app: FastifyInstance, notes: NoteService): void {
  app.get('/api/nodes/:id/notes', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return { notes: notes.list(id) };
  });

  app.post('/api/nodes/:id/notes', async (request, reply) => {
    const { id } = parseOrThrow(idParams, request.params);
    const result = notes.create(id, parseOrThrow(createNoteBodySchema, normalized(request.body)));
    return reply.code(201).send(result);
  });

  app.post('/api/nodes/:id/notes/transfer', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return { notes: notes.transfer(id, parseOrThrow(transferNotesBodySchema, request.body)) };
  });

  app.patch('/api/notes/:id', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return { note: notes.update(id, parseOrThrow(updateNoteBodySchema, request.body)) };
  });

  app.post('/api/notes/:id/delete', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return notes.remove(id, parseOrThrow(anchorNoteBodySchema, normalized(request.body)));
  });

  app.post('/api/notes/:id/reattach', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return notes.reattach(id, parseOrThrow(anchorNoteBodySchema, normalized(request.body)));
  });

  app.get('/api/notes/:id/history', async (request) => {
    const { id } = parseOrThrow(idParams, request.params);
    return { revisions: notes.history(id) };
  });

  app.post('/api/notes/:id/history/:revisionId/restore', async (request) => {
    const { id, revisionId } = parseOrThrow(revisionParams, request.params);
    const { noteRev } = parseOrThrow(restoreRevisionBodySchema, request.body);
    return { note: notes.restoreRevision(id, revisionId, noteRev) };
  });
}
