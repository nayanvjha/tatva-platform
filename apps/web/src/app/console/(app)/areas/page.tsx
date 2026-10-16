import { AdminLocalityList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { DropChangedParam } from '@/components/admin/OnlineOnly';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { DataTable, loadFailed, noResults } from '@/components/ui/DataTable';
import { SearchField } from '@/components/ui/SearchField';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AREA_TABS, areaList, areaTab, localitiesText, zonesOf } from '@/lib/taxonomy-model';
import { AddLocality, AreaRowActions } from './AreaDialogs';
import { areaColumns } from './columns';

export const metadata: Metadata = { title: 'Areas' };

type Search = Record<string, string | string[] | undefined>;

/**
 * ADM-15 Areas (admin shell 31.8): the one register of Gurugram localities, A to Z, with tabs,
 * search by name or pincode and pages of 50. A super admin adds, edits and turns localities off
 * or on through dialogs with a reason; Operations reads, without the Actions column. Support has
 * no Areas item, so this page is reached only by a typed URL: no data is requested.
 */
export default async function AreasPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Not allowed"
        title="Areas require the Operations or Super admin role."
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        You are signed in as Support. Ask an Operations colleague to handle this, or go back to
        Today.
      </PageState>
    );
  }
  const sp = await searchParams;
  const tab = areaTab(param(sp.status));
  const q = param(sp.q);
  const pageNo = Number(param(sp.page) ?? 1);
  const changed = param(sp.changed);
  const res = await adminGet('/locations', AdminLocalityList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);

  const status = tab === 'all' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/areas', { status, q, ...extra });
  const isSuper = me.role === 'super_admin';
  const model = res.ok ? areaList(res.data.data, { tab, q, page: pageNo }) : null;
  const zones = res.ok ? zonesOf(res.data.data) : [];
  const seededEmpty = model !== null && model.counts.all === 0;

  return (
    <>
      <DropChangedParam />
      <PageHeader
        eyebrow="Platform"
        title="Areas"
        actions={
          seededEmpty && isSuper ? undefined : <AddLocality canAdd={isSuper} zones={zones} />
        }
      />
      <FilterTabs
        label="Filter by status"
        current={tab}
        tabs={AREA_TABS.map((t) => ({
          href: hrefWith('/areas', { status: t.value === 'all' ? undefined : t.value, q }),
          label: t.label,
          value: t.value,
          count: model ? model.counts[t.value] : undefined,
        }))}
      />
      <DataTable
        caption="Localities"
        columns={areaColumns(isSuper ? (l) => <AreaRowActions locality={l} zones={zones} /> : null)}
        rows={model?.page.rows ?? []}
        rowKey={(l) => l.id}
        state={model ? 'ready' : 'error'}
        highlight={changed}
        toolbar={
          <SearchField
            label="Search by name or pincode"
            placeholder="Search by name or pincode"
            defaultValue={q}
            keep={{ status }}
            clearHref={hrefWith('/areas', { status })}
          />
        }
        resultCount={model ? localitiesText(model.page.total) : null}
        empty={
          model?.filtered
            ? noResults('/areas')
            : {
                kind: 'cleared',
                title: 'No localities yet.',
                line: 'Add the first one.',
                action: isSuper ? <AddLocality canAdd zones={zones} /> : undefined,
              }
        }
        error={loadFailed("We couldn't load localities.", here())}
        pager={
          model
            ? {
                range: model.page.range,
                prevHref: model.page.hasPrev ? here({ page: model.page.page - 1 }) : null,
                nextHref: model.page.hasNext ? here({ page: model.page.page + 1 }) : null,
              }
            : undefined
        }
      />
    </>
  );
}
