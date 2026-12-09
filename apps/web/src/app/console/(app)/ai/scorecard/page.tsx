import { ScorecardRunList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { StartRunForm } from '@/components/admin/ai/scorecard/ScorecardForms';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { SCORECARD_COPY, scorecardColumns } from './columns';

export const metadata: Metadata = { title: 'Tatva AI scorecard' };

/**
 * Scenario 2 W1.02: the Tatva AI release scorecard (`GET /admin/ai/scorecard`), newest first.
 * Decisions are written in words, never colour alone. Ops and Super admin only. MVP-T23 adds the
 * start form here; each release opens its run, where staff rate it and record the decision.
 */
export default async function AiScorecardPage() {
  const me = await requireStaff();
  if (me.role === 'support') {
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
  }
  const res = await adminGet('/ai/scorecard', ScorecardRunList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={SCORECARD_COPY.title} />
      <p>{SCORECARD_COPY.weightsNote}</p>
      <StartRunForm />
      <DataTable
        caption={SCORECARD_COPY.caption}
        columns={scorecardColumns()}
        rows={rows}
        rowKey={(r) => r.id}
        state={res.ok ? 'ready' : 'error'}
        empty={{ kind: 'cleared', title: SCORECARD_COPY.empty, line: SCORECARD_COPY.emptyLine }}
        error={loadFailed(SCORECARD_COPY.failed, '/ai/scorecard')}
      />
    </>
  );
}
