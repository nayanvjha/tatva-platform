/**
 * List rules shared by the console tables (admin shell 38.1, 38.5): tabs and search in the URL,
 * pages of at most 50 with Previous and Next and the range ("1 to 16 of 16"), and the console's
 * date formats. The taxonomy lists are small (tens of rows) and are filtered on the web server.
 */
export const PAGE_SIZE = 50;

/** One query value from Next.js search params (a repeated key keeps its first value). */
export function param(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v === undefined || v === '' ? undefined : v;
}

/** A path with only the defined, non-empty parameters, in a stable order. */
export function hrefWith(path: string, params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export interface Page<T> {
  rows: T[];
  total: number;
  /** "1 to 16 of 16", or null when there are no rows. */
  range: string | null;
  page: number;
  hasPrev: boolean;
  hasNext: boolean;
}

/** Page `n` (1-based) of the rows; a page past the end shows the last page. */
export function pageOf<T>(rows: T[], n: number | undefined, size = PAGE_SIZE): Page<T> {
  const total = rows.length;
  const last = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(n ?? 1) || 1), last);
  const start = (page - 1) * size;
  const slice = rows.slice(start, start + size);
  return {
    rows: slice,
    total,
    range: total === 0 ? null : `${start + 1} to ${start + slice.length} of ${total}`,
    page,
    hasPrev: page > 1,
    hasNext: page < last,
  };
}

/** Case- and accent-insensitive "contains", for the toolbar search. */
export function matches(haystack: (string | null | undefined)[], query: string | undefined) {
  if (!query) return true;
  const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const q = fold(query);
  return haystack.some((h) => h && fold(h).includes(q));
}

/** Names in the order a person reads them: "Sector 9" before "Sector 10". */
export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });

const TZ = 'Asia/Kolkata';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PARTS = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: TZ,
});

/** Calendar parts in India time, without locale spellings that vary by ICU ("Sept"). */
function partsOf(iso: string) {
  const parts = Object.fromEntries(
    PARTS.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return {
    day: Number(parts.day),
    month: MONTHS[Number(parts.month) - 1] ?? '',
    year: parts.year ?? '',
    weekday: DAYS.find((d) => parts.weekday?.startsWith(d)) ?? '',
    hour: parts.hour ?? '',
    minute: parts.minute ?? '',
    period: (parts.dayPeriod ?? '').toLowerCase(),
  };
}

/** "28 Sep 2026" (tables). */
export function shortDate(iso: string | null): string {
  if (!iso) return '';
  const p = partsOf(iso);
  return `${p.day} ${p.month} ${p.year}`;
}

/** "Sat 3 Oct 2026" (record headers). */
export function longDate(iso: string): string {
  return `${partsOf(iso).weekday} ${shortDate(iso)}`;
}

/** "3:05 pm". */
export function timeOfDay(iso: string): string {
  const p = partsOf(iso);
  return `${p.hour}:${p.minute} ${p.period}`;
}

/** A wait as the queues show it: "6 h" under two days, then "3 d". */
export function waitText(iso: string, now = Date.now()): string {
  const hours = Math.max(0, Math.floor((now - Date.parse(iso)) / 3_600_000));
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** Past the 24-hour mark (rail badge and the "Past 24 h" pill). */
export const past24h = (iso: string, now = Date.now()) => now - Date.parse(iso) > 86_400_000;
