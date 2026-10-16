import { longDate, timeOfDay } from '@/lib/admin-list';

/**
 * Age formats for the queue (ADM-03 "Age specimens", PROPOSED): minutes under an hour, hours
 * from 1 to 47, then days and hours ("3 d 4 h"). Whole units, rounded down.
 */
export function ageText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  const hours = Math.floor(s / 3600);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/** Past the 24-hour mark: the "Past 24 h" pill (never on the Needs more tab). */
export const isLate = (seconds: number) => seconds > 24 * 3600;

/** "Fri 2 Oct 2026, 5:00 am". */
export const exactTime = (iso: string) => `${longDate(iso)}, ${timeOfDay(iso)}`;

/**
 * The tooltip on the age: when the case was submitted, or for a case whose new copy arrived,
 * when the new copy was received (the clock counts from it).
 */
export function ageTooltip(submittedAt: string, replacedAt: string | null): string {
  return replacedAt
    ? `New copy received ${exactTime(replacedAt)}`
    : `Submitted ${exactTime(submittedAt)}`;
}
