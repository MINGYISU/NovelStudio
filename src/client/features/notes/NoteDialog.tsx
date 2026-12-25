import { useState } from 'react';
import { codePointLength, NOTE_BODY_MAX, NOTE_EXCERPT_MAX } from '../../../shared/author-notes.ts';
import { Button, Dialog, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, useT } from '../../i18n/index.ts';
import { copyText } from '../editor/clipboard.ts';
import { draftKey, useNoteDrafts } from './note-drafts.ts';
import styles from './notes.module.css';

interface NoteDialogProps {
  nodeId: string;
  /** The selected passage. */
  passage: string;
  onSave: (body: string) => Promise<void>;
  onClose: () => void;
}

/** A new note (NOTE-01). The text is kept as a draft until it is saved or cancelled. */
export function NoteDialog({ nodeId, passage, onSave, onClose }: NoteDialogProps) {
  const t = useT();
  const key = draftKey(nodeId, null);
  const [body, setBody] = useState(() => useNoteDrafts.getState().drafts[key]?.body ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const tooLong = codePointLength(body) > NOTE_BODY_MAX;

  const change = (next: string) => {
    setBody(next);
    useNoteDrafts.getState().put({ nodeId, noteId: null, body: next, base: '', noteRev: 0 });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(body);
      useNoteDrafts.getState().discard(key);
      onClose();
    } catch (err) {
      setError(t('notes.save.failed', { reason: apiErrorMessage(err) }));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      // Escape or a click outside keeps the draft; only Cancel throws it away.
      onOpenChange={(open) => !open && !saving && onClose()}
      title={t('notes.new.title')}
    >
      <blockquote className={styles.passage}>
        {Array.from(passage).slice(0, NOTE_EXCERPT_MAX).join('')}
      </blockquote>
      <textarea
        className={uiStyles.input}
        rows={6}
        aria-label={t('notes.body.label')}
        value={body}
        autoFocus
        disabled={saving}
        onChange={(e) => change(e.target.value)}
      />
      <FormError message={tooLong ? t('notes.body.tooLong') : error} />
      <div className={styles.actions}>
        {error ? (
          <Button
            onClick={() =>
              void copyText(body).then(
                () => setCopied(t('editor.copy.done')),
                (err: Error) => setCopied(t('editor.copy.failed', { reason: err.message })),
              )
            }
          >
            {t('notes.draft.copy')}
          </Button>
        ) : null}
        {copied ? <span role="status">{copied}</span> : null}
        <Button
          disabled={saving}
          onClick={() => {
            useNoteDrafts.getState().discard(key);
            onClose();
          }}
        >
          {t('common.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={saving || tooLong || body.trim() === ''}
          onClick={() => void save()}
        >
          {saving ? t('editor.status.saving') : t('common.save')}
        </Button>
      </div>
    </Dialog>
  );
}
