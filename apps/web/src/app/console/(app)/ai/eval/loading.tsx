import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { EVAL_COPY, evalColumns } from './columns';

/** AI eval loading: skeleton rows under the real header. */
export default function AiEvalLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={EVAL_COPY.title} />
      <DataTable
        caption="Eval runs, loading"
        columns={evalColumns()}
        rows={[]}
        rowKey={(r) => r.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
