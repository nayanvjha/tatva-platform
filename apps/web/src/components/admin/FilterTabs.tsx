import Link from 'next/link';
import styles from './filter-tabs.module.css';

/**
 * FilterTabs (kit .k-filtertabs): underline text tabs above a table, each with an optional count
 * in a neutral badge. The URL is the state: the tabs are links and the current one has
 * aria-current. The count is part of the link's name ("Pending, 12").
 */
export function FilterTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: { href: string; label: string; value: string | undefined; count?: number }[];
  current: string | undefined;
}) {
  return (
    <nav aria-label={label} className={styles.tabs}>
      {tabs.map((t) => (
        <Link
          key={t.label}
          href={t.href}
          className={styles.tab}
          aria-current={t.value === current ? 'page' : undefined}
          aria-label={t.count === undefined ? undefined : `${t.label}, ${t.count}`}
        >
          {t.label}
          {t.count === undefined ? null : (
            <span className={styles.count} aria-hidden="true">
              {t.count > 99 ? '99+' : t.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
