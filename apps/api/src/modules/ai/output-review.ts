import { ApiError } from '../../common/errors/api-error';

/**
 * ARD 13 (D-ARD-20, debt 15): what moderation means for an AI image the member made.
 * - approved: `null` (no review state; share, send and export allowed).
 * - pending (staff review, or a moderator error): `checking`; the owner sees it, nothing else may.
 * - flagged or removed: `held`; hidden from the owner, refused everywhere.
 * Only `ai_output` files are judged here; uploads keep their own rules.
 */
export type AiOutputReview = 'checking' | 'held';

export function aiOutputReview(
  purpose: string | null | undefined,
  moderationStatus: string | null | undefined,
): AiOutputReview | null {
  if (purpose !== 'ai_output') return null;
  if (moderationStatus === 'approved') return null;
  if (moderationStatus === 'flagged' || moderationStatus === 'removed') return 'held';
  return 'checking';
}

/** Refuses a share, send or export of an AI image that moderation has not approved. */
export function assertAiOutputReleasable(
  purpose: string | null | undefined,
  moderationStatus: string | null | undefined,
): void {
  const state = aiOutputReview(purpose, moderationStatus);
  if (state) throw new ApiError('AI_OUTPUT_UNDER_REVIEW', { state });
}
