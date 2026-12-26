import { SquareTerminal } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { useControlStore, WINDOW_ID } from '../stores/window-control.ts';
import styles from './HealthIndicator.module.css';

/** Lets the writer allow commands to move this window, and tells which window it is (CLI-05). */
export function ControlToggle() {
  const t = useT();
  const enabled = useControlStore((s) => s.enabled);
  const setEnabled = useControlStore((s) => s.setEnabled);
  const id = WINDOW_ID.slice(0, 8);
  return (
    <button
      type="button"
      className={enabled ? `${styles.control} ${styles.controlOn}` : styles.control}
      aria-pressed={enabled}
      aria-label={t('automation.control.label')}
      title={enabled ? t('automation.control.on', { id }) : t('automation.control.off')}
      onClick={() => setEnabled(!enabled)}
    >
      <SquareTerminal size={18} aria-hidden="true" />
      {enabled ? <code>{id}</code> : null}
    </button>
  );
}
