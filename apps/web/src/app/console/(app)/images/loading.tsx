import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { imageColumns } from './columns';

/** Image review loading: five skeleton rows under the real header. */
export default function ImagesLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Image review" />
      <DataTable
        caption="Images waiting for review, loading"
        columns={imageColumns(null)}
        rows={[]}
        rowKey={(i) => i.file_id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
