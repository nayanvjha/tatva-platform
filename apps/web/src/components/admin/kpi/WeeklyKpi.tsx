import type { AdminWeeklyKpi } from '@tatva/contracts';
import { WEEKLY_KPI_COLUMNS, weeklyKpiCsv, weeklyKpiFileName } from '@tatva/core';
import Link from 'next/link';
import styles from '@/components/admin/console.module.css';

/** The ranges the console offers: two months, a quarter, half a year. */
export const KPI_RANGES = [8, 13, 26] as const;
export type KpiRange = (typeof KPI_RANGES)[number];

/** `?weeks=` from the address, or 8 when it is missing or not one of the offered ranges. */
export function kpiRange(raw: string | string[] | undefined): KpiRange {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return (KPI_RANGES as readonly number[]).includes(n) ? (n as KpiRange) : 8;
}

/**
 * MVP-T34: the weekly funnel, oldest week first, and the CSV of exactly what is on screen. The
 * download is built in the page from the same answer, so the file and the table cannot differ.
 */
export function WeeklyKpi({ kpi, weeks }: { kpi: AdminWeeklyKpi; weeks: KpiRange }) {
  const csv = weeklyKpiCsv(kpi.weeks);
  const generated = new Date(kpi.generated_at).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (
    <>
      <div className={styles.actions}>
        <nav aria-label="Weeks shown">
          {KPI_RANGES.map((n) => (
            <Link
              key={n}
              href={`/ops/kpi?weeks=${n}`}
              aria-current={n === weeks ? 'page' : undefined}
              className={styles.linkButton}
            >
              {`${n} weeks`}
            </Link>
          ))}
        </nav>
        <a
          className={styles.linkButton}
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
          download={weeklyKpiFileName(kpi.weeks)}
          data-testid="kpi-download"
        >
          Download CSV
        </a>
      </div>
      <p>{`Counted at ${generated}, India time. The last row is the week in progress.`}</p>
      <table className={styles.table}>
        <caption className={styles.srOnly}>Weekly funnel counts, oldest week first</caption>
        <thead>
          <tr>
            {WEEKLY_KPI_COLUMNS.map((c) => (
              <th key={c.key} scope="col">
                {c.key === 'week_start' ? 'Week starting' : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kpi.weeks.map((w) => (
            <tr key={w.week_start}>
              <th scope="row">{w.week_start}</th>
              <td>{w.signed_in}</td>
              <td>{w.new_members}</td>
              <td>{w.home_projects}</td>
              <td>{w.plans}</td>
              <td>{w.enquiries}</td>
              <td>{w.estimates_sent}</td>
              <td>{w.estimates_accepted}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
