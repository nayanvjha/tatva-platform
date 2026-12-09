/**
 * MVP-T34: the weekly funnel and KPI export as CSV (7 Dec plan, doc 06). The columns follow the
 * funnel order: signed in, project, plan, enquiry, estimate, accepted. Counts only, so no cell can
 * carry a name or free text; every value is still checked to be a whole number.
 */
export interface WeeklyKpiRow {
  week_start: string;
  signed_in: number;
  new_members: number;
  home_projects: number;
  plans: number;
  enquiries: number;
  estimates_sent: number;
  estimates_accepted: number;
}

export const WEEKLY_KPI_COLUMNS: readonly { key: keyof WeeklyKpiRow; label: string }[] = [
  { key: 'week_start', label: 'Week starting (Monday, India time)' },
  { key: 'signed_in', label: 'Members signed in' },
  { key: 'new_members', label: 'New members' },
  { key: 'home_projects', label: 'Home projects created' },
  { key: 'plans', label: 'Plans created' },
  { key: 'enquiries', label: 'Enquiries sent' },
  { key: 'estimates_sent', label: 'Estimates sent' },
  { key: 'estimates_accepted', label: 'Estimates accepted' },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One header line and one line per week, CRLF line ends (RFC 4180), oldest week first. */
export function weeklyKpiCsv(rows: readonly WeeklyKpiRow[]): string {
  const lines = [WEEKLY_KPI_COLUMNS.map((c) => c.label).join(',')];
  for (const row of rows) {
    lines.push(
      WEEKLY_KPI_COLUMNS.map(({ key }) => {
        const v = row[key];
        if (key === 'week_start') {
          if (typeof v !== 'string' || !DATE.test(v))
            throw new Error(`bad week_start ${String(v)}`);
          return v;
        }
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0)
          throw new Error(`bad count ${key}`);
        return String(v);
      }).join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The download name for a range, e.g. `tatva-weekly-kpi-2026-11-16-to-2026-12-07.csv`. */
export function weeklyKpiFileName(rows: readonly WeeklyKpiRow[]): string {
  if (rows.length === 0) return 'tatva-weekly-kpi.csv';
  return `tatva-weekly-kpi-${rows[0]!.week_start}-to-${rows[rows.length - 1]!.week_start}.csv`;
}
