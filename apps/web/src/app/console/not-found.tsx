import { NotAvailable } from '@/components/states/NotAvailable';
import styles from '../not-found.module.css';

/** G-03 task 10: a console address that matches nothing (outside the signed-in shell). */
export default function ConsoleSegmentNotFound() {
  return (
    <main id="content" className={styles.main}>
      <NotAvailable title="This page isn't available." code="NOT_FOUND">
        It may have been removed, or the link may be wrong.
      </NotAvailable>
    </main>
  );
}
