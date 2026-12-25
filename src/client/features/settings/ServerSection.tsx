import { useState } from 'react';
import { useSaveServerSettings, useServerStatus, useStopServer } from '../../api/server.ts';
import { Button, Dialog, FormError, uiStyles } from '../../components/ui.tsx';
import { apiErrorMessage, formatDateTime, useT } from '../../i18n/index.ts';
import { useServerStore } from '../../stores/server-connection.ts';
import { flushForExport } from './export-guard.tsx';
import { formatBytes } from './format.ts';
import styles from './settings.module.css';

/** The server behind the interface: whether it runs, stopping it, and stopping with it (SRV-01..03). */
export function ServerSection({ active }: { active: boolean }) {
  const t = useT();
  const connection = useServerStore((s) => s.state);
  const status = useServerStatus(active);
  const save = useSaveServerSettings();
  const stop = useStopServer();
  const [confirm, setConfirm] = useState<'stop' | 'unsaved' | null>(null);
  const data = status.data;
  // Shows the new choice at once, while it is being saved.
  const [choice, setChoice] = useState<boolean | null>(null);

  const state =
    connection === 'stopping' || connection === 'stopped'
      ? connection
      : status.error
        ? 'stopped'
        : data
          ? 'running'
          : 'connecting';
  const up = state === 'running';

  const send = () => stop.mutate(undefined, { onSuccess: () => setConfirm(null) });
  const stopAfterSaving = async () => {
    if (await flushForExport(true)) send();
    else setConfirm('unsaved');
  };

  return (
    <section className={styles.section} aria-labelledby="server-heading">
      <h2 id="server-heading">{t('server.title')}</h2>
      <p className={styles.hint}>{t('server.intro')}</p>

      <div className={styles.card}>
        <p className={styles.statusLine} role="status" aria-label={t('server.statusAria')}>
          <span
            className={`${styles.dot} ${up ? styles.dotUp : state === 'connecting' ? '' : styles.dotDown}`}
            aria-hidden="true"
          />
          <strong>{t(`server.state.${state}`)}</strong>
        </p>
        {state === 'stopped' ? <p className={styles.hint}>{t('server.startAgain')}</p> : null}
        {data && up ? (
          <dl className={styles.facts}>
            <dt>{t('server.address')}</dt>
            <dd className={styles.path}>{`http://127.0.0.1:${data.port}`}</dd>
            <dt>{t('server.since')}</dt>
            <dd>{formatDateTime(data.startedAt)}</dd>
            <dt>{t('server.data')}</dt>
            <dd>{t(data.mode === 'production' ? 'server.realData' : 'server.devData')}</dd>
            <dt>{t('server.dataDir')}</dt>
            <dd className={styles.path}>{data.dataDir}</dd>
            <dt>{t('server.databaseSize')}</dt>
            <dd>{formatBytes(data.databaseBytes)}</dd>
            <dt>{t('server.process')}</dt>
            <dd>{data.pid}</dd>
          </dl>
        ) : null}
      </div>

      <div className={styles.card}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={choice ?? data?.stopWhenClosed ?? false}
            disabled={!up || !data?.canStop || save.isPending}
            onChange={(e) => {
              setChoice(e.target.checked);
              save.mutate(e.target.checked, { onSettled: () => setChoice(null) });
            }}
          />
          {t('server.stopWhenClosed')}
        </label>
        <p className={styles.hint}>{t('server.stopWhenClosedHint')}</p>
        <FormError message={save.error ? apiErrorMessage(save.error) : null} />
        <Button
          variant="danger"
          disabled={!up || !data?.canStop}
          onClick={() => setConfirm('stop')}
        >
          {t('server.stop')}
        </Button>
      </div>

      {confirm ? (
        <Dialog
          open
          onOpenChange={(open) => !open && !stop.isPending && setConfirm(null)}
          title={t(confirm === 'stop' ? 'server.stopTitle' : 'settings.exportGuard.title')}
          description={t(confirm === 'stop' ? 'server.stopBody' : 'server.unsavedBody')}
        >
          <FormError message={stop.error ? apiErrorMessage(stop.error) : null} />
          <div className={uiStyles.actions}>
            <Button autoFocus onClick={() => setConfirm(null)} disabled={stop.isPending}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={stop.isPending}
              onClick={() => (confirm === 'stop' ? void stopAfterSaving() : send())}
            >
              {t(confirm === 'stop' ? 'server.stopConfirm' : 'server.stopAnyway')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
