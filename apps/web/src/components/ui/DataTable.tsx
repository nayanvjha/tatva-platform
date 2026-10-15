import { ArrowDown, ArrowUp, ArrowUpDown, CircleAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { EmptyState } from '../states/EmptyState';
import { ButtonLink } from './Button';
import styles from './ui.module.css';

export interface Column<Row> {
  key: string;
  label: string;
  /** Numbers and ages are right-aligned with tabular numerals. */
  align?: 'start' | 'end';
  sortable?: boolean;
  render: (row: Row) => ReactNode;
}

export type TableState = 'ready' | 'loading' | 'error';

/**
 * DataTable (06 §12.44): server-rendered; sorting and paging are links, so the URL is the state.
 * A real <table> with column headers and aria-sort; the first cell holds the row link; the first
 * column stays fixed when the table scrolls sideways below 1024 px. States: loading (5 skeleton
 * rows), empty, filtered empty, error. As the kit draws it (k-table), the toolbar (admin
 * SearchField, 44, and the result count), the table and the pager share one bordered box.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  rowHref,
  sort,
  sortHref,
  state = 'ready',
  filtered = false,
  clearFiltersHref,
  empty,
  toolbar,
  resultCount,
  pager,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** Where the first cell links; without it the first cell is plain text. */
  rowHref?: (row: Row) => string;
  sort?: { key: string; dir: 'asc' | 'desc' };
  sortHref?: (key: string, dir: 'asc' | 'desc') => string;
  state?: TableState;
  filtered?: boolean;
  clearFiltersHref?: string;
  empty: { title: string; body: string };
  toolbar?: ReactNode;
  resultCount?: string;
  pager?: { range: string; prevHref?: string; nextHref?: string };
}) {
  if (state === 'error') {
    return (
      <div className={styles.table} role="alert">
        <EmptyState icon={CircleAlert} title="We could not load this list" headingLevel={2}>
          Refresh the page to try again. If it keeps failing, tell the developer the time it
          happened.
        </EmptyState>
      </div>
    );
  }
  if (state === 'ready' && rows.length === 0) {
    return (
      <div className={`${styles.table} ${styles.frame}`}>
        {toolbar || resultCount ? (
          <div className={styles.toolbar}>
            {toolbar}
            {resultCount ? <span className={styles.count}>{resultCount}</span> : null}
          </div>
        ) : null}
        <div className={styles.emptyCell}>
          {filtered ? (
            <EmptyState
              icon={CircleAlert}
              title="No results for these filters"
              action={
                clearFiltersHref ? (
                  <ButtonLink href={clearFiltersHref}>Clear filters</ButtonLink>
                ) : undefined
              }
            >
              Try fewer filters or a different search.
            </EmptyState>
          ) : (
            <EmptyState icon={CircleAlert} title={empty.title}>
              {empty.body}
            </EmptyState>
          )}
        </div>
      </div>
    );
  }

  const [first, ...rest] = columns;
  return (
    <div className={`${styles.table} ${styles.frame}`}>
      {toolbar || resultCount ? (
        <div className={styles.toolbar}>
          {toolbar}
          {resultCount ? <span className={styles.count}>{resultCount}</span> : null}
        </div>
      ) : null}
      <div className={styles.scroller}>
        <table className={styles.grid} aria-busy={state === 'loading' || undefined}>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                const ariaSort = active
                  ? sort.dir === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : c.sortable
                    ? 'none'
                    : undefined;
                const nextDir = active && sort.dir === 'asc' ? 'desc' : 'asc';
                const SortIcon = active ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={c.align === 'end' ? styles.end : undefined}
                  >
                    {c.sortable && sortHref ? (
                      <Link className={styles.sortLink} href={sortHref(c.key, nextDir)}>
                        {c.label}
                        <SortIcon
                          size={16}
                          strokeWidth={1.5}
                          absoluteStrokeWidth
                          aria-hidden="true"
                        />
                      </Link>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {state === 'loading'
              ? Array.from({ length: 5 }, (_, i) => (
                  <tr key={i} aria-hidden="true">
                    {columns.map((c) => (
                      <td key={c.key}>
                        <span className={styles.bone} />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => (
                  <tr key={rowKey(row)}>
                    {first ? (
                      <td>
                        {rowHref ? (
                          <Link className={styles.rowLink} href={rowHref(row)}>
                            {first.render(row)}
                          </Link>
                        ) : (
                          first.render(row)
                        )}
                      </td>
                    ) : null}
                    {rest.map((c) => (
                      <td key={c.key} className={c.align === 'end' ? styles.end : undefined}>
                        {c.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {pager ? (
        <nav className={styles.pager} aria-label="Pages">
          <span className={styles.count}>{pager.range}</span>
          <span>
            {pager.prevHref ? (
              <ButtonLink href={pager.prevHref} size="sm">
                Previous
              </ButtonLink>
            ) : null}{' '}
            {pager.nextHref ? (
              <ButtonLink href={pager.nextHref} size="sm">
                Next
              </ButtonLink>
            ) : null}
          </span>
        </nav>
      ) : null}
    </div>
  );
}
