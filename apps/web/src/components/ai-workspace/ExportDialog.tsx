'use client';

/*
 * Download sheet (02-SCREEN-SPECS 4.9), the web port of the phone's RedesignExportSheet behaviour on
 * the EC-011a routes: a PNG of a version made with AI, with the "Made with Tatva AI" mark drawn by the
 * worker (J-41). `POST /rooms/versions/:id/exports`, then `GET /rooms/exports/:id` until it is
 * ready (1 s, doubling to 15 s, stopping after 10 minutes), then "Save file". Only AI versions get
 * the action. Shown only while the `design_exports` flag is on.
 */

import type { RedesignExport, RedesignVersion } from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import { Dialog } from '@/components/ui/Dialog';
import { createExport, readExport } from './workspace-client';
import { t } from './workspace-copy';
import { POLL_CEILING_MS, POLL_STALL_MS, errorLine, versionName } from './workspace-model';
import styles from './workspace.module.css';

export const EXPORT_FIRST_MS = 1_000;

type State =
  | { k: 'idle' }
  | { k: 'working' }
  | { k: 'ready'; exp: RedesignExport }
  | { k: 'failed'; message: string };

export function ExportDialog({
  version,
  onClose,
}: {
  version: RedesignVersion | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<State>({ k: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);

  // The page gives each version its own dialog (a `key`), so every open starts idle.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function poll(id: string, wait: number, since: number) {
    timer.current = setTimeout(() => void tick(), wait);
    async function tick() {
      const r = await readExport(id);
      if (!live.current) return;
      if (!r.ok) return setState({ k: 'failed', message: errorLine(r) });
      if (r.data.status === 'ready' && r.data.url) return setState({ k: 'ready', exp: r.data });
      if (r.data.status === 'failed' || r.data.status === 'cancelled')
        return setState({ k: 'failed', message: t('ws.export.failed') });
      if (Date.now() - since > POLL_STALL_MS)
        return setState({ k: 'failed', message: t('ws.export.failed') });
      poll(id, Math.min(POLL_CEILING_MS, wait * 2), since);
    }
  }

  async function start() {
    if (!version) return;
    setState({ k: 'working' });
    const r = await createExport(version.id);
    if (!live.current) return;
    if (!r.ok)
      return setState({
        k: 'failed',
        message: r.code === 'REDESIGN_EXPORT_NOT_AI' ? t('ws.export.failed') : errorLine(r),
      });
    if (r.data.status === 'ready' && r.data.url) return setState({ k: 'ready', exp: r.data });
    poll(r.data.id, EXPORT_FIRST_MS, Date.now());
  }

  const working = state.k === 'working';
  return (
    <Dialog
      open={version !== null}
      title={t('ws.export.title')}
      body={t('ws.export.body')}
      confirmLabel={t('ws.export.start')}
      confirmLoadingLabel={t('ws.export.working')}
      submitting={working}
      confirmDisabled={state.k === 'ready'}
      error={state.k === 'failed' ? state.message : null}
      onConfirm={() => void start()}
      onClose={onClose}
    >
      <div className={styles.dialogFields}>
        {version ? <p className={styles.meta}>{versionName(version)}</p> : null}
        {working ? <p role="status">{t('ws.export.working')}</p> : null}
        {state.k === 'ready' && state.exp.url ? (
          <>
            <p role="status">{t('ws.export.ready')}</p>
            <a
              className={buttonClass('primary')}
              href={state.exp.url}
              download={state.exp.file_name}
              rel="noopener"
            >
              {t('ws.export.save')}
            </a>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
