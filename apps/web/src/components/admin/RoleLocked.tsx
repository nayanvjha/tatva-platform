import { useId, type ReactNode } from 'react';
import styles from './console.module.css';

/** The role line the sheets print under a control a role may not use. */
export const SUPER_LINE = 'Requires Super admin role';

/**
 * In-page forbidden (admin shell 38.2, x-ctl): the control stays visible and disabled, with a
 * small tertiary line directly under it that is also its accessible description.
 */
export function RoleLocked({
  line = SUPER_LINE,
  children,
}: {
  line?: string;
  children: (describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <span className={styles.ctl}>
      {children(id)}
      <span id={id} className={styles.roleLine}>
        {line}
      </span>
    </span>
  );
}
