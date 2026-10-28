import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';

const COLUMNS = ['Type', 'Reason', 'Severity', 'Subject', 'Reporters', 'Waiting'].map((label) => ({
  key: label,
  label,
  render: () => null,
}));

/** ADM-21 Loading: five static skeleton rows under the real header. */
export default function ReportsLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Reports" />
      <DataTable
        caption="Reports, loading"
        columns={COLUMNS}
        rows={[]}
        rowKey={() => ''}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
