import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { SearchField } from '@/components/ui/SearchField';
import { CATEGORY_TABS } from '@/lib/taxonomy-model';
import { categoryColumns } from './columns';

/**
 * ADM-14 list, loading (admin shell 31.7): five skeleton rows under the real header and toolbar.
 * Tab counts are absent until known and the pager is hidden.
 */
export default function CategoriesLoading() {
  return (
    <>
      <PageHeader eyebrow="Platform" title="Categories" />
      <FilterTabs
        label="Filter by status"
        current="all"
        tabs={CATEGORY_TABS.map((t) => ({
          href: t.value === 'all' ? '/categories' : `/categories?status=${t.value}`,
          label: t.label,
          value: t.value,
        }))}
      />
      <DataTable
        caption="Categories, loading"
        columns={categoryColumns('ops')}
        rows={[]}
        rowKey={() => ''}
        state="loading"
        toolbar={<SearchField label="Search by name" placeholder="Search by name" />}
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
