import { AdminAiSpend } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CAPABILITY_LABEL } from '@/lib/ai-model';

export const metadata: Metadata = { title: 'Tatva AI spend' };
export const dynamic = 'force-dynamic';

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * G-25: AI spend this month by capability (`GET /admin/ai/spend`): runs, done, failed, estimated
 * provider cost, credits charged and how many sent a picture out of India, against the envelope and
 * what running runs hold. Every figure is an estimate from the adapters' price lines, not an invoice.
 * Staff only; rupees are for staff and never shown to members (D-EC-0601).
 */
export default async function AiSpendPage() {
  const me = await requireStaff();
  if (me.role === 'support')
    return (
      <PageState
        eyebrow="Tatva AI and media"
        title="This page is for Ops"
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        Tatva AI spend is an Ops view.
      </PageState>
    );
  const res = await adminGet('/ai/spend', AdminAiSpend);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok)
    return (
      <PageState
        eyebrow="Tatva AI and media"
        title="Tatva AI spend could not be loaded"
        action={{ href: '/ai/spend', label: 'Try again' }}
        code="LOAD_FAILED"
      >
        Try again in a minute.
      </PageState>
    );
  const s = res.data;
  return (
    <>
      <PageHeader
        eyebrow="Tatva AI and media"
        title="Tatva AI spend this month"
        description={`From ${s.month_start}. ${s.basis}`}
      />
      <p data-testid="spend-total">
        {`Estimated so far: ${rupees(s.spent_paise)}. Held by runs still going: ${rupees(s.reserved_paise)}. `}
        {s.envelope_paise === null
          ? 'No monthly envelope is set.'
          : `Monthly envelope: ${rupees(s.envelope_paise)}.`}
      </p>
      <table className={styles.table}>
        <caption className={styles.srOnly}>Tatva AI runs and spend by capability</caption>
        <thead>
          <tr>
            <th scope="col">Capability</th>
            <th scope="col">Runs</th>
            <th scope="col">Done</th>
            <th scope="col">Failed</th>
            <th scope="col">Estimated cost</th>
            <th scope="col">Credits charged</th>
            <th scope="col">Picture left India</th>
          </tr>
        </thead>
        <tbody>
          {s.by_capability.length === 0 ? (
            <tr>
              <td colSpan={7}>No Tatva AI runs this month.</td>
            </tr>
          ) : null}
          {s.by_capability.map((r) => (
            <tr key={r.capability}>
              <th scope="row">{CAPABILITY_LABEL[r.capability] ?? r.capability}</th>
              <td>{r.runs}</td>
              <td>{r.done}</td>
              <td>{r.failed}</td>
              <td>{rupees(r.spent_paise)}</td>
              <td>{r.credits_charged}</td>
              <td>{r.data_left_india}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
