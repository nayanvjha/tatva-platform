import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './states.module.css';

/** 06 §12.37 ErrorState, "not available" variant: what happened, what to do, the code. */
export function NotAvailable({
  title,
  children,
  code,
  action,
}: {
  title: string;
  children: ReactNode;
  code: string;
  action?: ReactNode;
}) {
  return (
    <section className={styles.state} aria-labelledby="not-available-title">
      <span className={`${styles.icon} ${styles.iconDanger}`} aria-hidden="true">
        <CircleAlert size={24} strokeWidth={1.5} absoluteStrokeWidth />
      </span>
      <h1 id="not-available-title" className="t-title-2">
        {title}
      </h1>
      <p className={styles.body}>{children}</p>
      {action}
      <p className={styles.code}>Code: {code}</p>
    </section>
  );
}
