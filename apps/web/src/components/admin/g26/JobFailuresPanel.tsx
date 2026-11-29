'use client';

import { AdminJobFailure, type AdminJobFailureList } from '@tatva/contracts';
import { useState } from 'react';
import styles from '../console.module.css';
import { AdminApiError, adminSend } from '@/lib/admin-client';

/**
 * G-26 gap: the dead-letter list on the Queues page (`GET /admin/ops/job-failures`, ids only).
 * Retry puts the job back on its queue; Discard closes the row. Both need a reason, are audited by
 * the API, and work only while `features.admin_job_failures` is on (the list reads either way).
 */
export function JobFailuresPanel({ initial }: { initial: AdminJobFailureList }) {
  const [rows, setRows] = useState(initial.data);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const act = async (f: AdminJobFailure, action: 'retry' | 'discard') => {
    setBusy(f.id);
    setNote(null);
    try {
      await adminSend(
        'POST',
        `/ops/job-failures/${f.id}/${action}`,
        {},
        AdminJobFailure,
        reason.trim(),
      );
      setRows((r) => r.filter((x) => x.id !== f.id));
      setNote(
        action === 'retry'
          ? `${f.job_name} is back on the ${f.queue} queue.`
          : `${f.job_name} was discarded.`,
      );
    } catch (e) {
      const code = e instanceof AdminApiError ? e.code : null;
      setNote(
        code === 'JOB_NOT_RETRYABLE'
          ? 'This job is no longer in the failed list of its queue, so it cannot be retried. Discard it instead.'
          : code === 'FEATURE_OFF'
            ? 'Retry and discard are switched off.'
            : 'That did not work. Try again.',
      );
    } finally {
      setBusy(null);
    }
  };

  if (!rows.length)
    return <p data-testid="job-failures-empty">No failed jobs are waiting for a look.</p>;
  const canAct = initial.enabled && reason.trim().length >= 3;
  return (
    <div data-testid="job-failures">
      {initial.enabled ? (
        <label>
          <span>Why are you retrying or discarding?</span>
          <input
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      ) : (
        <p>Retry and discard are switched off. The list is read only.</p>
      )}
      {note ? <p role="status">{note}</p> : null}
      <table className={styles.table}>
        <caption className={styles.srOnly}>Failed jobs waiting for a look, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Queue</th>
            <th scope="col">Job</th>
            <th scope="col">Error</th>
            <th scope="col">Tries</th>
            <th scope="col">Ids</th>
            <th scope="col">Failed</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id}>
              <td>{f.queue}</td>
              <th scope="row">{f.job_name}</th>
              <td>{f.error_code ? `${f.error_class} (${f.error_code})` : f.error_class}</td>
              <td>{f.attempts}</td>
              <td>
                {Object.entries(f.object_ref)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(', ') || 'None'}
              </td>
              <td>{new Date(f.created_at).toLocaleString('en-IN')}</td>
              <td>
                <button
                  type="button"
                  disabled={!canAct || busy !== null}
                  onClick={() => void act(f, 'retry')}
                >
                  Retry
                </button>{' '}
                <button
                  type="button"
                  disabled={!canAct || busy !== null}
                  onClick={() => void act(f, 'discard')}
                >
                  Discard
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
