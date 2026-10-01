import type { ReactNode } from 'react';
import styles from './page-header.module.css';

/** Console page header: eyebrow crumb, the page's single h1 (title-1), optional actions. */
export function PageHeader({
  eyebrow,
  title,
  actions,
}: {
  eyebrow: string;
  title: string;
  actions?: ReactNode;
}) {
  return (
    <div className={styles.header}>
      <div className={styles.titles}>
        <span className="t-eyebrow t-tertiary">{eyebrow}</span>
        <h1 className="t-title-1">{title}</h1>
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
