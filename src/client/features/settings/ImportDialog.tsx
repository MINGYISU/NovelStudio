import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  chooseFolder,
  useColdBackupSettings,
  useImportColdBackup,
  useImportColdBackupFolder,
} from '../../api/cold-backup.ts';
import { ApiRequestError } from '../../api/http.ts';
import { Button, Dialog, Field, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, useT } from '../../i18n/index.ts';
import styles from './settings.module.css';

type Mode = 'folder' | 'file';

/**
 * Import a cold backup as a new book (IMP-01, COLD-07): a backup folder on this computer (the
 * current format) or an older single `.novelstudio.json` file, which is uploaded.
 */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const settings = useColdBackupSettings();
  const importFile = useImportColdBackup();
  const importFolder = useImportColdBackupFolder();
  const [mode, setMode] = useState<Mode>('folder');
  const [folder, setFolder] = useState('');
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [checksum, setChecksum] = useState<File | null>(null);

  const active = mode === 'folder' ? importFolder : importFile;
  const mismatch =
    active.error instanceof ApiRequestError && active.error.code === 'CHECKSUM_MISMATCH';
  const result = importFolder.data ?? importFile.data;
  const ready = mode === 'folder' ? folder.trim() !== '' : file !== null;

  // "Import anyway" answers the problem of the backup that was checked. Choosing another backup
  // clears that answer, so the override is never applied to a backup nobody saw the warning for.
  const forget = () => {
    importFolder.reset();
    importFile.reset();
  };

  const run = (ignoreChecksum: boolean) => {
    if (mode === 'folder') importFolder.mutate({ path: folder, ignoreChecksum });
    else if (file) importFile.mutate({ file, checksum, ignoreChecksum });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(false);
  };
  const pick = async () => {
    setPickerError(null);
    try {
      const picked = await chooseFolder();
      if (picked) {
        setFolder(picked);
        forget();
      }
    } catch (err) {
      setPickerError(apiErrorMessage(err));
    }
  };
  const switchMode = (next: Mode) => {
    setMode(next);
    forget();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('settings.import.title')}
      description={t('settings.import.description')}
    >
      <form onSubmit={submit}>
        <fieldset className={styles.choice} disabled={active.isPending || result !== undefined}>
          <label>
            <input
              type="radio"
              name="import-mode"
              checked={mode === 'folder'}
              onChange={() => switchMode('folder')}
            />{' '}
            {t('settings.import.modeFolder')}
          </label>
          <label>
            <input
              type="radio"
              name="import-mode"
              checked={mode === 'file'}
              onChange={() => switchMode('file')}
            />{' '}
            {t('settings.import.modeFile')}
          </label>
        </fieldset>
        {mode === 'folder' ? (
          <Field label={t('settings.import.folderLabel')}>
            <div className={styles.row}>
              <input
                className={uiStyles.input}
                value={folder}
                onChange={(e) => {
                  setFolder(e.target.value);
                  forget();
                }}
                placeholder={t('settings.import.folderPlaceholder')}
                aria-label={t('settings.import.folderLabel')}
              />
              {settings.data?.pickerSupported ? (
                <Button onClick={() => void pick()}>{t('settings.import.choose')}</Button>
              ) : null}
            </div>
          </Field>
        ) : (
          <>
            <Field label={t('settings.import.fileLabel')}>
              <input
                className={uiStyles.input}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  forget();
                }}
                aria-label={t('settings.import.fileAria')}
              />
            </Field>
            <Field label={t('settings.import.checksumLabel')}>
              <input
                className={uiStyles.input}
                type="file"
                accept=".sha256"
                onChange={(e) => {
                  setChecksum(e.target.files?.[0] ?? null);
                  forget();
                }}
                aria-label={t('settings.import.checksumAria')}
              />
            </Field>
          </>
        )}
        <FormError message={pickerError} />
        <FormError message={active.error ? apiErrorMessage(active.error) : null} />
        {result ? (
          <div role="status">
            <p className={styles.ok}>
              {t('settings.import.imported', { title: result.book.title })}
            </p>
            {result.remapped ? (
              <p className={styles.hint}>{t('settings.import.remapped')}</p>
            ) : null}
            {result.checksumOverridden ? (
              <p className={styles.warning}>{t('settings.import.checksumOverridden')}</p>
            ) : null}
            {result.warnings.map((w) => (
              <p key={w} className={styles.warning}>
                {w}
              </p>
            ))}
          </div>
        ) : null}
        <div className={uiStyles.actions}>
          <Button onClick={onClose}>{result ? t('common.close') : t('common.cancel')}</Button>
          {result ? (
            <Button
              variant="primary"
              onClick={() => navigate(`/book/${result.book.id}/manuscript`)}
            >
              {t('settings.import.openBook')}
            </Button>
          ) : mismatch ? (
            <Button variant="danger" onClick={() => run(true)} disabled={active.isPending}>
              {t('settings.import.anyway')}
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={!ready || active.isPending}>
              {active.isPending ? t('settings.import.importing') : t('common.import')}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
