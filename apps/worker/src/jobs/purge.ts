import type { Sql } from 'postgres';

/**
 * J-09 purge (07 §9.5, hourly):
 * - otp_challenges older than 24 hours, unless they still carry an active lock (L-6 locks last
 *   24 hours from the lock, which is later than the challenge);
 * - idempotency_keys past expires_at (08 §1.12 retention);
 * - users still in pending_consent 24 hours after creation (MVP-D-050: an account that never
 *   consented is removed; user_roles and idempotency_keys cascade).
 */
export const PURGE_JOB = 'j09-purge';

export interface PurgeResult {
  otpChallenges: number;
  idempotencyKeys: number;
  pendingConsentUsers: number;
}

export async function runPurge(sql: Sql): Promise<PurgeResult> {
  const otp = await sql`
    DELETE FROM otp_challenges
    WHERE created_at < now() - interval '24 hours'
      AND (locked_until IS NULL OR locked_until < now())`;
  const keys = await sql`DELETE FROM idempotency_keys WHERE expires_at < now()`;
  const users = await sql`
    DELETE FROM users
    WHERE status = 'pending_consent' AND created_at < now() - interval '24 hours'`;
  return {
    otpChallenges: otp.count,
    idempotencyKeys: keys.count,
    pendingConsentUsers: users.count,
  };
}
