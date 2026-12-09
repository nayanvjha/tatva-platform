import {
  SCORECARD_CATEGORY_LABELS,
  SCORECARD_DECISION_LABELS,
  SCORECARD_RATERS,
  ScorecardCategory,
  ScorecardRun,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { DecideRunForm, RateRunForm } from '@/components/admin/ai/scorecard/ScorecardForms';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CAPABILITY_LABEL } from '@/lib/ai-model';
import { SCORECARD_COPY } from '../columns';

export const metadata: Metadata = { title: 'Tatva AI scorecard run' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * MVP-T23: one scorecard run (`GET /admin/ai/scorecard/{id}`): the code scores and benchmark
 * cases, then the rating form and the decision form while the run waits for a decision. A decided
 * run shows its decision in words and has no form. Ops and Super admin only.
 */
export default async function ScorecardRunPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  if (me.role === 'support')
    return (
      <PageState
        eyebrow="Waiting on us"
        title={SCORECARD_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {SCORECARD_COPY.forbiddenLine}
      </PageState>
    );
  const { id } = await params;
  const res = UUID.test(id)
    ? await adminGet(`/ai/scorecard/${id}`, ScorecardRun)
    : ({ ok: false, status: 404 } as const);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok)
    return (
      <PageState
        eyebrow="Waiting on us"
        title={res.status === 404 ? 'No such scorecard run' : SCORECARD_COPY.failed}
        action={{ href: '/ai/scorecard', label: 'Back to the scorecard' }}
        code={res.status === 404 ? 'NOT_FOUND' : 'LOAD_FAILED'}
      >
        {res.status === 404 ? 'The link may be wrong.' : 'Try again in a minute.'}
      </PageState>
    );
  const r = res.data;
  const open = r.decision === 'pending' && r.supersedes_id === null;
  return (
    <>
      <PageHeader
        eyebrow="Waiting on us"
        title={`Scorecard run: ${r.release}`}
        description={`Adapter ${r.adapter}, benchmark set ${r.set_version}. ${r.rater_count} of ${SCORECARD_RATERS} raters. Decision: ${SCORECARD_DECISION_LABELS[r.decision]}.`}
      />
      <p>
        <Link href="/ai/scorecard">Back to the scorecard</Link>
      </p>
      <p>
        {`Features: ${r.capabilities.map((c) => CAPABILITY_LABEL[c] ?? c).join(', ')}.`}
        {r.weighted_total === null ? '' : ` Weighted total: ${r.weighted_total.toFixed(2)}.`}
      </p>
      {r.safety_failures.length ? (
        <p role="note">{`Safety failures: ${r.safety_failures.join('; ')}`}</p>
      ) : null}
      <table className={styles.table}>
        <caption>Scores by category (1 to 5)</caption>
        <tbody>
          {ScorecardCategory.options
            .filter((c) => r.category_scores[c] !== undefined)
            .map((c) => (
              <tr key={c}>
                <th scope="row">{SCORECARD_CATEGORY_LABELS[c]}</th>
                <td>{r.category_scores[c]}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <table className={styles.table}>
        <caption>{`Benchmark checks (${r.cases.filter((c) => c.ok).length} of ${r.cases.length} passed)`}</caption>
        <tbody>
          {r.cases.map((c) => (
            <tr key={c.id}>
              <th scope="row">{c.id}</th>
              <td>{c.ok ? 'Passed' : `Failed: ${c.failure ?? 'no reason given'}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {open ? (
        <>
          <RateRunForm runId={r.id} />
          <DecideRunForm runId={r.id} />
        </>
      ) : null}
    </>
  );
}
