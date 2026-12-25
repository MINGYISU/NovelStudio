import { useState } from 'react';
import { useBooks } from '../../api/books.ts';
import { useVerifyBackups } from '../../api/cold-backup.ts';
import { Button, Field, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, formatDateTime, useT } from '../../i18n/index.ts';
import { isBackupOverdue } from '../../../shared/cold-backup.ts';
import type {
  ColdBackupSettingsResponse,
  VerifyResult,
} from '../../../shared/schemas/cold-backup-settings.ts';
import { ExportDialog, type ExportScope } from './ExportDialog.tsx';
import { useListLimit } from './ListLimit.tsx';
import styles from './settings.module.css';

function VerifyResults({ results }: { results: (VerifyResult & { bookId: string })[] }) {
  const t = useT();
  const problems = results.filter((r) => !r.ok);
  // Problems first, so a short list never hides one.
  const list = useListLimit([...problems, ...results.filter((r) => r.ok)]);
  return (
    <div role="group" aria-label={t('settings.backups.resultsAria')}>
      <p className={problems.length ? styles.warning : styles.ok} role="status">
        {results.length === 0
          ? t('settings.backups.noneYet')
          : t('settings.backups.summary', { total: results.length, problems: problems.length })}
      </p>
      <ul className={styles.results}>
        {list.shown.map((r) => (
          <li key={r.bookId}>
            <span className={r.ok ? styles.ok : styles.warning}>
              {r.ok ? t('settings.backups.ok') : t('settings.backups.problem')}
            </span>{' '}
            <span className={styles.path}>{r.file}</span>
            {r.problems.map((p) => (
              <div key={p} className={styles.warning}>
                {p}
              </div>
            ))}
          </li>
        ))}
      </ul>
      {list.footer}
    </div>
  );
}

/** Cold backups book by book (COLD-10): pick one to see it; the count says how many are due. */
export function BookBackups({
  data,
  onSetFolder,
}: {
  data: ColdBackupSettingsResponse;
  onSetFolder: () => void;
}) {
  const t = useT();
  const books = useBooks({ sort: 'title', trashed: false });
  const verify = useVerifyBackups();
  const [picked, setPicked] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportScope | null>(null);

  const now = new Date();
  const list = books.data ?? [];
  const due = new Set(
    list
      .filter((b) => isBackupOverdue(data.last[b.id]?.at, now, data.settings.reminderDays))
      .map((b) => b.id),
  );
  // Chosen once, so backing the book up does not move the choice to another one.
  const first = list.find((b) => due.has(b.id)) ?? list[0];
  if (picked === null && first) setPicked(first.id);
  const book = list.find((b) => b.id === picked) ?? first;
  const last = book ? data.last[book.id] : undefined;

  return (
    <section className={styles.section} aria-labelledby="backups-heading">
      <h2 id="backups-heading">{t('settings.backups.title')}</h2>
      {data.settings.dir === null ? (
        <div className={styles.banner}>
          <p>{t('settings.backups.noFolder')}</p>
          <Button onClick={onSetFolder}>{t('settings.backups.setFolder')}</Button>
        </div>
      ) : null}
      <p className={due.size ? styles.overdue : styles.hint} role="status">
        {t('settings.backups.due', { total: list.length, due: due.size })}
      </p>

      {book ? (
        <div className={styles.card}>
          <Field label={t('settings.backups.book')}>
            <select
              className={uiStyles.input}
              aria-label={t('settings.backups.book')}
              value={book.id}
              onChange={(e) => {
                setPicked(e.target.value);
                verify.reset();
              }}
            >
              {list.map((b) => (
                <option key={b.id} value={b.id}>
                  {due.has(b.id) ? t('settings.backups.optionDue', { title: b.title }) : b.title}
                </option>
              ))}
            </select>
          </Field>
          <dl className={styles.facts}>
            <dt>{t('settings.backups.lastCold')}</dt>
            <dd className={due.has(book.id) ? styles.overdue : undefined}>
              {last ? formatDateTime(last.at) : t('common.never')}
            </dd>
            {last ? (
              <>
                <dt>{t('settings.backups.folder')}</dt>
                <dd className={styles.path}>{last.file}</dd>
              </>
            ) : null}
          </dl>
          <div className={styles.row}>
            <Button
              variant="primary"
              onClick={() => setExporting({ kind: 'book', bookId: book.id, title: book.title })}
            >
              {t('settings.backups.exportOne')}
            </Button>
            <Button onClick={() => verify.mutate(book.id)} disabled={!last || verify.isPending}>
              {t('settings.backups.verifyOne')}
            </Button>
          </div>
        </div>
      ) : null}

      <div className={styles.row}>
        <Button onClick={() => setExporting({ kind: 'all' })}>
          {t('settings.backups.exportAll')}
        </Button>
        <Button onClick={() => verify.mutate(undefined)} disabled={verify.isPending}>
          {t('settings.backups.verify')}
        </Button>
      </div>
      <FormError message={verify.error ? apiErrorMessage(verify.error) : null} />
      {verify.data ? <VerifyResults results={verify.data} /> : null}
      {exporting ? <ExportDialog scope={exporting} onClose={() => setExporting(null)} /> : null}
    </section>
  );
}
