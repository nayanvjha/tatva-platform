import type { ReviewEligibilitySetting } from '@tatva/contracts';
import { sql } from 'drizzle-orm';
import type { Runner } from '../conversations/conversation-views';

/**
 * BF-141 running DS-054 item 1: who may review, as one pure function of the stored professional
 * record and the policy setting. Never read from the client. SD-09 decided option C
 * (`verified_with_checked_registration`) by delegation on 16 Nov 2026.
 */
export interface ReviewerRecord {
  professional_id: string;
  user_id: string;
  display_name: string;
  verification_status: string;
  verification_suspended_at: string | Date | null;
  coa_registration_no: string | null;
  coa_checked_at: string | Date | null;
  category_slug: string | null;
  user_status: string;
}

export function reviewerEligible(pro: ReviewerRecord, policy: ReviewEligibilitySetting): boolean {
  if (policy.policy === 'nobody') return false;
  const verified =
    pro.verification_status === 'verified' &&
    pro.verification_suspended_at === null &&
    pro.user_status === 'active';
  if (!verified) return false;
  switch (policy.policy) {
    case 'verified_professional':
      return true;
    case 'verified_in_categories':
      return pro.category_slug !== null && (policy.categories ?? []).includes(pro.category_slug);
    case 'verified_with_checked_registration':
      return pro.coa_checked_at !== null && !!pro.coa_registration_no;
  }
}

/** The stored record of one professional (by professional id or by user id), or null. */
export async function reviewerRecord(
  runner: Runner,
  by: { professionalId: string } | { userId: string },
): Promise<ReviewerRecord | null> {
  const rows = (await runner.execute(sql`
    SELECT pr.id AS professional_id, pr.user_id, pr.display_name, pr.verification_status::text AS verification_status,
           pr.verification_suspended_at, pr.coa_registration_no, pr.coa_checked_at,
           c.slug AS category_slug, u.status::text AS user_status
      FROM professionals pr
      JOIN users u ON u.id = pr.user_id
      LEFT JOIN categories c ON c.id = pr.primary_category_id
     WHERE ${'professionalId' in by ? sql`pr.id = ${by.professionalId}` : sql`pr.user_id = ${by.userId}`}
     LIMIT 1`)) as unknown as ReviewerRecord[];
  return rows[0] ?? null;
}

/** First word of a name, or a plain fallback. */
export const firstNameOf = (name: string | null | undefined, fallback = 'A Tatva member') =>
  name?.trim().split(/\s+/)[0] || fallback;
