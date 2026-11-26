import { AdminQueues } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Queues' };
export const dynamic = 'force-dynamic';

const age = (s: number | null) => (s === null ? 'None waiting' : s < 120 ? `${s} seconds` : s < 7200 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`);

/**
 * G-25: background job queues, read only (`GET /admin/ops/queues`): waiting, running, delayed and
 * failed counts, the oldest wait, and the latest failed jobs by class and ids only. Retry, discard
 * and alerts are G-26 (recorded split). Ops and super admin.
 */
export default async function QueuesPage() {
  const me = await requireStaff();
  if (me.role === 'support')
    return <PageState eyebrow="AI and media" title="This page is for Ops" action={{ href: '/', label: 'Back to Today' }} code="STAFF_ROLE_REQUIRED">Queues show background jobs; support work is elsewhere.</PageState>;
  const res = await adminGet('/ops/queues', AdminQueues);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok || !res.data.available)
    return <PageState eyebrow="AI and media" title="Queue counts are unavailable" action={{ href: '/ops/queues', label: 'Try again' }} code="QUEUES_UNAVAILABLE">The job store did not answer. Nothing is shown rather than zeros.</PageState>;
  return (
    <>
      <PageHeader eyebrow="AI and media" title="Queues" description={`Checked ${new Date(res.data.checked_at).toLocaleTimeString('en-IN')}. Read only: retrying and discarding jobs come later.`} />
      <table className={styles.table} data-testid="queues">
        <caption className={styles.srOnly}>Background job queues</caption>
        <thead>
          <tr>
            <th scope="col">Queue</th>
            <th scope="col">Waiting</th>
            <th scope="col">Running</th>
            <th scope="col">Delayed</th>
            <th scope="col">Failed</th>
            <th scope="col">Oldest wait</th>
          </tr>
        </thead>
        <tbody>
          {res.data.queues.map((q) => (
            <tr key={q.name}>
              <th scope="row">{q.name}</th>
              <td>{q.waiting}</td>
              <td>{q.active}</td>
              <td>{q.delayed}</td>
              <td>{q.failed > 0 ? `${q.failed} (needs a look)` : '0'}</td>
              <td>{age(q.oldest_waiting_s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {res.data.queues.some((q) => q.failed_recent.length) ? <h2>Latest failed jobs</h2> : null}
      {res.data.queues
        .filter((q) => q.failed_recent.length)
        .map((q) => (
          <section key={q.name} aria-label={`Failed jobs in ${q.name}`}>
            <h3>{q.name}</h3>
            <ul>
              {q.failed_recent.map((f, i) => (
                <li key={i}>
                  {`${f.job}: ${f.error_class} after ${f.attempts} ${f.attempts === 1 ? 'try' : 'tries'}`}
                  {Object.keys(f.ids).length ? ` (${Object.entries(f.ids).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}
                  {f.failed_at ? `, ${new Date(f.failed_at).toLocaleString('en-IN')}` : ''}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </>
  );
}
