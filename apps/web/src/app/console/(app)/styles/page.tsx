import { AdminStyleList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, pageOf, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { STYLE_TABS, styleCounts, stylesText, styleTab } from '@/lib/content-model';
import { styleColumns } from './columns';
import { AddStyle, StyleRowActions } from './StyleDialogs';

export const metadata: Metadata = { title: 'Styles' };

type Search = Record<string, string | string[] | undefined>;

/**
 * Styles (MB-6, prompt 07 section 6.1), drawn in the ADM-14 list pattern: status tabs with
 * counts, the count in the toolbar, pages of 50. Operations add drafts; a Super admin publishes
 * and retires (a retire moves the projects to a replacement). Support reads.
 */
export default async function StylesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const tab = styleTab(param(sp.status));
  const res = await adminGet('/taxonomy/styles', AdminStyleList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const all = res.ok ? res.data.data : [];
  const rows = tab === 'all' ? all : all.filter((s) => s.status === tab);
  const page = res.ok ? pageOf(rows, Number(param(sp.page) ?? 1)) : null;
  const counts = styleCounts(all);
  const status = tab === 'all' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/styles', { status, ...extra });
  const canAct = me.role !== 'support';
  const active = all.filter((s) => s.status === 'active');

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Styles"
        actions={canAct ? <AddStyle canAdd /> : undefined}
      />
      <FilterTabs
        label="Filter by status"
        current={tab}
        tabs={STYLE_TABS.map((t) => ({
          href: hrefWith('/styles', { status: t.value === 'all' ? undefined : t.value }),
          label: t.label,
          value: t.value,
          count: res.ok ? counts[t.value] : undefined,
        }))}
      />
      <DataTable
        caption="Styles"
        columns={styleColumns(
          canAct
            ? (s) => (
                <StyleRowActions style={s} active={active} canPublish={me.role === 'super_admin'} />
              )
            : null,
          all,
        )}
        rows={page?.rows ?? []}
        rowKey={(s) => s.id}
        state={page ? 'ready' : 'error'}
        resultCount={page ? stylesText(page.total) : null}
        empty={{
          kind: 'cleared',
          title: tab === 'all' ? 'No styles yet.' : 'No styles here.',
          line: tab === 'all' ? 'Add the first one.' : undefined,
        }}
        error={loadFailed("We couldn't load this list.", here())}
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
