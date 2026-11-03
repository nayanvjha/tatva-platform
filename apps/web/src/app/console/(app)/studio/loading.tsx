import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { designColumns } from './columns';

/** Studio loading: skeleton rows under the real header. */
export default function StudioLoading() {
  return (
    <>
      <PageHeader eyebrow="Platform" title="Studio" />
      <DataTable
        caption="Studio designs, loading"
        columns={designColumns(null)}
        rows={[]}
        rowKey={(d) => d.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
