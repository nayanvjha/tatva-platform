'use client';

import { AdminOverdueIssueList, type AdminOverdueIssue } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { adminRead, isSignedOut } from '@/lib/admin-client';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import { OVERDUE_COPY, OverdueIssuesView } from './OverdueIssuesView';

const REASON_KEY = 'projects:overdue-issues';

type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; rows: AdminOverdueIssue[]; cursor: string | null }
  | { at: 'failed' };

const path = (cursor: string | null) =>
  cursor
    ? `/projects/overdue-issues?cursor=${encodeURIComponent(cursor)}`
    : '/projects/overdue-issues';

/** One audited page read (`project.overdue_issues_view`); null when the session ended. */
async function readPage(why: string, cursor: string | null) {
  try {
    return await adminRead(path(cursor), AdminOverdueIssueList, { accessReason: why });
  } catch (err) {
    if (isSignedOut(err)) return null;
    throw err;
  }
}

/**
 * ADM-PR-02 (W4.01): as ADM-PR-01, nothing is read until the access reason is given over a
 * skeleton; Cancel goes back. The reason is reused for 30 minutes and every page read is audited
 * with it. Load more follows the cursor. The page only reads.
 */
export function OverdueIssuesScreen() {
  const router = useRouter();
  const [reason, setReason] = useState<string | null>(() => reasonFor(REASON_KEY));
  const [phase, setPhase] = useState<Phase>(() => (reason ? { at: 'loading' } : { at: 'reason' }));
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);

  const load = useCallback(async (why: string) => {
    setPhase({ at: 'loading' });
    try {
      const page = await readPage(why, null);
      if (page) setPhase({ at: 'ready', rows: page.data, cursor: page.next_cursor });
    } catch {
      setPhase({ at: 'failed' });
    }
  }, []);

  // A reason given in the last 30 minutes is reused: read once, on arrival.
  useEffect(() => {
    if (!reason) return;
    let live = true;
    readPage(reason, null).then(
      (page) =>
        live && page && setPhase({ at: 'ready', rows: page.data, cursor: page.next_cursor }),
      () => live && setPhase({ at: 'failed' }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const more = async () => {
    if (phase.at !== 'ready' || !phase.cursor || !reason) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await readPage(reason, phase.cursor);
      if (page)
        setPhase({
          at: 'ready',
          rows: [...phase.rows, ...page.data.filter((r) => !phase.rows.some((o) => o.id === r.id))],
          cursor: page.next_cursor,
        });
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  if (phase.at === 'reason' || phase.at === 'loading')
    return (
      <>
        <p className={styles.crumbs}>{OVERDUE_COPY.eyebrow}</p>
        <div aria-busy="true" className={styles.stack}>
          <Skeleton lines={6} label="Loading" />
        </div>
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind="record"
          onConfirm={(why) => {
            rememberReason(REASON_KEY, why);
            setReason(why);
            void load(why);
          }}
          onClose={() => router.back()}
        />
      </>
    );
  if (phase.at === 'failed')
    return (
      <section className={consoleStyles.block} aria-labelledby="overdue-failed">
        <h1 id="overdue-failed" className="t-title-1">
          {OVERDUE_COPY.failed}
        </h1>
        <Button variant="secondary" size="sm" onClick={() => reason && void load(reason)}>
          Try again
        </Button>
      </section>
    );

  return (
    <OverdueIssuesView
      rows={phase.rows}
      reason={reason}
      hasMore={phase.cursor !== null}
      loadingMore={loadingMore}
      moreFailed={moreFailed}
      onMore={() => void more()}
    />
  );
}
