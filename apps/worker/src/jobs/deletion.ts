import type { Sql, TransactionSql } from 'postgres';

/**
 * J-10 deletion (07 §9.2), every 15 minutes: erases accounts whose grace period has ended.
 * Built for the tables that exist in P3; each later phase adds its own step here (consultations,
 * conversations, professional data, homeowner data, notifications, files, leads, reports).
 *
 * Steps run in one transaction per request, so a crash leaves the row `processing` with all or
 * nothing applied; a `processing` row older than 15 minutes is picked up again.
 *
 * Not done yet (recorded in docs/phase-03-implementation.md): the exception check (reports and
 * legal hold, P10 and ADM-22), the NTF-39 completion email (notification core), the PostHog person
 * deletion (P14) and the S3 erasure ledger (needs AWS).
 */
export const DELETION_JOB = 'j10-deletion';

const BATCH = 20;

export interface DeletionResult {
  erased: number;
}

export async function runDeletion(sql: Sql): Promise<DeletionResult> {
  const due = await sql<{ id: string; user_id: string }[]>`
    UPDATE data_requests SET status = 'processing', started_at = now()
    WHERE id IN (
      SELECT id FROM data_requests
      WHERE kind = 'deletion'
        AND ((status = 'pending' AND execute_after <= now())
          OR (status = 'processing' AND started_at < now() - interval '15 minutes'))
      ORDER BY execute_after
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED)
    RETURNING id, user_id`;

  let erased = 0;
  for (const request of due) {
    await sql.begin(async (tx) => {
      const [current] = await tx<{ status: string }[]>`
        SELECT status FROM data_requests WHERE id = ${request.id} FOR UPDATE`;
      // Restored between pick-up and now (the member cancelled at the last moment).
      if (current?.status !== 'processing') return;
      await eraseUser(tx, request.user_id);
      await tx`
        UPDATE data_requests SET status = 'completed', completed_at = now()
        WHERE id = ${request.id}`;
      await tx`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id)
        VALUES ('system', 'user.erased', 'user', ${request.user_id})`;
      erased += 1;
    });
  }
  return { erased };
}

/** 07 §9.2 steps 5, 6, 7 and 9 for the P3 tables; consents stay as proof (07 §9.1 KEEP). */
async function eraseUser(tx: TransactionSql, userId: string): Promise<void> {
  // Step 5: access and transient rows.
  await tx`DELETE FROM sessions WHERE user_id = ${userId}`;
  await tx`DELETE FROM idempotency_keys WHERE user_id = ${userId}`;
  await tx`DELETE FROM otp_challenges WHERE user_id = ${userId}`;
  await tx`DELETE FROM data_requests WHERE user_id = ${userId} AND kind = 'export'`;
  await tx`DELETE FROM user_roles WHERE user_id = ${userId}`;
  await tx`DELETE FROM notification_preferences WHERE user_id = ${userId}`;
  await tx`DELETE FROM notifications WHERE user_id = ${userId}`; // deliveries cascade

  // Step 6: other members' notifications no longer point at the person ("Former member" is
  // rendered by the API for a null actor; notifications with an actor arrive with messaging, P9).
  await tx`UPDATE notifications SET actor_user_id = NULL WHERE actor_user_id = ${userId}`;

  // Step 7: analytics rows lose the person.
  await tx`
    UPDATE analytics_events
    SET user_id = NULL,
        anonymous_id = NULL,
        forward_state = CASE WHEN forward_state = 'pending' THEN 'never'::analytics_forward_state
                             ELSE forward_state END
    WHERE user_id = ${userId}`;

  // Step 9: tombstone (07 §9.1 users ANONYMISE, §9.3). The phone can register a new account.
  await tx`
    UPDATE users
    SET status = 'deleted',
        deleted_at = now(),
        phone = NULL,
        name = NULL,
        email = NULL,
        email_verified_at = NULL,
        email_verification_token_hash = NULL,
        email_verification_expires_at = NULL,
        active_role = NULL,
        suspended_at = NULL,
        suspension_reason_code = NULL,
        contact_warning_seen_at = NULL,
        last_seen_at = NULL
    WHERE id = ${userId}`;
}
