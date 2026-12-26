import { Server, ServerOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useT } from '../i18n/index.ts';
import { fetchHealth } from '../api/health.ts';
import { useServerStore } from '../stores/server-connection.ts';
import type { Health } from '../../shared/schemas/health.ts';
import { ControlToggle } from './ControlToggle.tsx';
import styles from './HealthIndicator.module.css';

type HealthState = { kind: 'checking' } | { kind: 'ok'; health: Health } | { kind: 'down' };

const POLL_MS = 10_000;

/**
 * On every page: whether the server is there (SRV-01), and whether commands may control this window
 * (CLI-05). `compact` shows the server as a single symbol, spelled out only when it is not running.
 */
export function HealthIndicator({ compact = false }: { compact?: boolean }) {
  return (
    <div className={styles.group}>
      <ServerStatus compact={compact} />
      <ControlToggle />
    </div>
  );
}

function ServerStatus({ compact }: { compact: boolean }) {
  const t = useT();
  const connection = useServerStore((s) => s.state);
  const [state, setState] = useState<HealthState>({ kind: 'checking' });

  useEffect(() => {
    const controller = new AbortController();
    const check = () => {
      fetchHealth(controller.signal)
        .then((health) => setState({ kind: 'ok', health }))
        .catch(() => {
          if (!controller.signal.aborted) setState({ kind: 'down' });
        });
    };
    check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
    // Asked again as soon as the connection changes, so a restart shows without waiting.
  }, [connection]);

  // The open connection notices a stop at once; the poll covers a window without one.
  const kind = connection === 'stopped' || connection === 'stopping' ? 'down' : state.kind;
  const dotClass = kind === 'ok' ? styles.ok : kind === 'down' ? styles.down : undefined;
  const label =
    kind === 'down'
      ? t('app.health.down')
      : state.kind === 'ok'
        ? t('app.health.ok', {
            data: t(
              state.health.mode === 'production' ? 'app.health.realData' : 'app.health.devData',
            ),
          })
        : t('app.health.checking');

  if (compact) {
    const Icon = kind === 'down' ? ServerOff : Server;
    return (
      <div className={`${styles.health} ${kind === 'down' ? styles.stopped : ''}`} role="status">
        <Link className={styles.symbol} to="/settings?category=server" title={label}>
          <Icon size={20} className={styles[`icon_${kind}`]} aria-hidden="true" />
          {/* A stopped server is said in words, not only by a symbol. */}
          <span className={kind === 'down' ? undefined : 'sr-only'}>{label}</span>
        </Link>
      </div>
    );
  }

  return (
    <div className={`${styles.health} ${kind === 'down' ? styles.stopped : ''}`} role="status">
      <span className={`${styles.dot} ${dotClass ?? ''}`} aria-hidden="true" />
      <Link to="/settings?category=server">{label}</Link>
    </div>
  );
}
