'use client';

import { HomeProjectDetail } from '@tatva/contracts';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import styles from './member-pages.module.css';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; project: HomeProjectDetail }
  | { kind: 'gone' }
  | { kind: 'failed' };

/** G-03 task 7: a project overview in the member shell (read only; editing stays in the tools). */
export function ProjectOverview({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void memberFetch(`/home-projects/${id}`, HomeProjectDetail).then((r) => {
      if (!live) return;
      if (r.ok) return setState({ kind: 'ready', project: r.data });
      if (r.status === 401) return window.location.assign(signInFor(`/projects/${id}`));
      setState({ kind: r.status === 404 ? 'gone' : 'failed' });
    });
    return () => {
      live = false;
    };
  }, [id, tick]);
  if (state.kind === 'loading')
    return (
      <p role="status" className={styles.muted}>
        Loading
      </p>
    );
  if (state.kind === 'gone')
    return (
      <EmptyState icon="project" title="This project is not available" headingLevel={1}>
        It may have been deleted, or you may no longer have access.
      </EmptyState>
    );
  if (state.kind === 'failed')
    return (
      <div role="alert" className={styles.stack}>
        <p>Something went wrong on our side.</p>
        <button type="button" onClick={() => setTick((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  const p = state.project;
  return (
    <section className={styles.stack} aria-labelledby="project-title">
      <Link href="/projects">All projects</Link>
      <h1 id="project-title" className="t-title-1">
        {p.name}
      </h1>
      {p.plans.length === 0 ? (
        <EmptyState icon="plan-view" title="No designs yet">
          Start a plan for this project in the Plan Studio.
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {p.plans.map((plan) => (
            <li key={plan.id}>
              <a href={`/studio/plan?plan=${plan.id}`}>{plan.title}</a>
              <span className={styles.muted}> · version {plan.current_version}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
