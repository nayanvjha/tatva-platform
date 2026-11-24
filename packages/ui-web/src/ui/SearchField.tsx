import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import { useId } from 'react';
import styles from './display.module.css';

/**
 * Admin SearchField (kit 40.11, admin variant): 44 high, radius 14, no shadow, search icon 16,
 * small 14/22 text, for the DataTable toolbar. A GET form, so the URL is the state and it works
 * without script; `keep` carries the other query parameters (tab, sort). `clearHref` shows a
 * 44 "Clear search" control when there is a query.
 */
export function SearchField({
  label,
  name = 'q',
  defaultValue,
  placeholder,
  action,
  keep = {},
  clearHref,
}: {
  label: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  /** Where the form submits; defaults to the current path. */
  action?: string;
  keep?: Record<string, string | undefined>;
  clearHref?: string;
}) {
  const id = useId();
  return (
    <form role="search" action={action} method="get" className={styles.search}>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <Icon name="search" size={16} />
      <input
        id={id}
        name={name}
        type="search"
        className={styles.searchInput}
        defaultValue={defaultValue}
        placeholder={placeholder}
        autoComplete="off"
      />
      {Object.entries(keep).map(([k, v]) =>
        v === undefined ? null : <input key={k} type="hidden" name={k} value={v} />,
      )}
      {clearHref && defaultValue ? (
        <Link href={clearHref} className={styles.searchClear} aria-label="Clear search">
          <Icon name="close" size={16} />
        </Link>
      ) : null}
    </form>
  );
}
