import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { SearchField } from '@/components/ui/SearchField';
import { AREA_TABS } from '@/lib/taxonomy-model';
import { areaColumns } from './columns';

/** ADM-15 loading (admin shell 31.8): five skeleton rows under the real header. */
export default function AreasLoading() {
  return (
    <>
      <PageHeader eyebrow="Platform" title="Areas" />
      <FilterTabs
        label="Filter by status"
        current="all"
        tabs={AREA_TABS.map((t) => ({
          href: t.value === 'all' ? '/areas' : `/areas?status=${t.value}`,
          label: t.label,
          value: t.value,
        }))}
      />
      <DataTable
        caption="Localities, loading"
        columns={areaColumns(null)}
        rows={[]}
        rowKey={() => ''}
        state="loading"
        toolbar={
          <SearchField label="Search by name or pincode" placeholder="Search by name or pincode" />
        }
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
