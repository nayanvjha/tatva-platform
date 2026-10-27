import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { removalColumns } from './columns';

/** Removal requests loading: five skeleton rows under the real header. */
export default function RemovalRequestsLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Removal requests" />
      <DataTable
        caption="Removal requests, loading"
        columns={removalColumns(null)}
        rows={[]}
        rowKey={(r) => r.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
