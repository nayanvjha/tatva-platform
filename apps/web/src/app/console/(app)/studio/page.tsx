import {
  AdminStudioCandidateList,
  AdminStudioCategoryList,
  AdminStudioDesignList,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, PAGE_SIZE, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { photosText } from '@/lib/content-model';
import {
  categoriesText,
  DESIGN_TABS,
  designsText,
  designTab,
  STUDIO_VIEWS,
  studioView,
} from '@/lib/studio-model';
import { candidateColumns, categoryColumns, designColumns } from './columns';
import { AddCategory, CategoryRowActions, DesignRowActions, MakeDesign } from './StudioDialogs';

export const metadata: Metadata = { title: 'Studio' };

type Search = Record<string, string | string[] | undefined>;

/** "1 to 50 of 120" and the page links for an API-paged list. */
function pagerOf(
  pageNo: number,
  count: number,
  total: number,
  here: (extra: Record<string, string | number | undefined>) => string,
) {
  const start = (pageNo - 1) * PAGE_SIZE;
  return {
    range: count === 0 ? null : `${start + 1} to ${start + count} of ${total}`,
    prevHref: pageNo > 1 ? here({ page: pageNo - 1 }) : null,
    nextHref: start + count < total ? here({ page: pageNo + 1 }) : null,
  };
}

/**
 * Studio (TC2.4; D-TC-14, D-TC-19): curated designs over photos in Ideas, in the ADM-14 list
 * pattern. Three views on one page: Designs (status tabs with counts, edit, publish and hide),
 * Add from Ideas (photos with no design yet) and Categories (add, edit, publish and retire).
 * Operations write; a Super admin publishes and retires categories; Support reads.
 */
export default async function StudioPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const view = studioView(param(sp.view));
  const pageNo = Math.max(1, Math.floor(Number(param(sp.page) ?? 1)) || 1);
  const canAct = me.role !== 'support';
  const canPublish = me.role === 'super_admin';
  const viewParam = view === 'designs' ? undefined : view;

  const cats = await adminGet('/studio/categories', AdminStudioCategoryList);
  if (!cats.ok && cats.status === 401) await signInAgain(cats.ended ?? null);
  const categories = cats.ok ? cats.data.data : [];

  const header = (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Studio"
        actions={view === 'categories' && canAct ? <AddCategory canAdd /> : undefined}
      />
      <FilterTabs
        label="Studio sections"
        current={view}
        tabs={STUDIO_VIEWS.map((v) => ({
          href: hrefWith('/studio', { view: v.value === 'designs' ? undefined : v.value }),
          label: v.label,
          value: v.value,
        }))}
      />
    </>
  );

  if (view === 'categories') {
    return (
      <>
        {header}
        <DataTable
          caption="Studio categories"
          columns={categoryColumns(
            canAct
              ? (c) => <CategoryRowActions category={c} canAct canPublish={canPublish} />
              : null,
          )}
          rows={categories}
          rowKey={(c) => c.id}
          state={cats.ok ? 'ready' : 'error'}
          resultCount={cats.ok ? categoriesText(categories.length) : null}
          empty={{ kind: 'cleared', title: 'No categories yet.', line: 'Add the first one.' }}
          error={loadFailed("We couldn't load the categories.", hrefWith('/studio', { view }))}
        />
      </>
    );
  }

  if (view === 'add') {
    const here = (extra: Record<string, string | number | undefined> = {}) =>
      hrefWith('/studio', { view: viewParam, ...extra });
    const res = await adminGet(`/studio/candidates?page=${pageNo}`, AdminStudioCandidateList);
    if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
    const rows = res.ok ? res.data.data : [];
    return (
      <>
        {header}
        <DataTable
          caption="Photos in Ideas with no design"
          columns={candidateColumns(
            canAct ? (c) => <MakeDesign candidate={c} categories={categories} canAct /> : null,
          )}
          rows={rows}
          rowKey={(c) => c.portfolio_image_id}
          state={res.ok ? 'ready' : 'error'}
          resultCount={res.ok ? photosText(res.data.total) : null}
          empty={{
            kind: 'cleared',
            title: 'Every photo in Ideas has a design.',
            line: 'New photos appear here once their project is published.',
          }}
          error={loadFailed("We couldn't load the photos.", here({ page: pageNo }))}
          pager={res.ok ? pagerOf(pageNo, rows.length, res.data.total, here) : undefined}
        />
      </>
    );
  }

  const tab = designTab(param(sp.status));
  const status = tab === 'all' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/studio', { status, ...extra });
  const res = await adminGet(
    hrefWith('/studio/designs', { status, page: pageNo }),
    AdminStudioDesignList,
  );
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const counts = res.ok ? res.data.counts : null;
  const countOf = (v: (typeof DESIGN_TABS)[number]['value']) =>
    counts === null
      ? undefined
      : v === 'all'
        ? counts.draft + counts.published + counts.hidden
        : counts[v];

  return (
    <>
      {header}
      <FilterTabs
        label="Filter designs by status"
        current={tab}
        tabs={DESIGN_TABS.map((t) => ({
          href: hrefWith('/studio', { status: t.value === 'all' ? undefined : t.value }),
          label: t.label,
          value: t.value,
          count: countOf(t.value),
        }))}
      />
      <DataTable
        caption="Studio designs"
        columns={designColumns(
          canAct ? (d) => <DesignRowActions design={d} categories={categories} canAct /> : null,
        )}
        rows={rows}
        rowKey={(d) => d.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? designsText(res.data.total) : null}
        empty={
          tab === 'all'
            ? {
                kind: 'cleared',
                title: 'No designs yet.',
                line: 'Make the first one from Add from Ideas.',
              }
            : { kind: 'filtered', title: 'No designs here.' }
        }
        error={loadFailed("We couldn't load the designs.", here({ page: pageNo }))}
        pager={res.ok ? pagerOf(pageNo, rows.length, res.data.total, here) : undefined}
      />
    </>
  );
}
