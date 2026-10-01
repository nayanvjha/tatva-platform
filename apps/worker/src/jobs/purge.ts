import type { Sql } from 'postgres';

/**
 * J-09 purge (07 §9.5, hourly), the parts whose tables exist in batch M1:
 * - idempotency_keys past expires_at (08 §1.12 retention);
 * - users still in pending_consent 24 hours after creation (MVP-D-050: an account that never
 *   consented is removed; user_roles and idempotency_keys cascade).
 * otp_challenges (batch M2) joins this job in P3.
 */
export const PURGE_JOB = 'j09-purge';

export interface PurgeResult {
  idempotencyKeys: number;
  pendingConsentUsers: number;
}

export async function runPurge(sql: Sql): Promise<PurgeResult> {
  const keys = await sql`DELETE FROM idempotency_keys WHERE expires_at < now()`;
  const users = await sql`
    DELETE FROM users
    WHERE status = 'pending_consent' AND created_at < now() - interval '24 hours'`;
  return { idempotencyKeys: keys.count, pendingConsentUsers: users.count };
}
