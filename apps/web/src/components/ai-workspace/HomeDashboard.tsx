'use client';

/*
 * AHS-P05.10 (doc 23 section 5.1): the Tatva AI dashboard rows on the workspace home, shown only
 * where the web 3D editor switch (`editor_3d`) resolves on (the page decides on the server). One row
 * per job, not a tool grid: each plan (its last version and stage) with "Continue the plan" and
 * "Open in 3D", and the latest picture projects. "Waiting for you" lists the plan checks the person
 * has to fix, from the same listing. Every list is the caller's own (`GET /plans` is owner-only;
 * the picture projects are the page's own `GET /workspace/projects` load).
 */

import { PlanList, type PlanSummary, type WorkspaceProjectSummary } from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner } from '@/components/ui/Status';
import { memberFetch } from '@/lib/member-api';
import { STEP_LABEL } from '@/components/plan-studio/format';
import { WORKSPACE_PATH, workspacePath } from './paths';
import { shortDate } from './workspace-model';
import styles from './workspace.module.css';

/** The most rows of each kind on the dashboard; the full lists stay on their own pages. */
export const DASHBOARD_PLAN_ROWS = 5;
export const DASHBOARD_PICTURE_ROWS = 3;

export const DASHBOARD_COPY = {
  title: 'Continue your home',
  lede: 'Pick up where you stopped: your plan, your home in 3D, or your pictures.',
  waiting: 'Waiting for you',
  waitingNone: 'No plan checks are waiting for you.',
  waitingErrors: (n: number, title: string) =>
    `${n} ${n === 1 ? 'check needs' : 'checks need'} fixing in ${title}`,
  waitingWarnings: (n: number, title: string) =>
    `${n} ${n === 1 ? 'thing' : 'things'} to look at in ${title}`,
  plan: 'Plan',
  pictures: 'Pictures',
  planMeta: (version: number, stage: string, date: string) =>
    `Version ${version}, ${stage}, changed ${date}`,
  picturesMeta: (date: string) => `Changed ${date}`,
  making: 'Tatva AI is making pictures now',
  continuePlan: 'Continue the plan',
  open3d: 'Open in 3D',
  continuePictures: 'Continue the pictures',
  emptyTitle: 'Start with your plan or a room photo',
  emptyBody: 'Draw or describe your home, or bring a photo of a room for Tatva AI pictures.',
  startPlan: 'Start a plan',
  startPhoto: 'Use a room photo',
  loadError: 'Your plans could not be loaded.',
  retry: 'Try again',
  allPlans: 'All your plans',
} as const;

const PLAN_PATH = '/studio/plan';
export const planHref = (id: string) => `${PLAN_PATH}?plan=${id}`;
export const plan3dHref = (id: string) => `${PLAN_PATH}?plan=${id}&view=3d`;

type Load = { k: 'loading' } | { k: 'failed' } | { k: 'ready'; items: PlanSummary[] };

export function HomeDashboard({
  pictures,
}: {
  /** The page's picture projects (null while they load or when they failed). */
  pictures: readonly WorkspaceProjectSummary[] | null;
}) {
  const headingId = useId();
  const waitingId = useId();
  const [load, setLoad] = useState<Load>({ k: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    void memberFetch('/plans', PlanList, { signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      setLoad(r.ok ? { k: 'ready', items: r.data.items } : { k: 'failed' });
    });
    return () => ctrl.abort();
  }, [attempt]);

  const plans =
    load.k === 'ready'
      ? [...load.items]
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .slice(0, DASHBOARD_PLAN_ROWS)
      : [];
  const shownPictures = (pictures ?? []).slice(0, DASHBOARD_PICTURE_ROWS);
  const waiting = plans.filter((p) => p.errors > 0 || p.warnings > 0);
  const empty = load.k === 'ready' && plans.length === 0 && pictures !== null && !pictures.length;

  return (
    <section className={styles.dashboard} aria-labelledby={headingId} data-testid="home-dashboard">
      <div className={styles.dashboardMain}>
        <h2 id={headingId} className="t-title-3">
          {DASHBOARD_COPY.title}
        </h2>
        <p className={styles.lede}>{DASHBOARD_COPY.lede}</p>
        {load.k === 'loading' ? (
          <Skeleton variant="card" />
        ) : load.k === 'failed' ? (
          <Banner
            tone="danger"
            title={DASHBOARD_COPY.loadError}
            action={
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLoad({ k: 'loading' });
                    setAttempt((a) => a + 1);
                  }}
                >
                  {DASHBOARD_COPY.retry}
                </Button>
              </div>
            }
          />
        ) : empty ? (
          <div className={styles.panel} data-state="empty">
            <p className="t-title-3">{DASHBOARD_COPY.emptyTitle}</p>
            <p className={styles.lede}>{DASHBOARD_COPY.emptyBody}</p>
            <div className={styles.row}>
              <Link className={buttonClass('primary')} href={PLAN_PATH}>
                {DASHBOARD_COPY.startPlan}
              </Link>
              <Link className={buttonClass('secondary')} href={`${WORKSPACE_PATH}?new=1`}>
                {DASHBOARD_COPY.startPhoto}
              </Link>
            </div>
          </div>
        ) : (
          <ul className={styles.jobRows}>
            {plans.map((p) => (
              <li key={p.id} className={styles.jobRow} data-job="plan">
                <span className={styles.jobText}>
                  <span className={styles.meta}>{DASHBOARD_COPY.plan}</span>
                  <span className={styles.cardTitle}>{p.title}</span>
                  <span className={styles.meta}>
                    {DASHBOARD_COPY.planMeta(
                      p.current_version,
                      STEP_LABEL[p.status],
                      shortDate(p.updated_at),
                    )}
                  </span>
                </span>
                <span className={styles.row}>
                  <Link className={buttonClass('secondary', 'sm')} href={planHref(p.id)}>
                    {DASHBOARD_COPY.continuePlan}
                  </Link>
                  <Link
                    className={buttonClass('primary', 'sm')}
                    href={plan3dHref(p.id)}
                    data-testid="dashboard-open-3d"
                  >
                    {DASHBOARD_COPY.open3d}
                  </Link>
                </span>
              </li>
            ))}
            {shownPictures.map((w) => (
              <li key={w.id} className={styles.jobRow} data-job="pictures">
                <span className={styles.jobText}>
                  <span className={styles.meta}>{DASHBOARD_COPY.pictures}</span>
                  <span className={styles.cardTitle}>{w.title}</span>
                  <span className={styles.meta}>
                    {w.active_run
                      ? DASHBOARD_COPY.making
                      : DASHBOARD_COPY.picturesMeta(shortDate(w.updated_at))}
                  </span>
                </span>
                <span className={styles.row}>
                  <Link className={buttonClass('secondary', 'sm')} href={workspacePath(w.id)}>
                    {DASHBOARD_COPY.continuePictures}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <aside className={styles.panel} aria-labelledby={waitingId} data-testid="dashboard-waiting">
        <h2 id={waitingId} className="t-title-3">
          {DASHBOARD_COPY.waiting}
        </h2>
        {load.k !== 'ready' ? null : waiting.length ? (
          <ul className={styles.jobRows}>
            {waiting.map((p) => (
              <li key={p.id}>
                <Link href={planHref(p.id)}>
                  {p.errors > 0
                    ? DASHBOARD_COPY.waitingErrors(p.errors, p.title)
                    : DASHBOARD_COPY.waitingWarnings(p.warnings, p.title)}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.meta}>{DASHBOARD_COPY.waitingNone}</p>
        )}
      </aside>
    </section>
  );
}
