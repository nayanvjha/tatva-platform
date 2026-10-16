import { AdminCategoryList } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { ActionLink, DropChangedParam } from '@/components/admin/OnlineOnly';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, noResults } from '@/components/ui/DataTable';
import { SearchField } from '@/components/ui/SearchField';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CATEGORY_TABS, categoriesText, categoryList, categoryTab } from '@/lib/taxonomy-model';
import { categoryColumns } from './columns';

export const metadata: Metadata = { title: 'Categories' };

type Search = Record<string, string | string[] | undefined>;

const plus = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;

/**
 * ADM-14 Categories and services, the list (admin shell 31.7): tabs with counts in the URL, the
 * search and the result count in the toolbar, pages of 50. Operations and Super admin add a
 * category (created as a draft); Support reads, without the Target column.
 */
export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const tab = categoryTab(param(sp.status));
  const q = param(sp.q);
  const pageNo = Number(param(sp.page) ?? 1);
  const changed = param(sp.changed);
  const res = await adminGet('/taxonomy/categories', AdminCategoryList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);

  const status = tab === 'all' ? undefined : tab;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith('/categories', { status, q, ...extra });
  const canAdd = me.role !== 'support';
  const model = res.ok ? categoryList(res.data.data, { tab, q, page: pageNo }) : null;
  const seededEmpty = model !== null && model.counts.all === 0;

  return (
    <>
      <DropChangedParam />
      <PageHeader
        eyebrow="Platform"
        title="Categories"
        actions={
          canAdd && !seededEmpty ? (
            <ActionLink href="/categories/new" icon={plus}>
              Add category
            </ActionLink>
          ) : undefined
        }
      />
      <FilterTabs
        label="Filter by status"
        current={tab}
        tabs={CATEGORY_TABS.map((t) => ({
          href: hrefWith('/categories', { status: t.value === 'all' ? undefined : t.value, q }),
          label: t.label,
          value: t.value,
          count: model ? model.counts[t.value] : undefined,
        }))}
      />
      <DataTable
        caption="Categories"
        columns={categoryColumns(me.role)}
        rows={model?.page.rows ?? []}
        rowKey={(c) => c.id}
        rowHref={(c) => `/categories/${c.id}`}
        state={model ? 'ready' : 'error'}
        highlight={changed}
        toolbar={
          <SearchField
            label="Search by name"
            placeholder="Search by name"
            defaultValue={q}
            keep={{ status }}
            clearHref={hrefWith('/categories', { status })}
          />
        }
        resultCount={model ? categoriesText(model.page.total) : null}
        empty={
          model?.filtered
            ? noResults('/categories')
            : {
                kind: 'cleared',
                title: 'No categories yet.',
                line: 'Create the first one.',
                action: canAdd ? (
                  <ActionLink href="/categories/new" icon={plus}>
                    Add category
                  </ActionLink>
                ) : undefined,
              }
        }
        error={loadFailed("We couldn't load this list.", here())}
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
