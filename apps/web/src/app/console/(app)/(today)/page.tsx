import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import styles from '@/components/admin/console.module.css';

// The console layout's title template applies to child segments only, so this page sets its own.
export const metadata: Metadata = { title: { absolute: 'Today · Tatva operations' } };

/** ADM-02 Today is built in P14 (a placeholder until then, as the alignment plan keeps it). */
export default function ConsoleHome() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Today" />
      <div className={styles.block}>
        <p className={styles.blockBody}>
          Today is built in phase P14. Its queues (verifications, reports, people) arrive with their
          phases. Image review, Categories and Areas are in the menu.
        </p>
        <p className={styles.code}>Error code NOT_BUILT</p>
      </div>
    </>
  );
}
