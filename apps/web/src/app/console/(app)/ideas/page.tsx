import { AdminIdeaList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, PAGE_SIZE, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { IDEAS_TABS, ideasTab, photosText } from '@/lib/content-model';
import { ideaColumns, tagText } from './columns';
import { ExclusionAction, TagChips } from './IdeaActions';

export const metadata: Metadata = { title: 'Ideas' };

type Search = Record<string, string | string[] | undefined>;

/**
 * Ideas (MB-6, prompt 07 sections 5.2 and 5.7): the photos Ideas shows, and the ones staff took
 * out. Operations exclude or include a photo and remove a professional's tag, each with a
 * reason; Support reads. Pages of 50 come from the API, newest project first.
 */
export default async function IdeasPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const tab = ideasTab(param(sp.state));
  const pageNo = Math.max(1, Math.floor(Number(param(sp.page) ?? 1)) || 1);
  const res = await adminGet(`/ideas?state=${tab}&page=${pageNo}`, AdminIdeaList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const canAct = me.role !== 'support';
  const state = tab === 'eligible' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/ideas', { state, ...extra });
  const total = res.ok ? res.data.total : 0;
  const start = (pageNo - 1) * PAGE_SIZE;
  const count = res.ok ? res.data.data.length : 0;

  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Ideas" />
      <FilterTabs
        label="Filter Ideas photos"
        current={tab}
        tabs={IDEAS_TABS.map((t) => ({
          href: hrefWith('/ideas', { state: t.value === 'eligible' ? undefined : t.value }),
          label: t.label,
          value: t.value,
        }))}
      />
      <DataTable
        caption={tab === 'eligible' ? 'Photos in Ideas' : 'Photos excluded from Ideas'}
        columns={ideaColumns(
          {
            tags: canAct ? (r) => <TagChips row={r} canAct /> : tagText,
            actions: canAct ? (r) => <ExclusionAction row={r} canAct /> : null,
          },
          tab === 'excluded',
        )}
        rows={res.ok ? res.data.data : []}
        rowKey={(r) => r.portfolio_image_id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? photosText(total) : null}
        empty={
          tab === 'eligible'
            ? {
                kind: 'cleared',
                title: 'No photos in Ideas yet.',
                line: 'Approved photos from published projects appear here.',
              }
            : { kind: 'cleared', title: 'No photos excluded.' }
        }
        error={loadFailed("We couldn't load Ideas.", here({ page: pageNo }))}
        pager={
          res.ok
            ? {
                range: count === 0 ? null : `${start + 1} to ${start + count} of ${total}`,
                prevHref: pageNo > 1 ? here({ page: pageNo - 1 }) : null,
                nextHref: start + count < total ? here({ page: pageNo + 1 }) : null,
              }
            : undefined
        }
      />
    </>
  );
}
