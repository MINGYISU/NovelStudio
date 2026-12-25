import { ArrowLeft } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useColdBackupSettings } from '../../api/cold-backup.ts';
import { apiErrorMessage, useT } from '../../i18n/index.ts';
import { AppearanceSection } from '../../features/settings/AppearanceSection.tsx';
import { ColdBackupSection } from '../../features/settings/ColdBackupSection.tsx';
import { HotBackupsSection } from '../../features/settings/HotBackupsSection.tsx';
import { LanguageSection } from '../../features/settings/LanguageSection.tsx';
import {
  panelId,
  parseCategory,
  SettingsNav,
  tabId,
  type SettingsCategory,
} from '../../features/settings/SettingsNav.tsx';
import libraryStyles from '../library/library.module.css';
import styles from '../../features/settings/settings.module.css';

/**
 * App-wide settings (WS-04): one category at a time. Every panel stays mounted, so edits to a
 * backup form that are not saved yet are still there when the writer comes back to it.
 */
export function SettingsPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const category = parseCategory(params.get('category'));
  const settings = useColdBackupSettings();

  const panel = (name: SettingsCategory) => ({
    role: 'tabpanel',
    id: panelId(name),
    'aria-labelledby': tabId(name),
    hidden: category !== name,
  });

  return (
    <main className={styles.page}>
      <header className={libraryStyles.header}>
        <Link className={libraryStyles.sort} to="/">
          <ArrowLeft size={16} /> {t('settings.page.library')}
        </Link>
        <h1 className={libraryStyles.heading}>{t('settings.page.title')}</h1>
      </header>
      <div className={styles.layout}>
        <SettingsNav
          selected={category}
          onSelect={(next) => setParams({ category: next }, { replace: true })}
        />
        <div className={styles.panels}>
          <div {...panel('language')}>
            <LanguageSection />
          </div>
          <div {...panel('appearance')}>
            <AppearanceSection />
          </div>
          <div {...panel('backups')}>
            {settings.isPending ? (
              <p className={libraryStyles.empty}>{t('common.loading')}</p>
            ) : null}
            {settings.error ? (
              <p className={`${libraryStyles.empty} ${libraryStyles.error}`} role="alert">
                {apiErrorMessage(settings.error)}
              </p>
            ) : null}
            {settings.data ? <ColdBackupSection data={settings.data} /> : null}
            <HotBackupsSection />
          </div>
        </div>
      </div>
    </main>
  );
}
