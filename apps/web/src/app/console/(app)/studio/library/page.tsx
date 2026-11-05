import {
  AdminStudioCategoryList,
  LibraryAssetList,
  LibraryDuplicateList,
  LibraryLicenceList,
  LibrarySourceList,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, PAGE_SIZE, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  assetHref,
  assetsText,
  emptyLine,
  LIBRARY_PATH,
  LIBRARY_TABS,
  LIBRARY_VIEWS,
  libraryTab,
  libraryView,
  pairsText,
  SOURCES_PATH,
} from '@/lib/library-model';
import { assetColumns, duplicateColumns } from './columns';
import { AddAsset } from './LibraryDialogs';

export const metadata: Metadata = { title: 'Library' };

type Search = Record<string, string | string[] | undefined>;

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
 * ADM-30 Library list (Track C Part 3, TC3.5; D-TC-55): library assets in the TC-2 Studio list
 * pattern, with status tabs and their counts, and the duplicate pairs. Lean by design; Phase 12
 * completes it (bulk select, analytics). Operations add assets; Support reads.
 */
export default async function LibraryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const view = libraryView(param(sp.view));
  const pageNo = Math.max(1, Math.floor(Number(param(sp.page) ?? 1)) || 1);
  const canAct = me.role !== 'support';

  const [sources, licences, cats] = await Promise.all([
    adminGet('/studio/library/sources', LibrarySourceList),
    adminGet('/studio/library/licences', LibraryLicenceList),
    adminGet('/studio/categories', AdminStudioCategoryList),
  ]);
  if (!sources.ok && sources.status === 401) await signInAgain(sources.ended ?? null);
  const sourceRows = sources.ok ? sources.data.data : [];
  const licenceRows = licences.ok ? licences.data.data : [];
  const categoryRows = cats.ok ? cats.data.data : [];

  const header = (
    <>
      <PageHeader
        eyebrow="Platform / Studio"
        title="Library"
        description={<Link href={SOURCES_PATH}>Sources and licences</Link>}
        actions={<AddAsset canAct={canAct} sources={sourceRows} licences={licenceRows} />}
      />
      <FilterTabs
        label="Library sections"
        current={view}
        tabs={LIBRARY_VIEWS.map((v) => ({
          href: hrefWith(LIBRARY_PATH, { view: v.value === 'assets' ? undefined : v.value }),
          label: v.label,
          value: v.value,
        }))}
      />
    </>
  );

  if (view === 'duplicates') {
    const here = (extra: Record<string, string | number | undefined> = {}) =>
      hrefWith(LIBRARY_PATH, { view, ...extra });
    const res = await adminGet(`/studio/library/duplicates?page=${pageNo}`, LibraryDuplicateList);
    if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
    const rows = res.ok ? res.data.data : [];
    return (
      <>
        {header}
        <DataTable
          caption="Library duplicates"
          columns={duplicateColumns()}
          rows={rows}
          rowKey={(d) => `${d.asset_id}:${d.other_id}`}
          state={res.ok ? 'ready' : 'error'}
          resultCount={res.ok ? pairsText(res.data.total) : null}
          empty={{
            kind: 'cleared',
            title: 'No duplicates found.',
            line: 'Library photos are compared with library and portfolio photos and removed content.',
          }}
          error={loadFailed("We couldn't load the duplicates.", here({ page: pageNo }))}
          pager={res.ok ? pagerOf(pageNo, rows.length, res.data.total, here) : undefined}
        />
      </>
    );
  }

  const tab = libraryTab(param(sp.status));
  const status = tab === 'all' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith(LIBRARY_PATH, { status, ...extra });
  const res = await adminGet(
    hrefWith('/studio/library/assets', { status, page: pageNo }),
    LibraryAssetList,
  );
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const counts = res.ok ? res.data.counts : null;
  const countOf = (v: (typeof LIBRARY_TABS)[number]['value']) =>
    counts === null
      ? undefined
      : v === 'all'
        ? Object.values(counts).reduce((a, b) => a + b, 0)
        : counts[v];
  const empty = emptyLine(tab);

  return (
    <>
      {header}
      <FilterTabs
        label="Filter assets by status"
        current={tab}
        tabs={LIBRARY_TABS.map((t) => ({
          href: hrefWith(LIBRARY_PATH, { status: t.value === 'all' ? undefined : t.value }),
          label: t.label,
          value: t.value,
          count: countOf(t.value),
        }))}
      />
      <DataTable
        caption="Library assets"
        columns={assetColumns(
          new Map(sourceRows.map((s) => [s.id, s])),
          new Map(categoryRows.map((c) => [c.id, c])),
        )}
        rows={rows}
        rowKey={(a) => a.id}
        rowHref={(a) => assetHref(a.id)}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? assetsText(res.data.total) : null}
        empty={{ kind: tab === 'all' ? 'cleared' : 'filtered', ...empty }}
        error={loadFailed("We couldn't load the library.", here({ page: pageNo }))}
        pager={res.ok ? pagerOf(pageNo, rows.length, res.data.total, here) : undefined}
      />
    </>
  );
}
