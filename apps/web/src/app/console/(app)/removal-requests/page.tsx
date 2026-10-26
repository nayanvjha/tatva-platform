import { RemovalRequestList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, pageOf, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { REMOVAL_TABS, removalTab, requestsText } from '@/lib/content-model';
import { removalColumns } from './columns';
import { LogRemoval, RemovalRowActions } from './RemovalDialogs';

export const metadata: Metadata = { title: 'Removal requests' };

type Search = Record<string, string | string[] | undefined>;

/**
 * Removal requests (MB-6, 21/07 section 9.3): takedown notices with their clocks, soonest due
 * first. Overdue rows carry the one danger pill and the Overdue tab counts them. Operations log,
 * acknowledge and resolve; a "Removed" outcome takes the content down. Support reads.
 */
export default async function RemovalRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireStaff();
  const sp = await searchParams;
  const tab = removalTab(param(sp.status));
  const res = await adminGet(`/removal-requests?status=${tab}`, RemovalRequestList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const canAct = me.role !== 'support';
  const page = res.ok ? pageOf(res.data.data, Number(param(sp.page) ?? 1)) : null;
  const status = tab === 'open' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/removal-requests', { status, ...extra });

  return (
    <>
      <PageHeader
        eyebrow="Waiting on us"
        title="Removal requests"
        actions={canAct ? <LogRemoval canAdd /> : undefined}
      />
      <FilterTabs
        label="Filter by status"
        current={tab}
        tabs={REMOVAL_TABS.map((t) => ({
          href: hrefWith('/removal-requests', { status: t.value === 'open' ? undefined : t.value }),
          label: t.label,
          value: t.value,
          count: t.value === 'overdue' && res.ok ? res.data.overdue_count : undefined,
        }))}
      />
      <DataTable
        caption="Removal requests, soonest due first"
        columns={removalColumns((r) => (
          <RemovalRowActions request={r} canAct={canAct} />
        ))}
        rows={page?.rows ?? []}
        rowKey={(r) => r.id}
        state={page ? 'ready' : 'error'}
        resultCount={page ? requestsText(page.total) : null}
        empty={{
          kind: 'cleared',
          title: tab === 'resolved' ? 'No resolved requests yet.' : 'No removal requests waiting.',
          line: tab === 'resolved' ? undefined : 'Notices appear here once someone logs them.',
        }}
        error={loadFailed("We couldn't load removal requests.", here())}
        pager={
          page
            ? {
                range: page.range,
                prevHref: page.hasPrev ? here({ page: page.page - 1 }) : null,
                nextHref: page.hasNext ? here({ page: page.page + 1 }) : null,
              }
            : undefined
        }
      />
    </>
  );
}
