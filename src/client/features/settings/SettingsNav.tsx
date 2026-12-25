import { useRef, type KeyboardEvent } from 'react';
import { useT, type MessageKey } from '../../i18n/index.ts';
import styles from './settings.module.css';

const SETTINGS_CATEGORIES = ['language', 'appearance', 'backups'] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];

const LABELS: Record<SettingsCategory, MessageKey> = {
  language: 'language.title',
  appearance: 'settings.nav.appearance',
  backups: 'settings.nav.backups',
};

export function parseCategory(value: string | null): SettingsCategory {
  return SETTINGS_CATEGORIES.find((category) => category === value) ?? 'language';
}

export const tabId = (category: SettingsCategory) => `settings-tab-${category}`;
export const panelId = (category: SettingsCategory) => `settings-panel-${category}`;

/** The vertical category list (WS-04): a tab list, moved through with the arrow keys. */
export function SettingsNav({
  selected,
  onSelect,
}: {
  selected: SettingsCategory;
  onSelect: (category: SettingsCategory) => void;
}) {
  const t = useT();
  const tabs = useRef(new Map<SettingsCategory, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent) => {
    const count = SETTINGS_CATEGORIES.length;
    const index = SETTINGS_CATEGORIES.indexOf(selected);
    const target = {
      ArrowUp: (index + count - 1) % count,
      ArrowDown: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    const next = target === undefined ? undefined : SETTINGS_CATEGORIES[target];
    if (!next) return;
    event.preventDefault();
    onSelect(next);
    tabs.current.get(next)?.focus();
  };

  return (
    <div
      className={styles.nav}
      role="tablist"
      aria-orientation="vertical"
      aria-label={t('settings.nav.label')}
      onKeyDown={onKeyDown}
    >
      {SETTINGS_CATEGORIES.map((category) => (
        <button
          key={category}
          ref={(element) => {
            if (element) tabs.current.set(category, element);
            else tabs.current.delete(category);
          }}
          type="button"
          role="tab"
          id={tabId(category)}
          aria-controls={panelId(category)}
          aria-selected={selected === category}
          tabIndex={selected === category ? 0 : -1}
          className={styles.navItem}
          onClick={() => onSelect(category)}
        >
          {t(LABELS[category])}
        </button>
      ))}
    </div>
  );
}
