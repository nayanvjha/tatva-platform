import { adminCaseLink, ntf08DedupeKey, ntf08SlaPassed } from '@tatva/core';
import type { Sql, TransactionSql } from 'postgres';

/**
 * J-08 verification SLA (FND-VER-5, D-P7-15; P7-PLAN §6). The API enqueues a delayed job at each
 * case's `sla_due_at` (`j08-sla`, on submit, resubmit and re-review); a sweeper every 15 minutes
 * (`j08-sla-sweep`) catches any delayed job that was lost. Either way a case still `pending` past
 * its clock is raised once: `sla_alerted_at` is set, one staff in-app NTF-08 row goes to every
 * active ops and super admin (the ADM-03 rail badge turns to the warning tone from the queue
 * counts), and one system audit row records the alert. A resubmit resets `sla_alerted_at`, so the
 * new clock can raise again. No name, number or phone is written.
 */
export const VERIFICATION_SLA_SWEEP_JOB = 'j08-sla-sweep';

const SWEEP_BATCH = 100;

export interface SlaResult {
  raised: number;
}

/** The delayed job for one case: only the clock it was enqueued for (a resubmit moves it). */
export async function runSlaCheck(
  sql: Sql,
  data: { caseId: string; dueAt: string },
): Promise<SlaResult> {
  const raised = await sql.begin((tx) => raise(tx, data.caseId, data.dueAt));
  return { raised: raised ? 1 : 0 };
}

/** The 15-minute sweeper over `verification_sla_idx`. */
export async function runSlaSweep(sql: Sql): Promise<SlaResult> {
  const due = await sql<{ id: string }[]>`
    SELECT id FROM verification_cases
    WHERE status = 'pending' AND sla_alerted_at IS NULL AND sla_due_at <= now()
    ORDER BY sla_due_at
    LIMIT ${SWEEP_BATCH}`;
  let raised = 0;
  for (const c of due) {
    if (await sql.begin((tx) => raise(tx, c.id, null))) raised += 1;
  }
  return { raised };
}

/** Raises one case if it is still waiting past its clock and not yet raised; true when raised. */
async function raise(tx: TransactionSql, caseId: string, dueAt: string | null): Promise<boolean> {
  // Epoch milliseconds: the shared client returns timestamps as text. A delayed job acts only on
  // the clock it was enqueued for (millisecond precision, as the API writes it).
  const [c] = await tx<{ id: string; submitted_ms: string }[]>`
    SELECT id, floor(extract(epoch FROM submitted_at) * 1000)::bigint::text AS submitted_ms
      FROM verification_cases
    WHERE id = ${caseId} AND status = 'pending' AND sla_alerted_at IS NULL
      AND sla_due_at <= now()
      AND (${dueAt}::timestamptz IS NULL
           OR date_trunc('milliseconds', sla_due_at) = date_trunc('milliseconds', ${dueAt}::timestamptz))
    FOR UPDATE SKIP LOCKED`;
  if (!c) return false;
  const submitted = new Date(Number(c.submitted_ms));
  await tx`UPDATE verification_cases SET sla_alerted_at = now() WHERE id = ${c.id}`;
  const hours = Math.max(1, Math.floor((Date.now() - submitted.getTime()) / 3_600_000));
  const copy = ntf08SlaPassed(c.id, hours);
  const dedupe = ntf08DedupeKey(c.id, submitted);
  await tx`
    INSERT INTO notifications (staff_id, event_code, event_group, priority, title, body, deep_link,
                               entity_type, entity_id, dedupe_key)
    SELECT s.id, ${copy.code}, 'ops', ${copy.priority}::notification_priority, ${copy.title},
           ${copy.body}, ${adminCaseLink(c.id)}, 'verification_case', ${c.id}, ${dedupe}
      FROM staff s
     WHERE s.status = 'active' AND s.role IN ('ops', 'super_admin')
    ON CONFLICT DO NOTHING`;
  await tx`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
    VALUES ('system', 'verification.sla_alerted', 'verification_case', ${c.id},
            ${JSON.stringify({ hours_waiting: hours })}::jsonb)`;
  return true;
}
