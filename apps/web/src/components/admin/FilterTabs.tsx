import Link from 'next/link';
import styles from './filter-tabs.module.css';

/** Link tabs for a list filter: the URL is the state, the current one has aria-current. */
export function FilterTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: { href: string; label: string; value: string | undefined }[];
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
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
