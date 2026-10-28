import { PageHeader } from '@/components/admin/PageHeader';
import { Region } from '@/components/admin/Operations';
import styles from '@/components/admin/operations.module.css';
import { Skeleton } from '@/components/ui/Skeleton';

/** ADM-02 Loading: the real header and section names, a skeleton sentence and static rows. */
export default function TodayLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Today" />
      <div className={styles.today} aria-busy="true">
        <Skeleton lines={1} label="Loading today's queues" />
        {['Verifications', 'Reports', 'Held images'].map((t) => (
          <Region
            key={t}
            title={t}
            body={<Skeleton lines={3} label={`Loading ${t.toLowerCase()}`} />}
          />
        ))}
      </div>
    </>
  );
}
