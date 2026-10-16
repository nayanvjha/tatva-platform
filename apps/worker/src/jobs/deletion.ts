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

/** The verification part of step 3 (D-P7-16), before the profile becomes a tombstone. */
export async function eraseVerification(tx: TransactionSql, userId: string): Promise<void> {
  const cases = await tx<{ id: string; professional_id: string; open: boolean }[]>`
    SELECT vc.id, vc.professional_id, vc.status IN ('pending', 'needs_more') AS open
      FROM verification_cases vc
      JOIN professionals pr ON pr.id = vc.professional_id
     WHERE pr.user_id = ${userId}
     FOR UPDATE OF vc`;
  if (cases.length === 0) return;
  const ids = cases.map((c) => c.id);
  for (const c of cases.filter((x) => x.open)) {
    await tx`
      INSERT INTO verification_events (professional_id, case_id, kind)
      VALUES (${c.professional_id}, ${c.id}, 'withdrawn')`;
  }
  await tx`
    UPDATE verification_cases
    SET status = CASE WHEN status IN ('pending', 'needs_more') THEN 'withdrawn'::verification_case_status
                      ELSE status END,
        decision_note = NULL,
        proposed_changes = CASE WHEN kind = 're_review' THEN '{}'::jsonb END,
        references_data = (
          SELECT coalesce(jsonb_agg(
                   CASE WHEN r.item->>'erased_at' IS NOT NULL THEN r.item
                        ELSE r.item || jsonb_build_object(
                          'name_enc', NULL, 'phone_enc', NULL, 'phone_last4', NULL,
                          'enc_key_version', NULL, 'outcome_note', NULL,
                          'erased_at', to_jsonb(now()))
                   END ORDER BY r.ord), '[]'::jsonb)
            FROM jsonb_array_elements(references_data) WITH ORDINALITY AS r(item, ord))
    WHERE id IN ${tx(ids)}`;
  await tx`
    UPDATE verification_documents
    SET id_number_enc = NULL, id_number_hmac = NULL, id_number_last4 = NULL,
        enc_key_version = NULL, note = NULL
    WHERE case_id IN ${tx(ids)}`;
}

/** 07 §9.2 steps 3 to 7 and 9 for the tables built so far; consents stay as proof (07 §9.1 KEEP). */
async function eraseUser(tx: TransactionSql, userId: string): Promise<void> {
  // Step 3 (P4 part): the professional row becomes a tombstone (07 §3.5.2: id, user, primary
  // category and verification state kept; display name literally "Former member"); the slug was
  // built from the person's name, so it is replaced. Links to categories, services and localities
  // are deleted. Their files (cover now; portfolio and verification images later) are marked
  // deleted and J-15 removes the objects; message attachments stay for the other person
  // (07 §3.6.1, FND-DEL-3).
  // P6 portfolio step (D-P6-16): the professional's portfolio image files are marked deleted,
  // then every project (soft-deleted or not) is deleted, its images cascading, so no image row
  // still points at a file and the next J-15 run removes objects and rows.
  await tx`
    UPDATE files SET deleted_at = coalesce(deleted_at, now())
    WHERE id IN (
      SELECT pi.file_id FROM portfolio_images pi
      JOIN portfolio_projects pp ON pp.id = pi.project_id
      JOIN professionals pr ON pr.id = pp.professional_id
      WHERE pr.user_id = ${userId})`;
  await tx`
    DELETE FROM portfolio_projects WHERE professional_id IN
      (SELECT id FROM professionals WHERE user_id = ${userId})`;
  // P7 verification step (D-P7-16): open cases are withdrawn, reference contacts erased (the
  // outcome stays), sealed ID numbers with their blind index and last 4 removed, and staff notes
  // and proposed changes cleared. The photos are marked deleted with the person's other files
  // below. History rows stay: they hold kinds, dates, staff ids and reason codes only.
  await eraseVerification(tx, userId);
  await tx`
    UPDATE professionals
    SET display_name = 'Former member', business_name = NULL, headline = NULL, bio = NULL,
        gstin = NULL, coa_registration_no = NULL, cover_file_id = NULL, previous_slugs = '{}',
        slug = 'former-' || replace(id::text, '-', ''), deleted_at = coalesce(deleted_at, now())
    WHERE user_id = ${userId}`;
  await tx`
    UPDATE files SET deleted_at = coalesce(deleted_at, now())
    WHERE owner_user_id = ${userId} AND purpose <> 'message'`;
  await tx`
    DELETE FROM professional_categories WHERE professional_id IN
      (SELECT id FROM professionals WHERE user_id = ${userId})`;
  await tx`
    DELETE FROM professional_services WHERE professional_id IN
      (SELECT id FROM professionals WHERE user_id = ${userId})`;
  await tx`
    DELETE FROM professional_localities WHERE professional_id IN
      (SELECT id FROM professionals WHERE user_id = ${userId})`;

  // Step 4: homeowner data.
  await tx`DELETE FROM homeowner_profiles WHERE user_id = ${userId}`;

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
