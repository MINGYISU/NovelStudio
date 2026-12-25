import { ArrowLeft } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { HealthIndicator } from '../../components/HealthIndicator.tsx';
import { useT } from '../../i18n/index.ts';
import { AppearanceSection } from '../../features/settings/AppearanceSection.tsx';
import { BackupsSection, parseBackupView } from '../../features/settings/BackupsSection.tsx';
import { LanguageSection } from '../../features/settings/LanguageSection.tsx';
import { ServerSection } from '../../features/settings/ServerSection.tsx';
import { parseCategory, SettingsNav } from '../../features/settings/SettingsNav.tsx';
import { panelProps } from '../../features/settings/TabList.tsx';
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
  const view = parseBackupView(params.get('view'));

  // The other choice is kept: returning to Backups shows the part that was open.
  const choose = (key: 'category' | 'view', value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const panel = (name: string) => panelProps('settings', name, category);

  return (
    <main className={styles.page}>
      <header className={libraryStyles.header}>
        <Link className={libraryStyles.sort} to="/">
          <ArrowLeft size={16} /> {t('settings.page.library')}
        </Link>
        <h1 className={libraryStyles.heading}>{t('settings.page.title')}</h1>
      </header>
      <div className={styles.layout}>
        <div className={styles.side}>
          <SettingsNav selected={category} onSelect={(next) => choose('category', next)} />
          <HealthIndicator />
        </div>
        <div className={styles.panels}>
          <div {...panel('language')}>
            <LanguageSection />
          </div>
          <div {...panel('appearance')}>
            <AppearanceSection />
          </div>
          <div {...panel('backups')}>
            <BackupsSection view={view} onView={(next) => choose('view', next)} />
          </div>
          <div {...panel('server')}>
            <ServerSection active={category === 'server'} />
          </div>
        </div>
      </div>
    </main>
  );
}
