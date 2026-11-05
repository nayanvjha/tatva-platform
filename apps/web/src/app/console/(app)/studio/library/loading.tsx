import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { assetColumns } from './columns';

/** ADM-30 loading: skeleton rows under the real header and columns. */
export default function LibraryLoading() {
  return (
    <>
      <PageHeader eyebrow="Platform / Studio" title="Library" />
      <DataTable
        caption="Library assets, loading"
        columns={assetColumns(new Map(), new Map())}
        rows={[]}
        rowKey={(a) => a.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
