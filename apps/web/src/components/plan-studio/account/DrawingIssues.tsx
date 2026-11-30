'use client';

import {
  DRAWING_ISSUE_PURPOSE_LABELS,
  DrawingIssue,
  DrawingIssueList,
  type DrawingIssuePurpose,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';

/**
 * Scenario 2 W1.09: formal drawing issues of an account plan. The owner issues the last saved version
 * as the next revision (A, B, ...); everyone who can read the plan sees the list with its approval
 * state and what replaced each revision. A file opens from its short-lived link.
 */
export const ISSUE_COPY = {
  heading: 'Issued drawings',
  purpose: 'Purpose',
  paper: 'Paper',
  issue: 'Issue drawings',
  issuing: 'Issuing',
  hint: 'Issues the last saved version as the next revision. An issued drawing never changes.',
  empty: 'No drawings issued yet.',
  failed: 'The drawings could not be issued. Try again.',
  construction: 'Drawings are issued for construction only after a professional review.',
  state: {
    queued: 'Being drawn',
    preparing: 'Being drawn',
    ready: 'Ready',
    failed: 'Drawing failed',
  },
  approval: {
    none: 'Not approved yet',
    approved: 'Approved',
    rejected: 'Not approved',
    withdrawn: 'Approval withdrawn',
  },
  superseded: (r: string) => `Superseded by ${r}`,
  open: 'Open',
  retry: 'Draw again',
} as const;

const SCHEDULES = { doors: true, windows: true, furniture: true, materials: true };

export function DrawingIssues({ accountPlanId }: { accountPlanId: string }) {
  const [items, setItems] = useState<DrawingIssue[] | null>(null);
  const [purpose, setPurpose] = useState<DrawingIssuePurpose>('client_approval');
  const [paper, setPaper] = useState<'A4' | 'A3'>('A3');
  const [message, setMessage] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    void memberFetch(`/plans/${accountPlanId}/issues`, DrawingIssueList).then((r) => {
      if (live) setItems(r.ok ? r.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [accountPlanId, tick]);

  const issue = async () => {
    setMessage(ISSUE_COPY.issuing);
    const r = await memberFetch(`/plans/${accountPlanId}/issues`, DrawingIssue, {
      method: 'POST',
      body: { purpose, paper, schedules: SCHEDULES },
    });
    setMessage(
      r.ok
        ? null
        : r.code === 'ISSUE_PURPOSE_NOT_ALLOWED'
          ? ISSUE_COPY.construction
          : ISSUE_COPY.failed,
    );
    load();
  };
  const open = async (i: DrawingIssue) => {
    const r = await memberFetch(`/plans/${accountPlanId}/issues/${i.id}`, DrawingIssue);
    const url = r.ok ? r.data.files?.at(-1)?.url : null;
    if (url) window.open(url, '_blank', 'noopener');
  };
  const retry = async (i: DrawingIssue) => {
    await memberFetch(`/plans/${accountPlanId}/issues/${i.id}/retry`, DrawingIssue, {
      method: 'POST',
    });
    load();
  };

  return (
    <section className={styles.column} aria-labelledby="issues-heading">
      <h3 id="issues-heading">{ISSUE_COPY.heading}</h3>
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          void issue();
        }}
      >
        <label>
          {ISSUE_COPY.purpose}{' '}
          <select
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as DrawingIssuePurpose)}
          >
            {Object.entries(DRAWING_ISSUE_PURPOSE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ISSUE_COPY.paper}{' '}
          <select value={paper} onChange={(e) => setPaper(e.target.value as 'A4' | 'A3')}>
            <option value="A3">A3</option>
            <option value="A4">A4</option>
          </select>
        </label>
        <button type="submit" className={styles.btn}>
          {ISSUE_COPY.issue}
        </button>
      </form>
      <p className={styles.muted}>{ISSUE_COPY.hint}</p>
      {message ? (
        <p className={styles.muted} role="status">
          {message}
        </p>
      ) : null}
      {items && items.length === 0 ? <p className={styles.muted}>{ISSUE_COPY.empty}</p> : null}
      <ul className={styles.list}>
        {(items ?? []).map((i) => (
          <li key={i.id} className={styles.versionRow} data-revision={i.revision}>
            <span>
              Revision {i.revision}, {DRAWING_ISSUE_PURPOSE_LABELS[i.purpose]}, plan version{' '}
              {i.version}. {ISSUE_COPY.state[i.render_status]}. {ISSUE_COPY.approval[i.approval]}.
              {i.superseded_by ? ` ${ISSUE_COPY.superseded(i.superseded_by)}.` : ''}
            </span>
            <span className={styles.row}>
              {i.render_status === 'ready' ? (
                <button type="button" className={styles.btn} onClick={() => void open(i)}>
                  {ISSUE_COPY.open}
                </button>
              ) : null}
              {i.render_status === 'failed' ? (
                <button type="button" className={styles.btn} onClick={() => void retry(i)}>
                  {ISSUE_COPY.retry}
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
