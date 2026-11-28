import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { runColumns, RUNS_COPY } from './columns';

/** AI runs loading: five skeleton rows under the real header. */
export default function AiRunsLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={RUNS_COPY.title} />
      <DataTable
        caption="Tatva AI runs, loading"
        columns={runColumns()}
        rows={[]}
        rowKey={(r) => r.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
