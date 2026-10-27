import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { ideaColumns, tagText } from './columns';

/** Ideas loading: five skeleton rows under the real header. */
export default function IdeasLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Ideas" />
      <DataTable
        caption="Photos in Ideas, loading"
        columns={ideaColumns({ tags: tagText, actions: null })}
        rows={[]}
        rowKey={(r) => r.portfolio_image_id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
