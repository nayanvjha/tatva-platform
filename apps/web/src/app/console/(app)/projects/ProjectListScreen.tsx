'use client';

import { AdminProjectBrowse, type AdminProjectBrowseItem, type Locality } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { adminRead, isSignedOut } from '@/lib/admin-client';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import {
  datesInOrder,
  PROJECT_LIST_COPY,
  projectListPath,
  ProjectListView,
  type ProjectFilters,
} from './ProjectListView';

const REASON_KEY = 'projects:list';

type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; rows: AdminProjectBrowseItem[]; cursor: string | null; loading: boolean }
  | { at: 'failed' };

/** One audited page read (`project.list`); null when the session ended. */
async function readPage(why: string, f: ProjectFilters, cursor: string | null) {
  try {
    return await adminRead(projectListPath(f, cursor), AdminProjectBrowse, { accessReason: why });
  } catch (err) {
    if (isSignedOut(err)) return null;
    throw err;
  }
}

/**
 * MVP-T17: as ADM-PR-01, nothing is read until the access reason is given over a skeleton; Cancel
 * goes back. The reason is reused for 30 minutes and every page read is audited with it and the
 * filters. A filter change reads the first page again; Load more follows the cursor.
 */
export function ProjectListScreen({ areas }: { areas: Pick<Locality, 'id' | 'name'>[] }) {
  const router = useRouter();
  const [reason, setReason] = useState<string | null>(() => reasonFor(REASON_KEY));
  const [phase, setPhase] = useState<Phase>(() => (reason ? { at: 'loading' } : { at: 'reason' }));
  const [filters, setFilters] = useState<ProjectFilters>({});
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (why: string, f: ProjectFilters) => {
    const ticket = ++latest.current;
    setMoreFailed(false);
    setPhase((p) => (p.at === 'ready' ? { ...p, loading: true } : { at: 'loading' }));
    try {
      const page = await readPage(why, f, null);
      if (page && ticket === latest.current)
        setPhase({ at: 'ready', rows: page.data, cursor: page.next_cursor, loading: false });
    } catch {
      if (ticket === latest.current) setPhase({ at: 'failed' });
    }
  }, []);

  // A reason given in the last 30 minutes is reused: read once, on arrival.
  useEffect(() => {
    if (!reason) return;
    let live = true;
    const ticket = ++latest.current;
    readPage(reason, {}, null).then(
      (page) =>
        live &&
        page &&
        ticket === latest.current &&
        setPhase({ at: 'ready', rows: page.data, cursor: page.next_cursor, loading: false }),
      () => live && ticket === latest.current && setPhase({ at: 'failed' }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeFilters = (f: ProjectFilters) => {
    setFilters(f);
    if (reason && datesInOrder(f)) void load(reason, f);
  };

  const more = async () => {
    if (phase.at !== 'ready' || !phase.cursor || !reason) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await readPage(reason, filters, phase.cursor);
      if (page)
        setPhase({
          at: 'ready',
          rows: [...phase.rows, ...page.data.filter((r) => !phase.rows.some((o) => o.id === r.id))],
          cursor: page.next_cursor,
          loading: false,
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
        <p className={styles.crumbs}>{PROJECT_LIST_COPY.eyebrow}</p>
        <div aria-busy="true" className={styles.stack}>
          <Skeleton lines={6} label="Loading" />
        </div>
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind="record"
          onConfirm={(why) => {
            rememberReason(REASON_KEY, why);
            setReason(why);
            void load(why, filters);
          }}
          onClose={() => router.back()}
        />
      </>
    );
  if (phase.at === 'failed')
    return (
      <section className={consoleStyles.block} aria-labelledby="projects-failed">
        <h1 id="projects-failed" className="t-title-1">
          {PROJECT_LIST_COPY.failed}
        </h1>
        <Button variant="secondary" size="sm" onClick={() => reason && void load(reason, filters)}>
          Try again
        </Button>
      </section>
    );

  return (
    <ProjectListView
      rows={phase.rows}
      areas={areas}
      filters={filters}
      reason={reason}
      hasMore={phase.cursor !== null}
      loading={phase.loading}
      loadingMore={loadingMore}
      moreFailed={moreFailed}
      onFilters={changeFilters}
      onMore={() => void more()}
    />
  );
}
