import type { PlanReviewSummary } from '@tatva/contracts';

/**
 * BF-141 section 7 (D-BF-1410 to D-BF-1414, REVIEW): the beginner words for professional review.
 * Simple mode shows one line, never the seven-step status ladder. Every string here is in
 * `design-sheets/copy.md`. None of them may say "certified", "approved by Tatva", "compliant" or
 * "100%" (`REVIEW_BANNED_WORDS`, the banned-words test).
 */

export const REVIEW_COPY = {
  label: 'Professional review',
  notAsked: 'Not asked yet',
  waiting: (firstName: string) => `Waiting for ${firstName}`,
  reviewed: (name: string, date: string) => `Reviewed by ${name} on ${date}`,
  lapsed: 'Out of date: you changed the plan after the review',
  concerns: (name: string, date: string) => `Reviewed by ${name} on ${date}: concerns to resolve`,
  /** D-BF-1410: shown wherever a review appears. */
  whatItIs:
    "A review is a professional's opinion on this version. It is not a building approval or a structural sign-off.",
  /** D-BF-1411: only when the stored check exists. */
  registration: (date: string) => `Architect, COA registration checked on ${date}`,
  registrationNotChecked: 'Registration not checked by Tatva',
  ask: 'Ask an architect to review',
  askNeedsPerson: 'Share your plan with an architect first. Then you can ask them to review it.',
  askNeedsAccount: 'Save this plan to your account first. Then you can ask for a review.',
  sending: 'Sending your request',
  sendFailed: 'The request could not be sent. Try again.',
  sent: (firstName: string) => `Request sent to ${firstName}.`,
  askAgain: 'Ask for a new review',
  lapsedWhy: 'You saved a change after the review, so it was of an earlier version.',
  notEligible: 'This request is for verified architects only.',
  saveFirst: 'Save this version first',
  switchedOff: 'Professional review is not switched on yet.',
  nobodyYet: 'No professional can take reviews yet.',
  withdraw: 'Withdraw the request',
  withdrawSays: 'The architect will no longer see this version. You can ask again later.',
  reviewerSays: (name: string, body: string) => `${name} says: ${body}`,
  downloadReport: 'Download the check report',
  tryPhotoAgain: 'Try the photo again',
  siteVisitsOff: 'Site visits are not switched on yet.',
  approvalOff: 'Approval for execution is not switched on yet.',
} as const;

/** BF-141 acceptance: words no beginner review string may use. */
export const REVIEW_BANNED_WORDS = /certified|approved by tatva|compliant|100\s*%/i;

export type SimpleReviewState =
  | { kind: 'not_asked' }
  | { kind: 'waiting'; first_name: string }
  | { kind: 'reviewed'; name: string; date: string; concerns: boolean }
  | { kind: 'lapsed'; name: string; date: string };

/** "15 November 2026" from an ISO instant, in India time. */
export function reviewDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * The Simple line's state from the owner's review list and the plan's current version. A submitted
 * review that counts now wins; then the newest open request; then a submitted review of an earlier
 * version (lapsed); otherwise "Not asked yet".
 */
export function simpleReviewState(
  reviews: readonly PlanReviewSummary[],
  currentVersion: number,
): SimpleReviewState {
  const newest = [...reviews].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const counting = newest.find((r) => r.status === 'submitted' && r.counts_now);
  if (counting)
    return {
      kind: 'reviewed',
      name: counting.reviewer_name,
      date: reviewDate(counting.submitted_at!),
      concerns: false,
    };
  const current = newest.find(
    (r) =>
      r.status === 'submitted' &&
      r.removed_by_owner_at === null &&
      r.version === currentVersion &&
      r.outcome === 'major_concerns',
  );
  if (current)
    return {
      kind: 'reviewed',
      name: current.reviewer_name,
      date: reviewDate(current.submitted_at!),
      concerns: true,
    };
  const open = newest.find((r) => r.status === 'requested' || r.status === 'accepted');
  if (open) return { kind: 'waiting', first_name: open.reviewer_first_name };
  const old = newest.find((r) => r.status === 'submitted' && r.removed_by_owner_at === null);
  if (old) return { kind: 'lapsed', name: old.reviewer_name, date: reviewDate(old.submitted_at!) };
  return { kind: 'not_asked' };
}

export function simpleReviewLine(state: SimpleReviewState): string {
  switch (state.kind) {
    case 'not_asked':
      return REVIEW_COPY.notAsked;
    case 'waiting':
      return REVIEW_COPY.waiting(state.first_name);
    case 'reviewed':
      return state.concerns
        ? REVIEW_COPY.concerns(state.name, state.date)
        : REVIEW_COPY.reviewed(state.name, state.date);
    case 'lapsed':
      return REVIEW_COPY.lapsed;
  }
}
