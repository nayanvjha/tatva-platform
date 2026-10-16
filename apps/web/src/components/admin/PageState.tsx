import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonClass } from '../ui/button-class';
import styles from './console.module.css';

/**
 * Page states (admin shell 38.2, x-block): not available, forbidden by role, page error and the
 * placeholders of later phases. The shell stays; the block sits top-left where the PageHeader
 * would be, max 720: eyebrow, the page's h1, one body line, one small button (and an optional
 * link), then the error code for quoting to the developer. No illustration, nothing centred.
 */
export function PageState({
  eyebrow,
  title,
  children,
  action,
  link,
  code,
}: {
  eyebrow: ReactNode;
  title: string;
  children: ReactNode;
  action?: { href: string; label: string };
  link?: { href: string; label: string };
  code: string;
}) {
  return (
    <section className={styles.block} aria-labelledby="page-state-title">
      <p className="t-eyebrow t-tertiary">{eyebrow}</p>
      <h1 id="page-state-title" className="t-title-1">
        {title}
      </h1>
      <p className={styles.blockBody}>{children}</p>
      {action || link ? (
        <span className={styles.blockActions}>
          {action ? (
            <Link href={action.href} className={buttonClass('primary', 'sm')}>
              {action.label}
            </Link>
          ) : null}
          {link ? <Link href={link.href}>{link.label}</Link> : null}
        </span>
      ) : null}
      <p className={styles.code}>Error code {code}</p>
    </section>
  );
}
