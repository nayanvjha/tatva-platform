'use client';

import { REQUIREMENT_STATUS_LABELS, RequirementList, RequirementRow } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from './spine.module.css';

/**
 * Scenario 2 W1.10: what the plan delivers. Each requirement the person gave, with Met, Open or
 * Conflict decided by the plan's own checks and the reason in words. A wish the plan cannot show is
 * confirmed by the owner or the project's professional on the current version. Statuses are written
 * in words, never colour alone. Tatva AI never sets one.
 */
export const REQUIREMENTS_COPY = {
  title: 'What the plan delivers',
  empty: 'No requirements yet. Tell Tatva what you need in Plan Studio.',
  confirm: 'It is in the plan',
  assumed: 'Filled in by Tatva',
  failed: 'This could not be confirmed. Try again.',
} as const;

export function RequirementsSection({
  projectId,
  canConfirm,
}: {
  projectId: string;
  canConfirm: boolean;
}) {
  const [list, setList] = useState<RequirementList | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    void memberFetch(`/home-projects/${projectId}/requirements`, RequirementList).then((r) => {
      if (live) setList(r.ok ? r.data : { plan_id: null, version: null, rows: [] });
    });
    return () => {
      live = false;
    };
  }, [projectId, tick]);

  const confirm = async (key: string) => {
    if (!list?.version) return;
    const r = await memberFetch(
      `/home-projects/${projectId}/requirements/confirmations`,
      RequirementRow,
      {
        method: 'POST',
        body: { key, version: list.version },
      },
    );
    setMessage(r.ok ? null : REQUIREMENTS_COPY.failed);
    load();
  };

  if (!list) return null;
  return (
    <section
      id="requirements"
      className={styles.section}
      aria-labelledby="requirements-title"
      data-testid="requirements"
    >
      <h2 id="requirements-title" className="t-title-3">
        {REQUIREMENTS_COPY.title}
      </h2>
      {message ? (
        <p role="status" className={styles.muted}>
          {message}
        </p>
      ) : null}
      {list.rows.length === 0 ? <p className={styles.muted}>{REQUIREMENTS_COPY.empty}</p> : null}
      <ul>
        {list.rows.map((r) => (
          <li key={r.key} data-requirement={r.key} data-status={r.status}>
            <strong>{REQUIREMENT_STATUS_LABELS[r.status]}:</strong> {r.label}. {r.reason}.
            {r.source === 'board' && r.document_id ? (
              <>
                {' '}
                <a href={`/canvas/${encodeURIComponent(r.document_id)}`} data-testid="from-board">
                  See it on your board
                </a>
              </>
            ) : null}
            {r.assumed ? ` ${REQUIREMENTS_COPY.assumed}.` : ''}
            {r.options.length ? <span className={styles.muted}> {r.options.join(' ')}</span> : null}
            {canConfirm && r.confirmable && r.status !== 'met' && list.version ? (
              <>
                {' '}
                <button type="button" onClick={() => void confirm(r.key)}>
                  {REQUIREMENTS_COPY.confirm}
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
