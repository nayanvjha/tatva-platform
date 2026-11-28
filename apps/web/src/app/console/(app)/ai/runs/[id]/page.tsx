import { AdminAiRunDetail } from '@tatva/contracts';
import type { Metadata } from 'next';
import { RunDetailView } from '@/components/admin/ai/RunDetail';
import { RunParamsGate } from '@/components/admin/ai/RunParamsGate';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { ButtonLink } from '@/components/ui/Button';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';

export const metadata: Metadata = { title: 'Tatva AI run' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ARD 13 staff run detail (prompt 13 E "Observability" 3): `GET /admin/ai/runs/:id`, Ops and Super
 * admin. Params only through RunParamsGate with an access reason (audited by the API).
 */
export default async function AiRunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={AI_ADMIN_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {AI_ADMIN_COPY.forbiddenLine}
      </PageState>
    );
  }
  const { id } = await params;
  const res = UUID.test(id)
    ? await adminGet(`/ai/runs/${id}`, AdminAiRunDetail)
    : ({ ok: false, status: 404 } as const);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok) {
    const missing = res.status === 404;
    return (
      <PageState
        eyebrow="Tatva AI runs"
        title={missing ? AI_ADMIN_COPY.detailMissing : AI_ADMIN_COPY.detailFailed}
        action={{ href: '/ai/runs', label: AI_ADMIN_COPY.backToRuns }}
        code={missing ? 'NOT_FOUND' : res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
      >
        {missing ? AI_ADMIN_COPY.detailMissingLine : 'Reload the page to try again.'}
      </PageState>
    );
  }
  return (
    <>
      <PageHeader eyebrow="Tatva AI runs" title={AI_ADMIN_COPY.detailTitle} />
      <RunDetailView detail={res.data} />
      <RunParamsGate runId={res.data.run.id} paramKeys={res.data.param_keys} />
      <div>
        <ButtonLink href="/ai/runs" size="sm">
          {AI_ADMIN_COPY.backToRuns}
        </ButtonLink>
      </div>
    </>
  );
}
