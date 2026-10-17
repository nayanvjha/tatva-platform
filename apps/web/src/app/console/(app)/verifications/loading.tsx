import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { QUEUE_TABS } from '@/lib/verification-queue';
import { queueColumns } from './columns';
import styles from './queue.module.css';

/**
 * ADM-03 "Loading": five skeleton rows under the real header row and the real tabs (their
 * counts are absent until known); never a blank page. Screen readers hear it once.
 */
export default function VerificationsLoading() {
  return (
    <div className={styles.stack}>
      <p role="status" className="visually-hidden">
        Loading verifications
      </p>
      <PageHeader eyebrow="Waiting on us" title="Verifications" />
      <FilterTabs
        label="Verification status"
        current={undefined}
        tabs={QUEUE_TABS.map((t) => ({ href: '#', label: t.label, value: t.value }))}
      />
      <DataTable
        caption="Verification cases, pending, oldest first, loading"
        columns={queueColumns('pending')}
        rows={[]}
        rowKey={(r) => r.id}
        state="loading"
        empty={{ kind: 'cleared', title: '' }}
      />
    </div>
  );
}
