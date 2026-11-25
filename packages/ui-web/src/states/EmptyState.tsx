import { Icon, type IconName } from '@tatva/icons/web';
import type { ReactNode } from 'react';
import styles from './states.module.css';

/** 06 §12.36: icon in a 64 px circle, title-2, one line of body, at most one action. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  headingLevel = 2,
}: {
  icon: IconName;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <section className={styles.state}>
      <span className={styles.icon} aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <Heading className="t-title-2">{title}</Heading>
      <p className={styles.body}>{children}</p>
      {action}
    </section>
  );
}
