import { ArrowDown, ArrowUp, ArrowUpDown, CircleAlert, CircleCheck, Search } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ButtonLink } from './Button';
import styles from './ui.module.css';

export interface Column<Row> {
  key: string;
  label: ReactNode;
  /** Numbers and ages are right-aligned with tabular numerals. */
  align?: 'start' | 'end';
  sortable?: boolean;
  /** Below 1280 px (the 1024 frame) the column leaves the table (admin shell, ADM-14 and ADM-15). */
  wide?: boolean;
  /** Long text wraps to two lines instead of widening the table (a 60-character name). */
  wrap?: boolean;
  render: (row: Row) => ReactNode;
}

export type TableState = 'ready' | 'loading' | 'error';

/**
 * What the table says when it has no rows (admin shell 38.1). `cleared` is good news (success
 * tick), `filtered` and `search` are neutral (nothing was cleared), `error` names the read that
 * failed. The real column headers and the toolbar stay in every state.
 */
export interface TableMessage {
  kind: 'cleared' | 'filtered' | 'search' | 'error';
  title: string;
  line?: string;
  action?: ReactNode;
}

const MESSAGE_ICON = {
  cleared: CircleCheck,
  filtered: CircleAlert,
  search: Search,
  error: CircleAlert,
} as const;

/** The region error every console list uses (QA-05: its "Try again" is secondary). */
export function loadFailed(title: string, retryHref: string): TableMessage {
  return {
    kind: 'error',
    title,
    line: 'Try again. If it keeps failing, tell the developer the time it happened.',
    action: (
      <ButtonLink href={retryHref} size="sm">
        Try again
      </ButtonLink>
    ),
  };
}

/** "No results for these filters" with "Clear filters" (admin shell 38.1). */
export function noResults(clearHref: string): TableMessage {
  return {
    kind: 'filtered',
    title: 'No results for these filters',
    action: (
      <ButtonLink href={clearHref} size="sm">
        Clear filters
      </ButtonLink>
    ),
  };
}

/**
 * DataTable (06 §12.44, kit k-table): server-rendered; sorting and paging are links, so the URL
 * is the state. One bordered box holds the toolbar (admin SearchField and the result count), a
 * real <table> with column headers and aria-sort, and the pager with Previous and Next. Loading
 * draws five skeleton rows under the real headers and hides the count and pager. The first
 * column stays fixed when the table scrolls sideways below 1024 px. `highlight` holds the subtle
 * ground on the row just saved, for the toast's 4 seconds.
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
  empty,
  error,
  toolbar,
  resultCount,
  pager,
  highlight,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** Where the first cell links; without it the first cell is plain text. */
  rowHref?: (row: Row) => string | null;
  sort?: { key: string; dir: 'asc' | 'desc' };
  sortHref?: (key: string, dir: 'asc' | 'desc') => string;
  state?: TableState;
  empty: TableMessage;
  error?: TableMessage;
  toolbar?: ReactNode;
  resultCount?: string | null;
  pager?: { range: string | null; prevHref?: string | null; nextHref?: string | null };
  highlight?: string | null;
}) {
  const [first, ...rest] = columns;
  const message = state === 'error' ? error : state === 'ready' && rows.length === 0 ? empty : null;
  const Icon = message ? MESSAGE_ICON[message.kind] : null;
  const colClass = (c: Column<Row>) =>
    [c.align === 'end' ? styles.end : '', c.wide ? styles.wide : '', c.wrap ? styles.wrapCell : '']
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className={`${styles.table} ${styles.frame}`}>
      {toolbar || resultCount ? (
        <div className={styles.toolbar}>
          {toolbar}
          {resultCount && state === 'ready' ? (
            <span className={styles.count}>{resultCount}</span>
          ) : null}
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
                  <th key={c.key} scope="col" aria-sort={ariaSort} className={colClass(c)}>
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
            {state === 'loading' ? (
              Array.from({ length: 5 }, (_, i) => (
                <tr key={i} aria-hidden="true">
                  {columns.map((c, j) => (
                    <td key={c.key} className={colClass(c)}>
                      <span className={`${styles.bone} ${j === 0 ? styles.boneLong : ''}`} />
                    </td>
                  ))}
                </tr>
              ))
            ) : message && Icon ? (
              <tr>
                <td colSpan={columns.length} className={styles.emptyCell}>
                  <div role={message.kind === 'error' ? 'alert' : undefined}>
                    <span className={styles.emptyIcon} data-kind={message.kind} aria-hidden="true">
                      <Icon size={24} strokeWidth={1.5} absoluteStrokeWidth />
                    </span>
                    <p className="t-title-3">{message.title}</p>
                    {message.line ? <p className={styles.emptyLine}>{message.line}</p> : null}
                    {message.action}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const key = rowKey(row);
                const href = rowHref?.(row);
                return (
                  <tr key={key} className={highlight === key ? styles.changed : undefined}>
                    {first ? (
                      <td className={colClass(first)}>
                        {href ? (
                          <Link className={styles.rowLink} href={href}>
                            {first.render(row)}
                          </Link>
                        ) : (
                          first.render(row)
                        )}
                      </td>
                    ) : null}
                    {rest.map((c) => (
                      <td key={c.key} className={colClass(c)}>
                        {c.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {pager?.range && state === 'ready' && rows.length > 0 ? (
        <nav className={styles.pager} aria-label="Pages">
          <span className={styles.count}>{pager.range}</span>
          <span className={styles.pagerButtons}>
            <ButtonLink href={pager.prevHref ?? '#'} size="sm" disabled={!pager.prevHref}>
              Previous
            </ButtonLink>
            <ButtonLink href={pager.nextHref ?? '#'} size="sm" disabled={!pager.nextHref}>
              Next
            </ButtonLink>
          </span>
        </nav>
      ) : null}
    </div>
  );
}
