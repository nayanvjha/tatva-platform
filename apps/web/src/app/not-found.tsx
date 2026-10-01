import { NotAvailable } from '@/components/states/NotAvailable';
import styles from './not-found.module.css';

/** Anything that matches no surface route (including cross-host paths). */
export default function NotFound() {
  return (
    <main id="content" className={styles.main}>
      <NotAvailable title="This page is not available" code="NOT_FOUND">
        Check the address and try again.
      </NotAvailable>
    </main>
  );
}
