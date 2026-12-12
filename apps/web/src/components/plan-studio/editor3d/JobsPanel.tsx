'use client';

import { GeometryJobList, type GeometryJob, type PlanScene } from '@tatva/contracts';
import { specHash } from '@tatva/design';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import studio from '../studio.module.css';
import styles from './editor3d.module.css';

/**
 * AHS-P05.8 (doc 23 section 5.4): the Jobs tab (Professional). The plan's detailed 3D previews of
 * modelled pieces (AHS-P02.4 `GET /plans/:id/geometry-jobs`, newest first), each named by matching
 * its spec hash to a piece on the plan now. A preview whose hash matches no piece now was built
 * from an earlier shape and says so. Read only: previews are started from the piece itself.
 */
export const JOBS_COPY = {
  heading: 'Detailed 3D previews',
  off: 'Detailed 3D previews of modelled pieces are not switched on.',
  device:
    'Detailed 3D previews are built for plans saved to your account. Save this plan to your account to build them.',
  empty: 'No detailed 3D previews have been built for this plan yet.',
  loading: 'Loading the previews',
  failed: 'The previews could not be loaded. Try again.',
  refresh: 'Refresh',
  older: 'An earlier shape of a piece',
  stale: 'Made from an earlier shape: open the piece and build its preview again.',
  simplified: 'Simplified 3D',
  status: {
    queued: 'Waiting to start',
    running: 'Building',
    done: 'Ready',
    failed: 'Could not be built',
    cancelled: 'Stopped',
  } satisfies Record<GeometryJob['status'], string>,
} as const;

/** Each modelled piece's spec hash now, to name a job (async: hashing is). */
export async function piecesByHash(plan: PlanScene): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of plan.furniture)
    if (f.part_spec) out.set(await specHash(f.part_spec), f.item.label);
  return out;
}

export function JobsPanel({
  on,
  accountPlanId,
  plan,
}: {
  /** `part_model` is on (previews exist only then). */
  on: boolean;
  /** The account plan's id (null: a plan on this device only). */
  accountPlanId: string | null;
  /** The whole plan now, to name each job's piece. */
  plan: PlanScene;
}) {
  const [jobs, setJobs] = useState<GeometryJob[] | 'loading' | 'failed'>('loading');
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [tick, setTick] = useState(0);
  const load = () => {
    setJobs('loading');
    setTick((t) => t + 1);
  };
  useEffect(() => {
    if (!on || !accountPlanId) return;
    let live = true;
    void memberFetch(`/plans/${accountPlanId}/geometry-jobs`, GeometryJobList).then(
      (r) => live && setJobs(r.ok ? r.data.items : 'failed'),
    );
    return () => {
      live = false;
    };
  }, [on, accountPlanId, tick]);
  useEffect(() => {
    let live = true;
    void piecesByHash(plan).then((m) => live && setNames(m));
    return () => {
      live = false;
    };
  }, [plan]);

  const body = !on ? (
    <p className={styles.empty}>{JOBS_COPY.off}</p>
  ) : !accountPlanId ? (
    <p className={styles.empty}>{JOBS_COPY.device}</p>
  ) : jobs === 'loading' ? (
    <p className={styles.empty}>{JOBS_COPY.loading}</p>
  ) : jobs === 'failed' ? (
    <p className={studio.error} role="alert">
      {JOBS_COPY.failed}
    </p>
  ) : jobs.length === 0 ? (
    <p className={styles.empty}>{JOBS_COPY.empty}</p>
  ) : (
    <ul className={styles.rows} data-testid="editor3d-jobs">
      {jobs.map((j) => {
        const name = names.get(j.spec_hash);
        return (
          <li key={j.job_id} className={styles.row}>
            <span className={styles.rowText}>
              <span>{name ?? JOBS_COPY.older}</span>
              <span className={studio.caption}>
                {JOBS_COPY.status[j.status]}
                {j.simplified ? `, ${JOBS_COPY.simplified}` : ''}
                {j.error_code ? `, ${j.error_code.replace(/_/g, ' ')}` : ''}
              </span>
              {name ? null : <span className={studio.caption}>{JOBS_COPY.stale}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className={styles.dockBody} data-testid="editor3d-jobs-panel">
      <div className={styles.dockHead}>
        <h3 className={studio.h3}>{JOBS_COPY.heading}</h3>
        {on && accountPlanId ? (
          <button type="button" className={studio.btnGhost} onClick={load}>
            {JOBS_COPY.refresh}
          </button>
        ) : null}
      </div>
      {body}
    </div>
  );
}
