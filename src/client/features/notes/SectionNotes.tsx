import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { codePointLength, NOTE_BODY_MAX } from '../../../shared/author-notes.ts';
import type { Note } from '../../../shared/schemas/note.ts';
import {
  noteHistoryKey,
  notesKey,
  restoreNoteRevision,
  updateNote,
  useNoteHistory,
  useNotes,
} from '../../api/notes.ts';
import { Button, Dialog, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, formatDateTime, useT } from '../../i18n/index.ts';
import { copyText } from '../editor/clipboard.ts';
import { useNoteBridge } from './note-bridge.ts';
import { draftKey, useNoteDrafts, type NoteDraft } from './note-drafts.ts';
import styles from './notes.module.css';

/**
 * NOTE-03: the section's private notes. Present ones in passage order, those whose passage is gone
 * separately, deleted ones folded away.
 */
export function SectionNotes({ nodeId }: { nodeId: string }) {
  const t = useT();
  const query = useNotes(nodeId);
  const bridge = useNoteBridge((s) => (s.editor?.nodeId === nodeId ? s.editor : null));
  const order = useNoteBridge((s) => s.order);
  const composing = useNoteBridge((s) => s.composing);
  const unsavedNew = useNoteDrafts((s) => s.drafts[draftKey(nodeId, null)]);

  const notes = query.data ?? [];
  const live = notes.filter((n) => n.deletedAt === null);
  // The open text decides what is present; the stored state is used until the editor is ready.
  const isPresent = (n: Note) => (bridge ? order.includes(n.id) : n.anchorState === 'present');
  const present = live.filter(isPresent).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const missing = live.filter((n) => !isPresent(n));
  const deleted = notes.filter((n) => n.deletedAt !== null);

  const list = (items: Note[], kind: 'present' | 'missing' | 'deleted') => (
    <ul className={styles.list}>
      {items.map((note) => (
        <NoteItem key={note.id} note={note} kind={kind} />
      ))}
    </ul>
  );

  return (
    <section className={styles.notes} aria-label={t('notes.heading')}>
      <h3 className={styles.heading}>{t('notes.heading')}</h3>
      {query.isError ? <FormError message={apiErrorMessage(query.error)} /> : null}
      {unsavedNew && !composing && unsavedNew.body.trim() !== '' ? (
        <UnsavedNew draft={unsavedNew} />
      ) : null}
      {query.data === undefined ? (
        query.isError ? null : (
          <p className={styles.empty}>{t('common.loading')}</p>
        )
      ) : present.length === 0 && missing.length === 0 ? (
        <p className={styles.empty}>{t('notes.none')}</p>
      ) : null}
      {present.length > 0 ? list(present, 'present') : null}
      {missing.length > 0 ? (
        <>
          <h4 className={styles.subheading}>{t('notes.missing.heading')}</h4>
          {list(missing, 'missing')}
        </>
      ) : null}
      {deleted.length > 0 ? (
        <details className={styles.deleted}>
          <summary>{t('notes.deleted.heading', { count: String(deleted.length) })}</summary>
          {list(deleted, 'deleted')}
        </details>
      ) : null}
    </section>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [status, setStatus] = useState<string | null>(null);
  return (
    <>
      <Button
        onClick={() =>
          void copyText(text).then(
            () => setStatus(t('editor.copy.done')),
            (err: Error) => setStatus(t('editor.copy.failed', { reason: err.message })),
          )
        }
      >
        {t('notes.draft.copy')}
      </Button>
      {status ? <span role="status">{status}</span> : null}
    </>
  );
}

function UnsavedNew({ draft }: { draft: NoteDraft }) {
  const t = useT();
  return (
    <div className={styles.item} data-testid="note-draft">
      <p className={styles.subheading}>{t('notes.draft.unsaved')}</p>
      <p className={styles.body}>{draft.body}</p>
      <div className={styles.actions}>
        <CopyButton text={draft.body} />
        <Button onClick={() => useNoteDrafts.getState().discard(draftKey(draft.nodeId, null))}>
          {t('notes.draft.discard')}
        </Button>
      </div>
    </div>
  );
}

function NoteItem({ note, kind }: { note: Note; kind: 'present' | 'missing' | 'deleted' }) {
  const t = useT();
  const bridge = useNoteBridge((s) => (s.editor?.nodeId === note.nodeId ? s.editor : null));
  const hasSelection = useNoteBridge((s) => s.hasSelection);
  const draft = useNoteDrafts((s) => s.drafts[note.id]);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = (action: Promise<void>) => {
    setBusy(true);
    void action.finally(() => setBusy(false));
  };

  return (
    <li className={styles.item} data-testid="note" data-state={kind}>
      {kind === 'present' ? (
        <button
          type="button"
          className={styles.jump}
          title={t('notes.jump')}
          onClick={() => bridge?.jumpTo(note.id)}
        >
          {note.excerpt}
        </button>
      ) : (
        <p className={styles.excerpt}>{note.excerpt}</p>
      )}
      {draft ? (
        <NoteEditForm note={note} draft={draft} />
      ) : (
        <>
          <p className={styles.body}>{note.body}</p>
          <div className={styles.actions}>
            {kind === 'missing' ? (
              <Button
                disabled={!bridge || !hasSelection || busy}
                // The text selection must survive the press.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => bridge && run(bridge.reattach(note))}
              >
                {t('notes.reattach')}
              </Button>
            ) : null}
            {kind !== 'deleted' ? (
              <>
                <Button
                  onClick={() =>
                    useNoteDrafts.getState().put({
                      nodeId: note.nodeId,
                      noteId: note.id,
                      body: note.body,
                      base: note.body,
                      noteRev: note.rev,
                    })
                  }
                >
                  {t('notes.edit')}
                </Button>
                <Button
                  disabled={!bridge || busy}
                  onClick={() => bridge && run(bridge.remove(note))}
                >
                  {t('common.delete')}
                </Button>
              </>
            ) : null}
            <Button onClick={() => setHistory(true)}>{t('notes.history')}</Button>
          </div>
        </>
      )}
      {history ? <NoteHistoryDialog note={note} onClose={() => setHistory(false)} /> : null}
    </li>
  );
}

function NoteEditForm({ note, draft }: { note: Note; draft: NoteDraft }) {
  const t = useT();
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooLong = codePointLength(draft.body) > NOTE_BODY_MAX;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await updateNote(note.id, draft.body, draft.noteRev);
      client.setQueryData<Note[]>(notesKey(note.nodeId), (notes) =>
        notes?.map((n) => (n.id === saved.id ? saved : n)),
      );
      useNoteDrafts.getState().discard(note.id);
    } catch (err) {
      setError(t('notes.save.failed', { reason: apiErrorMessage(err) }));
      void client.invalidateQueries({ queryKey: notesKey(note.nodeId) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <textarea
        className={uiStyles.input}
        rows={5}
        aria-label={t('notes.body.label')}
        value={draft.body}
        autoFocus
        disabled={saving}
        onChange={(e) => useNoteDrafts.getState().put({ ...draft, body: e.target.value })}
      />
      <FormError message={tooLong ? t('notes.body.tooLong') : error} />
      <div className={styles.actions}>
        {error ? <CopyButton text={draft.body} /> : null}
        <Button disabled={saving} onClick={() => useNoteDrafts.getState().discard(note.id)}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={saving || tooLong || draft.body.trim() === ''}
          onClick={() => void save()}
        >
          {t('common.save')}
        </Button>
      </div>
    </>
  );
}

function NoteHistoryDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const history = useNoteHistory(note.id);
  const [error, setError] = useState<string | null>(null);

  const restore = async (revisionId: string) => {
    setError(null);
    try {
      await restoreNoteRevision(note.id, revisionId, note.rev);
      void client.invalidateQueries({ queryKey: noteHistoryKey(note.id) });
      await client.invalidateQueries({ queryKey: notesKey(note.nodeId) });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      void client.invalidateQueries({ queryKey: notesKey(note.nodeId) });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t('notes.history.title')}>
      <FormError message={error ?? (history.isError ? apiErrorMessage(history.error) : null)} />
      {history.data?.length === 0 ? <p>{t('notes.history.empty')}</p> : null}
      <ul className={styles.list}>
        {history.data?.map((revision) => (
          <li key={revision.id} className={styles.item} data-testid="note-revision">
            <p className={styles.subheading}>{formatDateTime(revision.createdAt)}</p>
            <p className={styles.body}>{revision.body}</p>
            <Button onClick={() => void restore(revision.id)}>{t('notes.history.restore')}</Button>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Dialog>
  );
}
