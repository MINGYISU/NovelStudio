import { useState, type FormEvent } from 'react';
import {
  chooseFolder,
  useSaveColdBackupSettings,
  validateLocation,
} from '../../api/cold-backup.ts';
import { Button, Field, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, formatDateTime, useT } from '../../i18n/index.ts';
import type {
  ColdBackupSettingsResponse,
  ValidateLocationResponse,
} from '../../../shared/schemas/cold-backup-settings.ts';
import styles from './settings.module.css';

/** Cold backup options (COLD-01, COLD-06, COLD-11): where backups go, retention and reminders. */
export function BackupOptions({ data }: { data: ColdBackupSettingsResponse }) {
  const t = useT();
  const save = useSaveColdBackupSettings();
  const [dir, setDir] = useState(data.settings.dir ?? '');
  const [keepOn, setKeepOn] = useState(data.settings.keepNewestPerBook !== null);
  const [keepN, setKeepN] = useState(data.settings.keepNewestPerBook ?? 5);
  const [snapshots, setSnapshots] = useState(data.settings.includeSnapshots);
  const [days, setDays] = useState(data.settings.reminderDays);
  const [autoDaily, setAutoDaily] = useState(data.settings.autoDaily);
  const [validation, setValidation] = useState<ValidateLocationResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const check = async () => {
    setMessage(null);
    try {
      setValidation(await validateLocation(dir.trim()));
    } catch (err) {
      setValidation(null);
      setMessage(apiErrorMessage(err));
    }
  };

  const pick = async () => {
    setMessage(null);
    try {
      const picked = await chooseFolder();
      if (picked) {
        setDir(picked);
        setValidation(null);
      }
    } catch (err) {
      setMessage(apiErrorMessage(err));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setMessage(null);
    save.mutate(
      {
        dir: dir.trim() === '' ? null : dir.trim(),
        keepNewestPerBook: keepOn ? keepN : null,
        includeSnapshots: snapshots,
        reminderDays: days,
        autoDaily,
      },
      { onSuccess: () => setMessage(t('settings.cold.saved')) },
    );
  };

  return (
    <section className={styles.section} aria-labelledby="cold-heading">
      <h2 id="cold-heading">{t('settings.cold.title')}</h2>
      <p className={styles.hint}>{t('settings.cold.intro')}</p>
      <form onSubmit={submit}>
        <Field label={t('settings.cold.folderLabel')}>
          <div className={styles.row}>
            <input
              className={uiStyles.input}
              value={dir}
              onChange={(e) => {
                setDir(e.target.value);
                setValidation(null);
              }}
              placeholder={t('settings.cold.folderPlaceholder')}
              aria-label={t('settings.cold.folderLabel')}
            />
            <Button onClick={() => void check()} disabled={dir.trim() === ''}>
              {t('settings.cold.validate')}
            </Button>
            {data.pickerSupported ? (
              <Button onClick={() => void pick()}>{t('settings.cold.choose')}</Button>
            ) : null}
          </div>
        </Field>
        {validation ? (
          <p className={validation.ok ? styles.ok : styles.warning} role="status">
            {validation.message}
          </p>
        ) : null}
        <label className={styles.check}>
          <input type="checkbox" checked={keepOn} onChange={(e) => setKeepOn(e.target.checked)} />{' '}
          {t('settings.cold.keepBefore')}
          <input
            className={uiStyles.input}
            type="number"
            min={1}
            max={1000}
            value={keepN}
            disabled={!keepOn}
            onChange={(e) => setKeepN(Number(e.target.value))}
            aria-label={t('settings.cold.keepAria')}
            style={{ width: '5rem' }}
          />
          {t('settings.cold.keepAfter')}
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={snapshots}
            onChange={(e) => setSnapshots(e.target.checked)}
          />{' '}
          {t('settings.cold.includeSnapshots')}
        </label>
        <label className={styles.check}>
          {t('settings.cold.remindBefore')}
          <input
            className={uiStyles.input}
            type="number"
            min={1}
            max={365}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            aria-label={t('settings.cold.remindAria')}
            style={{ width: '5rem' }}
          />
          {t('settings.cold.remindAfter')}
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={autoDaily}
            onChange={(e) => setAutoDaily(e.target.checked)}
          />{' '}
          {t('settings.cold.autoDaily')}
        </label>
        {data.autoDailyLast?.ok ? (
          <p className={styles.hint} role="status">
            {t('settings.cold.autoLast', {
              time: formatDateTime(data.autoDailyLast.at),
              message: data.autoDailyLast.message,
            })}
          </p>
        ) : null}
        <FormError message={save.error ? apiErrorMessage(save.error) : null} />
        {message ? (
          <p className={styles.hint} role="status">
            {message}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {t('settings.cold.save')}
        </Button>
      </form>
    </section>
  );
}
