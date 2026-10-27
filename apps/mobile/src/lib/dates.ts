/**
 * Dates and times as the design sheets write them, always in India time (IST, UTC+5:30, no
 * daylight saving): "Sun 18 Oct 2026" and "5:00 pm". Built by hand rather than with
 * toLocaleString so every engine (Hermes, Node in tests) prints the same thing.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function ist(value: string | Date): Date {
  const ms = typeof value === 'string' ? Date.parse(value) : value.getTime();
  return new Date(ms + IST_OFFSET_MS);
}

/** "Sun 18 Oct 2026". */
export function formatDay(value: string | Date): string {
  const d = ist(value);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "5:00 pm", lower case, no leading zero on the hour. */
export function formatTime(value: string | Date): string {
  const d = ist(value);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

function sameIstDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

/**
 * The thread's day separator (51.4): "Today", "Yesterday", then the full date "Fri 2 Oct 2026".
 */
export function dayLabel(value: string | Date, now: Date = new Date()): string {
  const d = ist(value);
  const today = ist(now);
  if (sameIstDay(d, today)) return 'Today';
  if (sameIstDay(d, new Date(today.getTime() - 86_400_000))) return 'Yesterday';
  return formatDay(value);
}

/** An inbox row's time (51.1): "4:12 pm" today, "Yesterday", then "Sat 3 Oct" (the year when it differs). */
export function inboxTime(value: string | Date, now: Date = new Date()): string {
  const d = ist(value);
  const today = ist(now);
  if (sameIstDay(d, today)) return formatTime(value);
  if (sameIstDay(d, new Date(today.getTime() - 86_400_000))) return 'Yesterday';
  const short = `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === today.getUTCFullYear() ? short : `${short} ${d.getUTCFullYear()}`;
}

/**
 * How long an enquiry has waited (M-01 New enquiries, P-10): "40 min", "5 h", then "3 d"
 * (days PROPOSED). Neutral words, never a countdown.
 */
export function waitingAge(since: string | Date, now: Date = new Date()): string {
  const minutes = Math.max(1, Math.floor((now.getTime() - new Date(since).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** A notice's time (C-15): "4:12 pm" today, then "Sat 3 Oct" (the year when it differs); no "Yesterday". */
export function noticeTime(value: string | Date, now: Date = new Date()): string {
  const d = ist(value);
  const today = ist(now);
  if (sameIstDay(d, today)) return formatTime(value);
  const short = `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === today.getUTCFullYear() ? short : `${short} ${d.getUTCFullYear()}`;
}

/** Whether a notice falls under "Today" in A-13 (IST). */
export function isTodayIst(value: string | Date, now: Date = new Date()): boolean {
  return sameIstDay(ist(value), ist(now));
}
