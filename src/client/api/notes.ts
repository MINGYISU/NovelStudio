import { useQuery } from '@tanstack/react-query';
import {
  noteHistoryResponseSchema,
  noteListResponseSchema,
  noteResponseSchema,
  noteWriteResponseSchema,
  type CreateNoteBody,
  type Note,
  type NoteRevision,
  type NoteWriteResponse,
  type TransferNotesBody,
} from '../../shared/schemas/note.ts';
import { SaveError } from '../features/editor/autosave.ts';
import { apiErrorMessage } from '../i18n/index.ts';
import { ApiRequestError, apiRequest } from './http.ts';

export const notesKey = (nodeId: string) => ['notes', nodeId] as const;
export const noteHistoryKey = (noteId: string) => ['note-history', noteId] as const;

/** The notes of one section, deleted ones included. */
export function useNotes(nodeId: string) {
  return useQuery({
    queryKey: notesKey(nodeId),
    retry: false,
    queryFn: async ({ signal }): Promise<Note[]> =>
      noteListResponseSchema.parse(await apiRequest(`/api/nodes/${nodeId}/notes`, { signal }))
        .notes,
  });
}

export function useNoteHistory(noteId: string) {
  return useQuery({
    queryKey: noteHistoryKey(noteId),
    gcTime: 0,
    queryFn: async ({ signal }): Promise<NoteRevision[]> =>
      noteHistoryResponseSchema.parse(await apiRequest(`/api/notes/${noteId}/history`, { signal }))
        .revisions,
  });
}

/** A note write that saves the section too; a stale section stops the saver like a normal save. */
async function anchorWrite(url: string, json: unknown): Promise<NoteWriteResponse> {
  try {
    return noteWriteResponseSchema.parse(await apiRequest(url, { method: 'POST', json }));
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === 'STALE_REVISION')
      throw new SaveError('stale', apiErrorMessage(error));
    throw error;
  }
}

export const createNote = (nodeId: string, body: CreateNoteBody) =>
  anchorWrite(`/api/nodes/${nodeId}/notes`, body);

export const deleteNote = (
  noteId: string,
  body: Omit<CreateNoteBody, 'noteId' | 'body'> & { noteRev: number },
) => anchorWrite(`/api/notes/${noteId}/delete`, body);

export const reattachNote = (
  noteId: string,
  body: Omit<CreateNoteBody, 'noteId' | 'body'> & { noteRev: number },
) => anchorWrite(`/api/notes/${noteId}/reattach`, body);

export async function updateNote(noteId: string, body: string, noteRev: number): Promise<Note> {
  return noteResponseSchema.parse(
    await apiRequest(`/api/notes/${noteId}`, { method: 'PATCH', json: { body, noteRev } }),
  ).note;
}

export async function restoreNoteRevision(
  noteId: string,
  revisionId: string,
  noteRev: number,
): Promise<Note> {
  return noteResponseSchema.parse(
    await apiRequest(`/api/notes/${noteId}/history/${revisionId}/restore`, {
      method: 'POST',
      json: { noteRev },
    }),
  ).note;
}

export async function transferNotes(nodeId: string, body: TransferNotesBody): Promise<Note[]> {
  return noteListResponseSchema.parse(
    await apiRequest(`/api/nodes/${nodeId}/notes/transfer`, { method: 'POST', json: body }),
  ).notes;
}
