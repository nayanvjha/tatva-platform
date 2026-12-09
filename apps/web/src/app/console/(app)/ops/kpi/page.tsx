import { AdminWeeklyKpi } from '@tatva/contracts';
import type { Metadata } from 'next';
import { kpiRange, WeeklyKpi } from '@/components/admin/kpi/WeeklyKpi';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Weekly funnel' };
export const dynamic = 'force-dynamic';

/**
 * MVP-T34: the weekly funnel (signed in, project, plan, enquiry, estimate, accepted) from
 * `GET /admin/kpi/weekly`, with a CSV download of the same counts. Ops only; counts, no names.
 */
export default async function WeeklyKpiPage({
  searchParams,
}: {
  searchParams: Promise<{ weeks?: string | string[] }>;
}) {
  const me = await requireStaff();
  if (me.role === 'support')
    return (
      <PageState
        eyebrow="Operations"
        title="This page is for Ops"
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        The weekly funnel is an Ops view.
      </PageState>
    );
  const weeks = kpiRange((await searchParams).weeks);
  const res = await adminGet(`/kpi/weekly?weeks=${weeks}`, AdminWeeklyKpi);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok)
    return (
      <PageState
        eyebrow="Operations"
        title="The weekly funnel could not be loaded"
        action={{ href: `/ops/kpi?weeks=${weeks}`, label: 'Try again' }}
        code="LOAD_FAILED"
      >
        Try again in a minute.
      </PageState>
    );
  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Weekly funnel"
        description="Members signed in, home projects, plans, enquiries, estimates sent and accepted, by week (Monday start, India time). Counts only."
      />
      <WeeklyKpi kpi={res.data} weeks={weeks} />
    </>
  );
}
