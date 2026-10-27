import { sendRefusal, type SendContext } from './conversations';

/**
 * MB-3 board rules shared by the API and the app (prompt 04 sections 8.4 and 9). Plain values only.
 */

export type BoardShareRefusal =
  | { code: 'ROLE_REQUIRED'; requiredRole: 'homeowner' | 'professional' }
  | {
      code: 'BOARD_SHARE_TARGET_INVALID';
      reason:
        | 'declined'
        | 'closed'
        | 'blocked'
        | 'counterpart_unavailable'
        | 'awaiting_reply'
        | 'account_suspended';
    };

/**
 * Whether a participant may share a board into a conversation. The P9 send rules apply (role,
 * suspension, block, declined, closed, counterpart unavailable); on top of them a professional may
 * not post into a `new` enquiry before replying, because a card is not a reply (D-MB3-06).
 */
export function boardShareRefusal(ctx: Omit<SendContext, 'kind'>): BoardShareRefusal | null {
  const refusal = sendRefusal({ ...ctx, kind: 'text' });
  if (refusal) {
    if (refusal.code === 'ROLE_REQUIRED') return refusal;
    if (refusal.code === 'ACCOUNT_SUSPENDED') {
      return { code: 'BOARD_SHARE_TARGET_INVALID', reason: 'account_suspended' };
    }
    if (refusal.code === 'BLOCKED')
      return { code: 'BOARD_SHARE_TARGET_INVALID', reason: 'blocked' };
    return { code: 'BOARD_SHARE_TARGET_INVALID', reason: refusal.reason };
  }
  if (ctx.status === 'new' && ctx.side === 'professional') {
    return { code: 'BOARD_SHARE_TARGET_INVALID', reason: 'awaiting_reply' };
  }
  return null;
}

/**
 * The board name moderation hook (prompt 04 section 6): no word list exists yet (A3.1 row 9 is
 * BLOCKED on a policy), so every trimmed name of 1 to 60 characters is accepted. Screens and the
 * API call this one function so a later policy lands in one place.
 */
export function validateBoardName(
  name: string,
): { ok: true; name: string } | { ok: false; rule: 'empty' | 'too_long' } {
  const trimmed = name.trim();
  if (trimmed.length === 0) return { ok: false, rule: 'empty' };
  if ([...trimmed].length > 60) return { ok: false, rule: 'too_long' };
  return { ok: true, name: trimmed };
}

/** "Priya M." from a full name: first name and last initial (prompt 61 B-06), null when unknown. */
export function shortPersonName(name: string | null | undefined): string | null {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const last = parts[parts.length - 1]!;
  return `${first} ${[...last][0]!.toUpperCase()}.`;
}
