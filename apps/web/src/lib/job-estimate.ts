import type { Estimate, EstimateLine, EstimateStaleness, EstimateSummary } from '@tatva/contracts';
import { inr } from '@/lib/project-record-admin';

/**
 * MVP-T28: the homeowner's estimate on the web, read with the phone's own words (apps/mobile
 * project-record copy, ESTIMATE), so one version reads the same on both. Nothing here decides who may
 * act: the API does (accept and decline refuse anything but the newest sent version with the total
 * the homeowner saw, and a version whose plan changed).
 */
export const ESTIMATE_COPY = {
  heading: 'Estimate',
  versions: 'Versions',
  version: (v: number) => `Version ${v}`,
  current: 'newest',
  sent: (day: string) => `sent ${day}`,
  acceptedOn: (v: number, day: string) => `Version ${v}, accepted ${day}`,
  loading: 'Loading the estimate',
  failed: 'The estimate could not be loaded. Try again later.',
  none: 'No estimate has been sent yet.',
  wholeJob: 'Whole job',
  lines: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`,
  item: 'Item',
  quantity: 'Quantity',
  rate: 'Rate',
  amount: 'Amount',
  noRate: 'No rate',
  subtotal: 'Subtotal',
  gstAdded: (rate: string, by: string) => `GST at ${rate}%, added by ${by}`,
  gstIncluded: (rate: string, by: string) => `GST at ${rate}%, included by ${by}`,
  gstNone: 'GST',
  gstNotAdded: 'Not added',
  total: 'Estimate total',
  agreedTotal: 'Agreed amount',
  termsBy: (name: string) => `Payment terms, written by ${name}`,
  termsNone: 'No payment terms were written.',
  milestones: 'Milestones in this version',
  milestoneLine: (title: string, day: string) => `${title}, planned for ${day}`,
  changeReason: (first: string) => `Reason from ${first}`,
  readIt: 'Read the estimate',
  status: {
    sent: 'Waiting for you',
    accepted: 'Accepted',
    declined: 'You asked for changes',
    withdrawn: 'A newer version replaced this one',
    superseded: 'A newer version replaced this one',
    draft: 'Not sent',
  } as Readonly<Record<Estimate['status'], string>>,
  declinedBody: (first: string) => `${first} can send a new version. This one stays in the record.`,
  planChangedTitle: 'Plan changed since this estimate',
  planChangedBody: (first: string) =>
    `Some measured quantities or codes changed. ${first} needs to recalculate and send it again before it can be accepted.`,
  planLineChange: (label: string, from: number | null, to: number | null, unit: string) =>
    `${label}: ${from ?? 'none'} ${unit} before, ${to ?? 'none'} ${unit} now`,
  planCodeChange: (label: string, from: string | null, to: string | null) =>
    `${label}: code ${from ?? 'none'} before, ${to ?? 'none'} now`,
  notVerified: (first: string) =>
    `${first} isn't taking new projects right now, so this estimate cannot be accepted. You can still decline it or keep talking in the chat.`,
} as const;

/** "8 Dec 2026", as the phone writes a day. */
export function dayText(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/** Lines grouped by room in first-seen order; a line with no room goes under "Whole job" (phone). */
export function roomsOf(lines: readonly EstimateLine[]): { room: string; lines: EstimateLine[] }[] {
  const groups = new Map<string, EstimateLine[]>();
  for (const l of lines) {
    const room = l.room?.trim() || ESTIMATE_COPY.wholeJob;
    groups.set(room, [...(groups.get(room) ?? []), l]);
  }
  return [...groups.entries()].map(([room, ls]) => ({ room, lines: ls }));
}

/** The versions the homeowner can open, newest first. Drafts are never shown to the homeowner. */
export function shownVersions(list: readonly EstimateSummary[]): EstimateSummary[] {
  return list.filter((e) => e.status !== 'draft').sort((a, b) => b.version - a.version);
}

/** The version opened first: the one on the job card (current), else the newest the list has. */
export function firstVersion(
  current: { version: number } | null,
  list: readonly EstimateSummary[],
): number | null {
  return current?.version ?? shownVersions(list)[0]?.version ?? null;
}

/**
 * The totals rows with the phone's words (TotalsBand): subtotal, GST with its rate and who set it
 * (or "Not added"), and the total. `by` is the professional's first name.
 */
export function totalsOf(e: Estimate, by: string): [string, string][] {
  const set = e.gst_mode !== null && e.gst_rate_percent !== null && e.gst_paise !== null;
  const rate = String(Number((e.gst_rate_percent ?? 0).toFixed(2)));
  return [
    [ESTIMATE_COPY.subtotal, inr(e.subtotal_paise)],
    set
      ? [
          e.gst_mode === 'exclusive'
            ? ESTIMATE_COPY.gstAdded(rate, by)
            : ESTIMATE_COPY.gstIncluded(rate, by),
          inr(e.gst_paise!),
        ]
      : [ESTIMATE_COPY.gstNone, ESTIMATE_COPY.gstNotAdded],
    [e.status === 'accepted' ? ESTIMATE_COPY.agreedTotal : ESTIMATE_COPY.total, inr(e.total_paise)],
  ];
}

/** The plan-change lines the phone lists under "Plan changed since this estimate". */
export function planChangeLines(s: EstimateStaleness): string[] {
  return [
    ...[...s.changed, ...s.removed].map((c) =>
      ESTIMATE_COPY.planLineChange(c.label, c.old_quantity, c.new_quantity, c.unit),
    ),
    ...s.spec_changed.map((c) => ESTIMATE_COPY.planCodeChange(c.label, c.old_code, c.new_code)),
  ];
}
