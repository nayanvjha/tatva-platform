import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { styleColumns } from './columns';

/** Styles loading: five skeleton rows under the real header. */
export default function StylesLoading() {
  return (
    <>
      <PageHeader eyebrow="Platform" title="Styles" />
      <DataTable
        caption="Styles, loading"
        columns={styleColumns(null)}
        rows={[]}
        rowKey={(s) => s.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
