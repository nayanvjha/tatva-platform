import { CircleAlert, Clock, Eye } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { StatusPill } from '../ui/Status';
import styles from './operations.module.css';

/**
 * P14 console parts (tatva-admin-operations.html 37.2 to 37.4 and the ADM-02, ADM-25 regions),
 * shared by Today, People and the Person record and shown on the console kit page.
 */

/** The audited-read notice (37.2): quiet caption with the eye icon, never a warning colour. */
export function AuditedNotice({ children }: { children: ReactNode }) {
  return (
    <p className={styles.notice}>
      <Eye size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Lateness is the warning pill with a clock and words, never red (ops spec "Colour"). */
export function LatePill({ label = 'Past 24 h' }: { label?: string }) {
  return <StatusPill tone="warning" icon={Clock} label={label} />;
}

/**
 * A labelled region (x-region): a title-3 heading (a link when the queue has its own page), the
 * count line and lateness, then a body, a compact table and a foot link, each optional.
 */
export function Region({
  title,
  href,
  level = 2,
  line,
  late,
  body,
  table,
  foot,
  children,
}: {
  title: string;
  href?: string;
  level?: 2 | 3;
  line?: ReactNode;
  late?: number;
  body?: ReactNode;
  table?: ReactNode;
  foot?: { href: string; label: string };
  children?: ReactNode;
}) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <section className={styles.region} aria-label={title}>
      <div className={styles.regionHead}>
        <H>{href ? <Link href={href}>{title}</Link> : title}</H>
        {line ? <span className={styles.small}>{line}</span> : null}
        {late ? <LatePill label={`${late} past 24 hours`} /> : null}
      </div>
      {body || children ? <div className={styles.regionBody}>{body ?? children}</div> : null}
      {table ? <div className={styles.regionTable}>{table}</div> : null}
      {foot ? (
        <div className={styles.regionFoot}>
          <Link href={foot.href}>{foot.label}</Link>
        </div>
      ) : null}
    </section>
  );
}

/** A region's own failure (Today "One section failed"): the line and a secondary "Try again". */
export function RegionError({ text, action }: { text: string; action: ReactNode }) {
  return (
    <div className={styles.retry} role="status">
      <CircleAlert size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      <span className={styles.small}>{text}</span>
      {action}
    </div>
  );
}

export interface MiniColumn<Row> {
  key: string;
  label: ReactNode;
  end?: boolean;
  render: (row: Row) => ReactNode;
}

/** A compact table inside a region: real headers, no toolbar, pager or sorting. */
export function MiniTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  focusedKey,
  rowProps,
}: {
  caption: string;
  columns: MiniColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** The row j and k moved to (bronze rules above and below). */
  focusedKey?: string | null;
  rowProps?: (row: Row) => Record<string, string>;
}) {
  return (
    <table className={styles.mini}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.end ? styles.end : undefined}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const key = rowKey(row);
          return (
            <tr key={key} data-focused={focusedKey === key || undefined} {...rowProps?.(row)}>
              {columns.map((c) => (
                <td key={c.key} className={c.end ? styles.end : undefined}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A record panel (x-region with its title as h3). */
export function Panel({
  title,
  children,
  table = false,
}: {
  title: string;
  children: ReactNode;
  /** The child is a table that runs edge to edge. */
  table?: boolean;
}) {
  return (
    <Region
      title={title}
      level={3}
      body={table ? undefined : children}
      table={table ? children : undefined}
    />
  );
}

/** Label and value pairs (x-kv) as a description list. */
export function KeyValues({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className={styles.kv}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const HISTORY_FOOT = 'The full audit log is read from the command line at launch.';

/**
 * A history panel (37.4): one small line per action, newest first, an optional caption under the
 * title, no pills or colour (history is not current status), and the PROPOSED footer line.
 */
export function HistoryPanel({
  title,
  caption,
  rows,
  empty,
  foot = true,
}: {
  title: string;
  caption?: string;
  rows: { line: string; detail?: string }[];
  empty: string;
  foot?: boolean;
}) {
  return (
    <section className={styles.region} aria-label={title}>
      <div className={styles.regionHead}>
        <h3>{title}</h3>
      </div>
      {caption ? (
        <div className={styles.regionBody}>
          <p className={styles.caption}>{caption}</p>
        </div>
      ) : null}
      {rows.length > 0 ? (
        <ul className={styles.hist}>
          {rows.map((r, i) => (
            <li key={`${i}-${r.line}`}>
              <span className={styles.small}>{r.line}</span>
              {r.detail ? <span className={styles.caption}>{r.detail}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.regionBody}>
          <p className={styles.small}>{empty}</p>
        </div>
      )}
      {foot ? <p className={`${styles.caption} ${styles.histFoot}`}>{HISTORY_FOOT}</p> : null}
    </section>
  );
}

/** "What happens" and "Who is told" lists inside a dialog (ops sheet `wh`). */
export function WhatHappens({ title, items }: { title: string; items: string[] }) {
  return (
    <div className={styles.whatHappens}>
      <p className={styles.label}>{title}</p>
      <ul className={styles.list}>
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
