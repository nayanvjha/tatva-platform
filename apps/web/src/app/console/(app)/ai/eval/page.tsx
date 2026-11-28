import { AdminEvalRunList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { EVAL_COPY, evalColumns } from './columns';

export const metadata: Metadata = { title: 'Tatva AI eval' };

/**
 * AI eval runs (ARD 12, prompt 12 E "Staff console human review"): `GET /admin/ai/eval-runs`,
 * newest first. A row opens the blind A/B review of that run. Ops and Super admin only.
 */
export default async function AiEvalPage() {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={EVAL_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {EVAL_COPY.forbiddenLine}
      </PageState>
    );
  }
  const res = await adminGet('/ai/eval-runs', AdminEvalRunList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={EVAL_COPY.title} />
      <DataTable
        caption={EVAL_COPY.caption}
        columns={evalColumns()}
        rows={rows}
        rowKey={(r) => r.id}
        rowHref={(r) => `/ai/eval/${r.id}`}
        state={res.ok ? 'ready' : 'error'}
        empty={{ kind: 'cleared', title: EVAL_COPY.empty, line: EVAL_COPY.emptyLine }}
        error={loadFailed(EVAL_COPY.failed, '/ai/eval')}
      />
    </>
  );
}
