/**
 * Conversation rules shared by the API and the app (P9-PLAN §5.1 and §5.2; SRS ENQUIRY-001 to
 * 009, MSG-009; 08 §2.11 send rules). Plain values only: the API turns a refusal into its
 * ApiError, the app into the screen state, so both sides agree on every case.
 */

export type ConversationStatus = 'new' | 'active' | 'declined' | 'closed';
export type ParticipantSide = 'homeowner' | 'professional';
export type MemberState = 'active' | 'suspended' | 'deletion_pending' | 'deleted';
export type SendKind = 'text' | 'call_link';

export interface SendContext {
  status: ConversationStatus;
  /** The sender's side of the conversation. */
  side: ParticipantSide;
  /** The sender's active role; it must equal `side` (08: participant role equals active role). */
  activeRole: ParticipantSide | null;
  senderState: MemberState;
  counterpartState: MemberState;
  /** A block either way (P10, SAFETY-003). Never says which way. */
  blocked: boolean;
  kind: SendKind;
}

export type SendRefusal =
  | { code: 'ROLE_REQUIRED'; requiredRole: ParticipantSide }
  | { code: 'ACCOUNT_SUSPENDED' }
  | { code: 'BLOCKED' }
  | { code: 'CONVERSATION_CLOSED'; reason: 'declined' | 'closed' | 'counterpart_unavailable' };

/**
 * Whether a participant may send, checked in the order of P9-PLAN §5.2. `null` means allowed.
 * A professional whose verification is suspended keeps messaging (MVP-D-056): verification is
 * not an input here. Rate limits and call-link validation come after this.
 */
export function sendRefusal(ctx: SendContext): SendRefusal | null {
  if (ctx.activeRole !== ctx.side) return { code: 'ROLE_REQUIRED', requiredRole: ctx.side };
  if (ctx.senderState === 'suspended') return { code: 'ACCOUNT_SUSPENDED' };
  if (ctx.blocked) return { code: 'BLOCKED' };
  if (ctx.status === 'declined') return { code: 'CONVERSATION_CLOSED', reason: 'declined' };
  if (ctx.status === 'closed' || ctx.counterpartState === 'deleted') {
    return { code: 'CONVERSATION_CLOSED', reason: 'closed' };
  }
  if (ctx.counterpartState === 'suspended' || ctx.counterpartState === 'deletion_pending') {
    return { code: 'CONVERSATION_CLOSED', reason: 'counterpart_unavailable' };
  }
  if (ctx.kind === 'call_link' && ctx.side !== 'professional') {
    return { code: 'ROLE_REQUIRED', requiredRole: 'professional' };
  }
  return null;
}

export type ReadOnlyReason =
  'blocked' | 'declined' | 'closed' | 'counterpart_unavailable' | 'account_suspended';

/** Why the viewer cannot send, for `ConversationDetail.read_only_reason` (08 line 1767). */
export function readOnlyReason(
  ctx: Omit<SendContext, 'kind' | 'activeRole'>,
): ReadOnlyReason | null {
  if (ctx.blocked) return 'blocked';
  if (ctx.senderState === 'suspended') return 'account_suspended';
  if (ctx.status === 'declined') return 'declined';
  if (ctx.status === 'closed' || ctx.counterpartState === 'deleted') return 'closed';
  if (ctx.counterpartState === 'suspended' || ctx.counterpartState === 'deletion_pending') {
    return 'counterpart_unavailable';
  }
  return null;
}

/** The professional may decline only a new enquiry (ENQUIRY-006, 08 line 1839). */
export const canDecline = (status: ConversationStatus, side: ParticipantSide) =>
  side === 'professional' && status === 'new';

const DAY_MS = 86_400_000;

/** When the homeowner may enquire again after a decline (ENQUIRY-007, MVP-D-088). */
export function reenquiryAfter(declinedAt: Date, waitDays: number): Date {
  return new Date(declinedAt.getTime() + waitDays * DAY_MS);
}

/** The start of the rolling enquiry window (ENQUIRY-004, MVP-D-060: rolling 24 hours). */
export function enquiryWindowStart(now: Date): Date {
  return new Date(now.getTime() - DAY_MS);
}

/**
 * When the oldest enquiry in the window leaves it, so the caller may start one again
 * (`ENQUIRY_LIMIT` `resets_at`). `startedAt` are the window's enquiry times, any order.
 */
export function enquiryLimitResetsAt(startedAt: readonly Date[], now: Date): Date {
  const inWindow = startedAt
    .map((d) => d.getTime())
    .filter((t) => t > enquiryWindowStart(now).getTime());
  const oldest = inWindow.length ? Math.min(...inWindow) : now.getTime() - DAY_MS;
  return new Date(oldest + DAY_MS);
}

export type EnquiryOutcome =
  | { action: 'create' }
  | { action: 'append' }
  | { action: 'reopen' }
  | { action: 'refuse'; reason: 'declined' | 'closed'; reenquiryAfter: Date | null };

/**
 * What `POST /conversations` does for the pair (ENQUIRY-003, 007; 08 line 1731): create when
 * there is none, append to a new or active one, reopen a declined one after the wait.
 */
export function enquiryOutcome(
  existing: { status: ConversationStatus; declinedAt: Date | null } | null,
  now: Date,
  waitDays: number,
): EnquiryOutcome {
  if (!existing) return { action: 'create' };
  if (existing.status === 'new' || existing.status === 'active') return { action: 'append' };
  if (existing.status === 'closed')
    return { action: 'refuse', reason: 'closed', reenquiryAfter: null };
  const after = reenquiryAfter(existing.declinedAt ?? now, waitDays);
  return after.getTime() <= now.getTime()
    ? { action: 'reopen' }
    : { action: 'refuse', reason: 'declined', reenquiryAfter: after };
}

/** The professional's first text message accepts the enquiry (ENQUIRY-005); call links do not (D-P12-03). */
export const isFirstReply = (
  status: ConversationStatus,
  side: ParticipantSide,
  kind: SendKind,
  firstReplyAt: Date | null,
) => side === 'professional' && kind === 'text' && firstReplyAt === null && status === 'new';
