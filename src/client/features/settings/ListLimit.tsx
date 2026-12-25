import { useState } from 'react';
import { useT } from '../../i18n/index.ts';
import { uiStyles } from '../../components/ui.tsx';
import styles from './settings.module.css';

const LIMITS = [5, 10] as const;

/** Shows the first few of a long list, with a control under it to show more. */
export function useListLimit<T>(items: T[]): { shown: T[]; footer: React.ReactNode } {
  const t = useT();
  const [limit, setLimit] = useState<number>(LIMITS[0]);
  const shown = items.slice(0, limit || items.length);
  const footer =
    items.length > LIMITS[0] ? (
      <div className={styles.listFooter}>
        <span>{t('settings.list.showing', { shown: shown.length, total: items.length })}</span>
        <label>
          {t('settings.list.show')}
          <select
            className={uiStyles.input}
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            {LIMITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            <option value={0}>{t('settings.list.all')}</option>
          </select>
        </label>
      </div>
    ) : null;
  return { shown, footer };
}
