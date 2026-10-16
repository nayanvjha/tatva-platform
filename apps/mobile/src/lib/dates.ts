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
