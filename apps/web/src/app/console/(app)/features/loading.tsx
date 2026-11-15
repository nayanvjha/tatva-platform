import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { FEATURES_COPY, flagColumns } from './columns';

/** Feature status loading: skeleton rows under the real header. */
export default function FeatureStatusLoading() {
  return (
    <>
      <PageHeader eyebrow={FEATURES_COPY.eyebrow} title={FEATURES_COPY.title} />
      <DataTable
        caption="Feature status, loading"
        columns={flagColumns(new Map())}
        rows={[]}
        rowKey={(f) => f.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </>
  );
}
