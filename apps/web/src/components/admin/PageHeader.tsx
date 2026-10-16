import type { ReactNode } from 'react';
import styles from './page-header.module.css';

/**
 * Console page header (kit PageHeader, admin shell 31.2): the eyebrow names the rail group
 * ("Waiting on us", "Platform"; on a case, "Group / Parent" with the parent as a link), then the
 * page's single h1 in title-1, an optional description or meta row, and at most one primary in
 * the actions slot at size sm 40. List pages have no rule; a case page draws the rule under the
 * header (`ruled`) because a sticky bar follows.
 */
export function PageHeader({
  eyebrow,
  title,
  actions,
  description,
  ruled = false,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  description?: ReactNode;
  ruled?: boolean;
}) {
  return (
    <div className={`${styles.header} ${ruled ? styles.ruled : ''}`}>
      <div className={styles.titles}>
        <span className="t-eyebrow t-tertiary">{eyebrow}</span>
        <h1 className="t-title-1">{title}</h1>
        {description ? <div className={styles.description}>{description}</div> : null}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
