import { LADDER_OUTCOMES, type PlanReview, type PlanScene } from '@tatva/contracts';
import { geometryFingerprint } from '@tatva/design';
import { sql } from 'drizzle-orm';
import type { Runner } from '../conversations/conversation-views';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/**
 * BF-141 running DS-054 item 10 and DS-055 item 9: the ladder's review entries for one stored
 * version, built only from the review, site visit and approval records. Nothing a client sends is
 * used. Read-only here; only the review and site visit services write those tables.
 *
 * - professionally_reviewed: a submitted, unremoved, unexpired review with an outcome in
 *   `LADDER_OUTCOMES`, of this version, or of the version a submitted site visit on it wrote this
 *   version from with the same geometry fingerprint (DS-055 item 8; D-DS row).
 * - site_verified: a submitted site visit whose result is this version.
 * - execution_approved: a completed, unwithdrawn approval of exactly this version (never carried).
 */
export async function reviewEntriesFor(
  runner: Runner,
  planId: string,
  version: number,
  scene: PlanScene,
): Promise<PlanReview[]> {
  const fingerprint = geometryFingerprint(scene);
  const reviews = (await runner.execute(sql`
    SELECT r.reviewer_user_id, r.reviewer_name_snapshot, r.submitted_at, r.outcome
      FROM plan_reviews r
     WHERE r.plan_id = ${planId} AND r.status = 'submitted' AND r.removed_by_owner_at IS NULL
       AND (r.review_expires_at IS NULL OR r.review_expires_at > now())
       AND r.outcome = ANY(${sql.raw(`ARRAY[${LADDER_OUTCOMES.map((o) => `'${o}'`).join(',')}]::text[]`)})
       AND (r.version = ${version}
            OR (r.geometry_fingerprint = ${fingerprint}
                AND EXISTS (SELECT 1 FROM site_visits v
                             WHERE v.plan_id = r.plan_id AND v.version = r.version
                               AND v.status = 'submitted' AND v.result_version = ${version})))
     ORDER BY r.submitted_at DESC LIMIT 5`)) as unknown as {
    reviewer_user_id: string | null;
    reviewer_name_snapshot: string;
    submitted_at: string | Date;
    outcome: string;
  }[];
  const visits = (await runner.execute(sql`
    SELECT visitor_user_id, visitor_name_snapshot, submitted_at FROM site_visits
     WHERE plan_id = ${planId} AND status = 'submitted' AND result_version = ${version}
     ORDER BY submitted_at DESC LIMIT 1`)) as unknown as {
    visitor_user_id: string | null;
    visitor_name_snapshot: string;
    submitted_at: string | Date;
  }[];
  const approvals = (await runner.execute(sql`
    SELECT owner_user_id, owner_name_snapshot, reviewer_name_snapshot, completed_at
      FROM execution_approvals
     WHERE plan_id = ${planId} AND version = ${version}
       AND completed_at IS NOT NULL AND withdrawn_at IS NULL
     LIMIT 1`)) as unknown as {
    owner_user_id: string;
    owner_name_snapshot: string;
    reviewer_name_snapshot: string;
    completed_at: string | Date;
  }[];
  const out: PlanReview[] = reviews.map((r) => ({
    step: 'professionally_reviewed',
    by_user_id: r.reviewer_user_id,
    by_name: r.reviewer_name_snapshot.slice(0, 80),
    at: iso(r.submitted_at),
    version,
    note: r.outcome,
  }));
  for (const v of visits)
    out.push({
      step: 'site_verified',
      by_user_id: v.visitor_user_id,
      by_name: v.visitor_name_snapshot.slice(0, 80),
      at: iso(v.submitted_at),
      version,
      note: null,
    });
  for (const a of approvals)
    out.push({
      step: 'execution_approved',
      by_user_id: a.owner_user_id,
      by_name: `${a.owner_name_snapshot} and ${a.reviewer_name_snapshot}`.slice(0, 80),
      at: iso(a.completed_at),
      version,
      note: null,
    });
  return out;
}
