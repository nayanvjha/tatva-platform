import Link from 'next/link';
import styles from './collections.module.css';

/** G-07 task 5: numbered, crawlable pages for unfiltered listings. */
export function Pager({ base, page, count }: { base: string; page: number; count: number }) {
  if (count <= 1) return null;
  return (
    <nav aria-label="Pages">
      <ul className={styles.pager}>
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
          <li key={n}>
            <Link
              href={n === 1 ? base : `${base}?page=${n}`}
              aria-current={n === page ? 'page' : undefined}
              prefetch={false}
            >
              {n}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
