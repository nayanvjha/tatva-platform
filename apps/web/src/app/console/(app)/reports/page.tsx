import { AdminReportList, ReportReason, ReportsFilter, ReportTarget } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { listPath, type ReportsQuery } from '@/lib/moderation';
import { ReportsView } from './ReportsView';

export const metadata: Metadata = { title: 'Reports' };

/**
 * ADM-21 Reports queue (P14.4-5). Tabs and filters are URL state and read on the server; the
 * view keeps them current. Every staff role works the queue (08 §5 row 20).
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireStaff();
  const sp = await searchParams;
  const status = param(sp.status);
  const query: ReportsQuery = {
    filter: ReportsFilter.safeParse(param(sp.filter)).data,
    status: status === 'actioned' || status === 'dismissed' ? status : undefined,
    target_type: ReportTarget.safeParse(param(sp.target_type)).data,
    reason: ReportReason.safeParse(param(sp.reason)).data,
    cursor: param(sp.cursor),
  };
  const res = await adminGet(listPath(query), AdminReportList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok && res.status === 403) {
    return (
      <PageState
        eyebrow="Waiting on us"
        title="Reports require the Ops, Support or Super admin role."
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        No report data was requested.
      </PageState>
    );
  }
  if (!res.ok) {
    return (
      <>
        <PageHeader eyebrow="Waiting on us" title="Reports" />
        <PageState
          eyebrow="Waiting on us"
          title="We couldn't load reports."
          action={{ href: '/reports', label: 'Try again' }}
          code="REPORTS_UNAVAILABLE"
        >
          Nothing was loaded. The rail still works.
        </PageState>
      </>
    );
  }
  return <ReportsView key={listPath(query)} query={query} initial={res.data} role={me.role} />;
}
