/**
 * MB-6 removal clocks (21/07 section 9.3, prompt 07 section 5.5). A government or court order
 * under the IT Rules is due 3 hours after Tatva received it; an NCII or deepfake complaint 2 hours.
 * A rights-holder notice has two clocks from settings (`moderation.rights_ack_hours` to acknowledge,
 * `moderation.rights_resolve_hours` to resolve; PROPOSED 24 and 72, counsel to confirm). An owner
 * withdrawal and any other request reuse the rights-holder resolve clock. Clocks are elapsed time,
 * so they cross midnight and month ends unchanged.
 */

export type RemovalKindName =
  | 'government_order'
  | 'ncii'
  | 'rights_holder'
  | 'owner_withdrawal'
  | 'other';

export interface RemovalClockSettings {
  rightsAckHours: number;
  rightsResolveHours: number;
}

const HOUR_MS = 3_600_000;

export const REMOVAL_FIXED_HOURS: Readonly<Partial<Record<RemovalKindName, number>>> = {
  government_order: 3,
  ncii: 2,
};

export function removalDueAt(
  kind: RemovalKindName,
  receivedAt: Date,
  settings: RemovalClockSettings,
): { dueAt: Date; acknowledgeDueAt: Date | null } {
  const fixed = REMOVAL_FIXED_HOURS[kind];
  if (fixed !== undefined) {
    return { dueAt: new Date(receivedAt.getTime() + fixed * HOUR_MS), acknowledgeDueAt: null };
  }
  const dueAt = new Date(receivedAt.getTime() + settings.rightsResolveHours * HOUR_MS);
  const acknowledgeDueAt =
    kind === 'rights_holder'
      ? new Date(receivedAt.getTime() + settings.rightsAckHours * HOUR_MS)
      : null;
  return { dueAt, acknowledgeDueAt };
}

/** Overdue is derived, never stored: the due time has passed and the request is not resolved. */
export function removalOverdue(
  dueAt: Date,
  status: 'open' | 'acknowledged' | 'resolved',
  now: Date,
): boolean {
  return status !== 'resolved' && dueAt.getTime() < now.getTime();
}
