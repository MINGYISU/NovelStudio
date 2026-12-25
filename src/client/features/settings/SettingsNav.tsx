import { Archive, Languages, Palette, Server } from 'lucide-react';
import { useT, type MessageKey } from '../../i18n/index.ts';
import { TabList } from './TabList.tsx';
import styles from './settings.module.css';

const SETTINGS_CATEGORIES = ['language', 'appearance', 'backups', 'server'] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];

const LABELS: Record<SettingsCategory, MessageKey> = {
  language: 'language.title',
  appearance: 'settings.nav.appearance',
  backups: 'settings.nav.backups',
  server: 'settings.nav.server',
};

const ICONS = {
  language: Languages,
  appearance: Palette,
  backups: Archive,
  server: Server,
} as const;

export function parseCategory(value: string | null): SettingsCategory {
  return SETTINGS_CATEGORIES.find((category) => category === value) ?? 'language';
}

/** The vertical category list (WS-04). */
export function SettingsNav({
  selected,
  onSelect,
}: {
  selected: SettingsCategory;
  onSelect: (category: SettingsCategory) => void;
}) {
  const t = useT();
  return (
    <TabList
      prefix="settings"
      label={t('settings.nav.label')}
      items={SETTINGS_CATEGORIES.map((value) => {
        const Icon = ICONS[value];
        return { value, label: t(LABELS[value]), icon: <Icon size={20} aria-hidden="true" /> };
      })}
      selected={selected}
      onSelect={onSelect}
      orientation="vertical"
      className={styles.nav}
      itemClassName={styles.navItem}
    />
  );
}
