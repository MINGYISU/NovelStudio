import { useColdBackupSettings } from '../../api/cold-backup.ts';
import { apiErrorMessage, formatDateTime, useT, type MessageKey } from '../../i18n/index.ts';
import { BackupOptions } from './BackupOptions.tsx';
import { BookBackups } from './BookBackups.tsx';
import { HotBackupNotices, HotBackupsSection } from './HotBackupsSection.tsx';
import { panelProps, TabList } from './TabList.tsx';
import styles from './settings.module.css';

const BACKUP_VIEWS = ['books', 'copies', 'options'] as const;
export type BackupView = (typeof BACKUP_VIEWS)[number];

const LABELS: Record<BackupView, MessageKey> = {
  books: 'settings.backups.view.books',
  copies: 'settings.backups.view.copies',
  options: 'settings.backups.view.options',
};

export function parseBackupView(value: string | null): BackupView {
  return BACKUP_VIEWS.find((view) => view === value) ?? 'books';
}

/** Everything about backups in three parts, one at a time; warnings stay above all of them. */
export function BackupsSection({
  view,
  onView,
}: {
  view: BackupView;
  onView: (view: BackupView) => void;
}) {
  const t = useT();
  const settings = useColdBackupSettings();
  const auto = settings.data?.autoDailyLast;
  const panel = (name: BackupView) => panelProps('backups', name, view);

  return (
    <>
      <HotBackupNotices />
      {auto && !auto.ok ? (
        <p className={styles.banner} role="alert">
          {t('settings.cold.autoLast', {
            time: formatDateTime(auto.at),
            message: auto.message,
          })}
        </p>
      ) : null}
      <TabList
        prefix="backups"
        label={t('settings.backups.viewsAria')}
        items={BACKUP_VIEWS.map((value) => ({ value, label: t(LABELS[value]) }))}
        selected={view}
        onSelect={onView}
        orientation="horizontal"
        className={styles.subTabs}
        itemClassName={styles.subTab}
      />
      {settings.isPending && view !== 'copies' ? (
        <p className={styles.hint}>{t('common.loading')}</p>
      ) : null}
      {settings.error && view !== 'copies' ? (
        <p className={styles.warning} role="alert">
          {apiErrorMessage(settings.error)}
        </p>
      ) : null}
      <div {...panel('books')}>
        {settings.data ? (
          <BookBackups data={settings.data} onSetFolder={() => onView('options')} />
        ) : null}
      </div>
      <div {...panel('copies')}>
        <HotBackupsSection />
      </div>
      <div {...panel('options')}>
        {settings.data ? <BackupOptions data={settings.data} /> : null}
      </div>
    </>
  );
}
