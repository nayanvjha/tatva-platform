import { Inject, Injectable } from '@nestjs/common';
import {
  LADDER_OUTCOMES,
  type CreatePlanReview,
  type CreateReviewComment,
  type DeclinePlanReview,
  type PlanReviewDetail,
  type PlanReviewList,
  type PlanReviewOwnerDetail,
  type PlanReviewSummary,
  type ReviewCandidateList,
  type ReviewComment,
  type ReviewerListQuery,
  type ReviewerRequestList,
  type SubmitPlanReview,
  type UpdateReviewComment,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import {
  buildValidationReport,
  findingKey,
  geometryFingerprint,
  planIds,
  statusLadder,
  validatePlan,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { planAccess } from '../plans/plan-access';
import { PlansService } from '../plans/plans.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { firstNameOf, reviewerEligible, reviewerRecord } from './eligibility';
import { reviewEntriesFor } from './review-entries';
import { pgArray } from '../catalogue/sql-array';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: string | Date | null) => (v === null ? null : iso(v));

/** A review row as stored, with the expiry worked out on read (DS-054 item 13). */
interface ReviewRow {
  id: string;
  plan_id: string;
  version: number;
  owner_user_id: string;
  reviewer_user_id: string | null;
  reviewer_professional_id: string | null;
  status: string;
  effective_status: PlanReviewSummary['status'];
  scope: string[];
  request_note: string | null;
  reviewer_name_snapshot: string;
  registration_body: string | null;
  registration_no_snapshot: string | null;
  registration_checked_at: string | Date | null;
  geometry_fingerprint: string;
  outcome: PlanReviewSummary['outcome'];
  summary: string | null;
  decline_reason: PlanReviewSummary['decline_reason'];
  requested_at: string | Date;
  responded_at: string | Date | null;
  submitted_at: string | Date | null;
  withdrawn_at: string | Date | null;
  removed_by_owner_at: string | Date | null;
  request_expires_at: string | Date;
  review_expires_at: string | Date | null;
}

/** The columns of a review with its effective status (open and past the date: expired). */
const REVIEW_COLUMNS = sql`
  r.*, CASE WHEN r.status IN ('requested', 'accepted') AND r.request_expires_at <= now() THEN 'expired'
            ELSE r.status END AS effective_status`;

/**
 * BF-141 running DS-054: professional review of one plan version. The only code that writes
 * `plan_reviews` and `plan_review_comments` (a test fails if any other module does). Eligibility is
 * read from the stored professional record at request and again at submit, never from the client.
 * Every read carries the owner or reviewer predicate; anyone else gets 404. AI never writes here.
 * While `features.plan_review` is off every route answers 404.
 */
@Injectable()
export class PlanReviewsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly plans: PlansService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async enabled(): Promise<boolean> {
    return (await this.settings.get(SETTING.planReview.key, SETTING.planReview.schema)).enabled;
  }

  private async assertOn(): Promise<void> {
    await this.plans.assertOn();
    if (!(await this.enabled())) throw new ApiError('NOT_FOUND');
  }

  private policy() {
    return this.settings.get(
      SETTING.planReviewEligibility.key,
      SETTING.planReviewEligibility.schema,
    );
  }

  private limits() {
    return this.settings.get(SETTING.planReviewLimits.key, SETTING.planReviewLimits.schema);
  }

  // -------------------------------------------------------------------------------------------
  // Mapping

  toSummary(r: ReviewRow, countsNow = false): PlanReviewSummary {
    return {
      id: r.id,
      plan_id: r.plan_id,
      version: r.version,
      status: r.effective_status,
      scope: r.scope as PlanReviewSummary['scope'],
      request_note: r.request_note,
      reviewer_name: r.reviewer_name_snapshot,
      reviewer_first_name: firstNameOf(r.reviewer_name_snapshot, 'Your reviewer'),
      reviewer_professional_id: r.reviewer_user_id ? r.reviewer_professional_id : null,
      registration:
        r.registration_body === 'coa' && r.registration_no_snapshot && r.registration_checked_at
          ? {
              body: 'coa',
              number: r.registration_no_snapshot,
              checked_at: iso(r.registration_checked_at),
            }
          : null,
      outcome: r.outcome,
      summary: r.summary,
      decline_reason: r.decline_reason,
      requested_at: iso(r.requested_at),
      responded_at: isoOrNull(r.responded_at),
      submitted_at: isoOrNull(r.submitted_at),
      withdrawn_at: isoOrNull(r.withdrawn_at),
      removed_by_owner_at: isoOrNull(r.removed_by_owner_at),
      request_expires_at: iso(r.request_expires_at),
      review_expires_at: isoOrNull(r.review_expires_at),
      counts_now: countsNow,
    };
  }

  private async comments(runner: Runner, reviewId: string): Promise<ReviewComment[]> {
    const rows = (await runner.execute(sql`
      SELECT id, finding_key, element_id, level_id, x_mm, y_mm, body, created_at, updated_at
        FROM plan_review_comments
       WHERE review_id = ${reviewId} AND deleted_at IS NULL
       ORDER BY created_at, id`)) as unknown as {
      id: string;
      finding_key: string | null;
      element_id: string | null;
      level_id: string | null;
      x_mm: number | null;
      y_mm: number | null;
      body: string;
      created_at: string | Date;
      updated_at: string | Date;
    }[];
    return rows.map((c) => ({
      id: c.id,
      finding_key: c.finding_key,
      element_id: c.element_id,
      point:
        c.x_mm !== null && c.y_mm !== null
          ? { level_id: c.level_id, x_mm: c.x_mm, y_mm: c.y_mm }
          : null,
      body: c.body,
      created_at: iso(c.created_at),
      updated_at: iso(c.updated_at),
    }));
  }

  /** True when this submitted review reaches the ladder on the plan's current version. */
  private async countsNow(runner: Runner, planId: string): Promise<Set<string>> {
    const { plan } = { plan: await this.headOf(runner, planId) };
    if (!plan) return new Set();
    const scene = PlansService.readStored(plan.id, plan.scene);
    const fingerprint = geometryFingerprint(scene);
    const rows = (await runner.execute(sql`
      SELECT r.id FROM plan_reviews r
       WHERE r.plan_id = ${planId} AND r.status = 'submitted' AND r.removed_by_owner_at IS NULL
         AND (r.review_expires_at IS NULL OR r.review_expires_at > now())
         AND r.outcome IN ('no_concerns', 'minor_concerns')
         AND (r.version = ${plan.current_version}
              OR (r.geometry_fingerprint = ${fingerprint}
                  AND EXISTS (SELECT 1 FROM site_visits v
                               WHERE v.plan_id = r.plan_id AND v.version = r.version
                                 AND v.status = 'submitted' AND v.result_version = ${plan.current_version})))`)) as unknown as {
      id: string;
    }[];
    return new Set(rows.map((r) => r.id));
  }

  private async headOf(runner: Runner, planId: string) {
    const rows = (await runner.execute(sql`
      SELECT p.id, p.current_version, v.scene FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.id = ${planId} AND p.deleted_at IS NULL`)) as unknown as {
      id: string;
      current_version: number;
      scene: unknown;
    }[];
    return rows[0] ?? null;
  }

  // -------------------------------------------------------------------------------------------
  // Owner

  /** Verified architects (under the policy) the owner has a conversation with or who are on the
   * plan. Read even while the switch is off, with `enabled: false`, so the dialog can explain. */
  async candidates(actor: UserActor, planId: string): Promise<ReviewCandidateList> {
    await this.plans.assertOn();
    await planAccess(this.db, actor.userId, planId, 'owner');
    const enabled = await this.enabled();
    const policy = await this.policy();
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT pr.id FROM professionals pr
       WHERE pr.user_id <> ${actor.userId}
         AND (pr.id IN (SELECT c.professional_id FROM conversations c WHERE c.homeowner_user_id = ${actor.userId})
              OR pr.user_id IN (SELECT m.user_id FROM plan_members m
                                 WHERE m.plan_id = ${planId} AND m.status = 'active' AND m.user_id IS NOT NULL)
              -- W0.03: members of the plan's home project are candidates too.
              OR pr.user_id IN (SELECT pm.user_id FROM project_members pm
                                  JOIN home_plans hp2 ON hp2.project_id = pm.project_id AND hp2.id = ${planId}
                                 WHERE pm.status = 'active' AND pm.user_id IS NOT NULL))
         AND NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${actor.userId} AND b.blocked_user_id = pr.user_id)
                             OR (b.blocker_user_id = pr.user_id AND b.blocked_user_id = ${actor.userId}))
       LIMIT 50`)) as unknown as { id: string }[];
    const items: ReviewCandidateList['items'] = [];
    for (const r of rows) {
      const pro = await reviewerRecord(this.db, { professionalId: r.id });
      if (!pro || !reviewerEligible(pro, policy)) continue;
      items.push({
        professional_id: pro.professional_id,
        name: pro.display_name,
        first_name: firstNameOf(pro.display_name),
        registration_checked_at: pro.coa_checked_at ? iso(pro.coa_checked_at) : null,
      });
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    return { items, enabled };
  }

  async create(
    actor: UserActor,
    planId: string,
    body: CreatePlanReview,
    key: string | undefined,
  ): Promise<{ status: number; body: PlanReviewSummary; replayed: boolean }> {
    await this.assertOn();
    const me = actor.userId;
    if (body.note && screenText(body.note) !== null) throw new ApiError('BLOCKED_TEXT');
    await planAccess(this.db, me, planId, 'owner');
    const policy = await this.policy();
    const limits = await this.limits();
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /plans/:id/reviews', key, body: { planId, ...body } },
        async () => {
          await planAccess(tx, me, planId, 'owner', true);
          const [version] = (await tx.execute(sql`
            SELECT scene FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${body.version}`)) as unknown as {
            scene: unknown;
          }[];
          if (!version) throw new ApiError('NOT_FOUND');
          const pro = await reviewerRecord(tx, { professionalId: body.professional_id });
          if (!pro || pro.user_id === me || !reviewerEligible(pro, policy))
            throw new ApiError('PLAN_REVIEW_NOT_ELIGIBLE');
          const [blocked] = (await tx.execute(sql`
            SELECT 1 AS x FROM blocks
             WHERE (blocker_user_id = ${me} AND blocked_user_id = ${pro.user_id})
                OR (blocker_user_id = ${pro.user_id} AND blocked_user_id = ${me}) LIMIT 1`)) as unknown as {
            x: number;
          }[];
          if (blocked) throw new ApiError('PLAN_REVIEW_NOT_ELIGIBLE');
          const [counts] = (await tx.execute(sql`
            SELECT
              (SELECT count(*)::int FROM plan_reviews WHERE plan_id = ${planId}
                  AND status IN ('requested', 'accepted') AND request_expires_at > now()) AS open_n,
              (SELECT count(*)::int FROM plan_reviews WHERE owner_user_id = ${me}
                  AND requested_at > now() - interval '1 day') AS day_n,
              (SELECT count(*)::int FROM plan_reviews WHERE plan_id = ${planId} AND version = ${body.version}
                  AND reviewer_professional_id = ${pro.professional_id}
                  AND status IN ('requested', 'accepted') AND request_expires_at > now()) AS dup_n`)) as unknown as {
            open_n: number;
            day_n: number;
            dup_n: number;
          }[];
          if (Number(counts!.dup_n) > 0) throw new ApiError('PLAN_REVIEW_DUPLICATE');
          if (
            Number(counts!.open_n) >= limits.open_requests_per_plan ||
            Number(counts!.day_n) >= limits.requests_per_owner_per_day
          )
            throw new ApiError('PLAN_REVIEW_LIMIT_REACHED', {
              open_requests_per_plan: limits.open_requests_per_plan,
              requests_per_owner_per_day: limits.requests_per_owner_per_day,
            });
          // An expired open request no longer holds the unique slot.
          await tx.execute(sql`
            UPDATE plan_reviews SET status = 'expired'
             WHERE plan_id = ${planId} AND version = ${body.version}
               AND reviewer_professional_id = ${pro.professional_id}
               AND status IN ('requested', 'accepted') AND request_expires_at <= now()`);
          const scene = PlansService.readStored(planId, version.scene);
          const checked = pro.coa_checked_at !== null && !!pro.coa_registration_no;
          const [row] = (await tx.execute(sql`
            INSERT INTO plan_reviews (plan_id, version, owner_user_id, reviewer_user_id, reviewer_professional_id,
                                      scope, request_note, reviewer_name_snapshot, registration_body,
                                      registration_no_snapshot, registration_checked_at, geometry_fingerprint,
                                      request_expires_at)
            VALUES (${planId}, ${body.version}, ${me}, ${pro.user_id}, ${pro.professional_id},
                    ${pgArray(body.scope, 'text')},
                    ${body.note ?? null}, ${pro.display_name.slice(0, 120)},
                    ${checked ? 'coa' : null}, ${checked ? pro.coa_registration_no : null},
                    ${checked ? pro.coa_checked_at : null}, ${geometryFingerprint(scene)},
                    now() + make_interval(days => ${limits.request_expiry_days}))
            RETURNING id`)) as unknown as { id: string }[];
          const id = row!.id;
          const [owner] = (await tx.execute(
            sql`SELECT name FROM users WHERE id = ${me}`,
          )) as unknown as {
            name: string | null;
          }[];
          await this.notifications.emit(tx, {
            userId: pro.user_id,
            copy: NTF.planReviewRequested(firstNameOf(owner?.name), id),
            entity: { type: 'home_plan', id: planId },
            dedupeKey: `planreview:${id}:requested`,
            actorUserId: me,
          });
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: me },
            action: 'plan_review.request',
            entityType: 'plan_review',
            entityId: id,
            after: { plan_id: planId, version: body.version },
          });
          await this.events.write(
            tx,
            { userId: me, role: actor.activeRole },
            'plan_review_requested',
            { plan_id: planId, review_id: id, version: body.version },
          );
          return {
            status: 201,
            resourceType: 'plan_review',
            resourceId: id,
            body: this.toSummary(await this.ownerRow(tx, me, planId, id)),
          };
        },
        async (_type, id) => this.toSummary(await this.ownerRow(tx, me, planId, id)),
      ),
    );
  }

  private async ownerRow(
    runner: Runner,
    me: string,
    planId: string,
    reviewId: string,
    lock = false,
  ): Promise<ReviewRow> {
    const rows = (await runner.execute(sql`
      SELECT ${REVIEW_COLUMNS} FROM plan_reviews r
       WHERE r.id = ${reviewId} AND r.plan_id = ${planId} AND r.owner_user_id = ${me}
       ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as ReviewRow[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0];
  }

  async list(actor: UserActor, planId: string): Promise<PlanReviewList> {
    await this.assertOn();
    await planAccess(this.db, actor.userId, planId, 'owner');
    const rows = (await this.db.execute(sql`
      SELECT ${REVIEW_COLUMNS} FROM plan_reviews r
       WHERE r.plan_id = ${planId} AND r.owner_user_id = ${actor.userId}
       ORDER BY r.requested_at DESC, r.id DESC LIMIT 50`)) as unknown as ReviewRow[];
    const counting = await this.countsNow(this.db, planId);
    return { items: rows.map((r) => this.toSummary(r, counting.has(r.id))) };
  }

  /** The owner sees a review's comments only after it was submitted (DS-054 item 7). */
  async ownerDetail(
    actor: UserActor,
    planId: string,
    reviewId: string,
  ): Promise<PlanReviewOwnerDetail> {
    await this.assertOn();
    await planAccess(this.db, actor.userId, planId, 'owner');
    const row = await this.ownerRow(this.db, actor.userId, planId, reviewId);
    const counting = await this.countsNow(this.db, planId);
    return {
      review: this.toSummary(row, counting.has(row.id)),
      comments: row.status === 'submitted' ? await this.comments(this.db, row.id) : [],
    };
  }

  async withdraw(actor: UserActor, planId: string, reviewId: string): Promise<PlanReviewSummary> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner');
      const row = await this.ownerRow(tx, me, planId, reviewId, true);
      if (row.effective_status !== 'requested' && row.effective_status !== 'accepted')
        throw new ApiError('PLAN_REVIEW_STATE', { status: row.effective_status });
      await tx.execute(sql`
        UPDATE plan_reviews SET status = 'withdrawn', withdrawn_at = now() WHERE id = ${reviewId}`);
      const [owner] = (await tx.execute(
        sql`SELECT name FROM users WHERE id = ${me}`,
      )) as unknown as {
        name: string | null;
      }[];
      if (row.reviewer_user_id)
        await this.notifications.emit(tx, {
          userId: row.reviewer_user_id,
          copy: NTF.planReviewWithdrawn(firstNameOf(owner?.name)),
          entity: { type: 'home_plan', id: planId },
          dedupeKey: `planreview:${reviewId}:withdrawn`,
          actorUserId: me,
        });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_review.withdraw',
        entityType: 'plan_review',
        entityId: reviewId,
      });
      return this.toSummary(await this.ownerRow(tx, me, planId, reviewId));
    });
  }

  /** The owner removes a submitted review from the ladder; the record stays (DS-054 item 12). */
  async remove(actor: UserActor, planId: string, reviewId: string): Promise<PlanReviewSummary> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner');
      const row = await this.ownerRow(tx, me, planId, reviewId, true);
      if (row.status !== 'submitted' || row.removed_by_owner_at !== null)
        throw new ApiError('PLAN_REVIEW_STATE', { status: row.effective_status });
      await tx.execute(sql`
        UPDATE plan_reviews SET removed_by_owner_at = now() WHERE id = ${reviewId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan_review.owner_remove',
        entityType: 'plan_review',
        entityId: reviewId,
      });
      return this.toSummary(await this.ownerRow(tx, me, planId, reviewId));
    });
  }

  // -------------------------------------------------------------------------------------------
  // Reviewer

  /** The reviewer's own request, not blocked, plan not deleted; otherwise 404. */
  private async reviewerRow(
    runner: Runner,
    me: string,
    reviewId: string,
    lock = false,
  ): Promise<ReviewRow & { plan_title: string; owner_name: string | null }> {
    const rows = (await runner.execute(sql`
      SELECT ${REVIEW_COLUMNS}, p.title AS plan_title, u.name AS owner_name
        FROM plan_reviews r
        JOIN home_plans p ON p.id = r.plan_id AND p.deleted_at IS NULL
        JOIN users u ON u.id = r.owner_user_id
       WHERE r.id = ${reviewId} AND r.reviewer_user_id = ${me}
         AND NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${me} AND b.blocked_user_id = r.owner_user_id)
                             OR (b.blocker_user_id = r.owner_user_id AND b.blocked_user_id = ${me}))
       ${lock ? sql`FOR UPDATE OF r` : sql``}`)) as unknown as (ReviewRow & {
      plan_title: string;
      owner_name: string | null;
    })[];
    const row = rows[0];
    // Withdrawn and declined requests grant nothing (DS-054 item 6).
    if (!row || row.status === 'withdrawn' || row.status === 'declined')
      throw new ApiError('NOT_FOUND');
    return row;
  }

  async reviewerList(actor: UserActor, query: ReviewerListQuery): Promise<ReviewerRequestList> {
    await this.assertOn();
    const me = actor.userId;
    const rows = (await this.db.execute(sql`
      SELECT ${REVIEW_COLUMNS}, p.title AS plan_title, u.name AS owner_name
        FROM plan_reviews r
        JOIN home_plans p ON p.id = r.plan_id AND p.deleted_at IS NULL
        JOIN users u ON u.id = r.owner_user_id
       WHERE r.reviewer_user_id = ${me} AND r.status NOT IN ('withdrawn', 'declined')
         AND NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${me} AND b.blocked_user_id = r.owner_user_id)
                             OR (b.blocker_user_id = r.owner_user_id AND b.blocked_user_id = ${me}))
       ORDER BY r.requested_at DESC LIMIT 100`)) as unknown as (ReviewRow & {
      plan_title: string;
      owner_name: string | null;
    })[];
    return {
      items: rows
        .filter((r) => !query.status || r.effective_status === query.status)
        .map((r) => ({
          id: r.id,
          plan_title: r.plan_title,
          owner_first_name: firstNameOf(r.owner_name),
          version: r.version,
          status: r.effective_status,
          scope: r.scope as PlanReviewSummary['scope'],
          requested_at: iso(r.requested_at),
          request_expires_at: iso(r.request_expires_at),
        })),
    };
  }

  /** The named version only, its report and the reviewer's comments (DS-054 items 6 and 7). */
  async reviewerDetail(actor: UserActor, reviewId: string): Promise<PlanReviewDetail> {
    await this.assertOn();
    const row = await this.reviewerRow(this.db, actor.userId, reviewId);
    if (row.effective_status === 'expired') throw new ApiError('PLAN_REVIEW_EXPIRED');
    const [version] = (await this.db.execute(sql`
      SELECT scene, status FROM home_plan_versions
       WHERE plan_id = ${row.plan_id} AND version = ${row.version}`)) as unknown as {
      scene: unknown;
      status: PlanReviewSummary['status'];
    }[];
    if (!version) throw new ApiError('NOT_FOUND');
    const stored = PlansService.readStored(row.plan_id, version.scene);
    const scene = {
      ...stored,
      reviews: await reviewEntriesFor(this.db, row.plan_id, row.version, stored),
    };
    const findings = validatePlan(scene, undefined, { extended: true });
    const report = buildValidationReport(
      scene,
      findings,
      statusLadder(scene, findings, row.version),
      {
        plan_id: row.plan_id,
        version: row.version,
        title: row.plan_title,
        generated_at: iso(new Date()),
        stored_status: null,
      },
    );
    return {
      review: this.toSummary(row),
      plan_title: row.plan_title,
      owner_first_name: firstNameOf(row.owner_name),
      scene,
      report,
      comments: await this.comments(this.db, row.id),
    };
  }

  private open(row: ReviewRow) {
    if (row.effective_status === 'expired') throw new ApiError('PLAN_REVIEW_EXPIRED');
    if (row.effective_status !== 'requested' && row.effective_status !== 'accepted')
      throw new ApiError('PLAN_REVIEW_STATE', { status: row.effective_status });
  }

  async accept(actor: UserActor, reviewId: string): Promise<PlanReviewSummary> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      if (row.effective_status === 'requested')
        await tx.execute(sql`
          UPDATE plan_reviews SET status = 'accepted', responded_at = now() WHERE id = ${reviewId}`);
      return this.toSummary(await this.reviewerRow(tx, actor.userId, reviewId));
    });
  }

  async decline(
    actor: UserActor,
    reviewId: string,
    body: DeclinePlanReview,
  ): Promise<PlanReviewSummary> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      await tx.execute(sql`
        UPDATE plan_reviews SET status = 'declined', responded_at = now(), decline_reason = ${body.reason}
         WHERE id = ${reviewId}`);
      const [after] = (await tx.execute(sql`
        SELECT ${REVIEW_COLUMNS} FROM plan_reviews r WHERE r.id = ${reviewId}`)) as unknown as ReviewRow[];
      return this.toSummary(after!);
    });
  }

  /** A comment's anchor must be on the named version: a finding key of its report, an element id
   * of its scene, or a point on one of its levels (422 otherwise). */
  private async checkAnchor(tx: Runner, row: ReviewRow, body: CreateReviewComment) {
    if (body.finding_key === undefined && body.element_id === undefined && !body.point?.level_id)
      return;
    const [version] = (await tx.execute(sql`
      SELECT scene FROM home_plan_versions WHERE plan_id = ${row.plan_id} AND version = ${row.version}`)) as unknown as {
      scene: unknown;
    }[];
    const scene = PlansService.readStored(row.plan_id, version!.scene);
    if (body.element_id !== undefined && !planIds(scene).has(body.element_id))
      throw new ApiError('PLAN_REVIEW_ANCHOR_INVALID', { anchor: 'element' });
    if (body.point?.level_id && !scene.levels.some((l) => l.id === body.point!.level_id))
      throw new ApiError('PLAN_REVIEW_ANCHOR_INVALID', { anchor: 'point' });
    if (body.finding_key !== undefined) {
      const keys = new Set(validatePlan(scene, undefined, { extended: true }).map(findingKey));
      if (!keys.has(body.finding_key))
        throw new ApiError('PLAN_REVIEW_ANCHOR_INVALID', { anchor: 'finding' });
    }
  }

  async addComment(
    actor: UserActor,
    reviewId: string,
    body: CreateReviewComment,
  ): Promise<ReviewComment> {
    await this.assertOn();
    if (screenText(body.body) !== null) throw new ApiError('BLOCKED_TEXT');
    const limits = await this.limits();
    return this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      await this.checkAnchor(tx, row, body);
      const [n] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM plan_review_comments WHERE review_id = ${reviewId}`)) as unknown as {
        n: number;
      }[];
      if (Number(n!.n) >= limits.comments_per_review)
        throw new ApiError('PLAN_REVIEW_LIMIT_REACHED', {
          comments_per_review: limits.comments_per_review,
        });
      const [c] = (await tx.execute(sql`
        INSERT INTO plan_review_comments (review_id, author_user_id, finding_key, element_id, level_id, x_mm, y_mm, body)
        VALUES (${reviewId}, ${actor.userId}, ${body.finding_key ?? null}, ${body.element_id ?? null},
                ${body.point?.level_id ?? null}, ${body.point?.x_mm ?? null}, ${body.point?.y_mm ?? null}, ${body.body})
        RETURNING id`)) as unknown as { id: string }[];
      // The first comment marks the request accepted (DS-054 item 8).
      if (row.effective_status === 'requested')
        await tx.execute(sql`
          UPDATE plan_reviews SET status = 'accepted', responded_at = now() WHERE id = ${reviewId}`);
      return (await this.comments(tx, reviewId)).find((x) => x.id === c!.id)!;
    });
  }

  async editComment(
    actor: UserActor,
    reviewId: string,
    commentId: string,
    body: UpdateReviewComment,
  ): Promise<ReviewComment> {
    await this.assertOn();
    if (screenText(body.body) !== null) throw new ApiError('BLOCKED_TEXT');
    return this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      const done = (await tx.execute(sql`
        UPDATE plan_review_comments SET body = ${body.body}, updated_at = now()
         WHERE id = ${commentId} AND review_id = ${reviewId} AND author_user_id = ${actor.userId}
           AND deleted_at IS NULL
        RETURNING id`)) as unknown as { id: string }[];
      if (!done.length) throw new ApiError('NOT_FOUND');
      return (await this.comments(tx, reviewId)).find((x) => x.id === commentId)!;
    });
  }

  async deleteComment(actor: UserActor, reviewId: string, commentId: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      const done = (await tx.execute(sql`
        UPDATE plan_review_comments SET deleted_at = now()
         WHERE id = ${commentId} AND review_id = ${reviewId} AND author_user_id = ${actor.userId}
           AND deleted_at IS NULL
        RETURNING id`)) as unknown as { id: string }[];
      if (!done.length) throw new ApiError('NOT_FOUND');
    });
  }

  /** DS-054 item 9: eligibility again at submit; the request must not be expired. */
  async submit(
    actor: UserActor,
    reviewId: string,
    body: SubmitPlanReview,
  ): Promise<PlanReviewSummary> {
    await this.assertOn();
    if (screenText(body.summary) !== null) throw new ApiError('BLOCKED_TEXT');
    const policy = await this.policy();
    const limits = await this.limits();
    return this.db.transaction(async (tx) => {
      const row = await this.reviewerRow(tx, actor.userId, reviewId, true);
      this.open(row);
      const pro = await reviewerRecord(tx, { userId: actor.userId });
      if (!pro || !reviewerEligible(pro, policy)) throw new ApiError('PLAN_REVIEW_NOT_ELIGIBLE');
      await tx.execute(sql`
        UPDATE plan_reviews
           SET status = 'submitted', submitted_at = now(), responded_at = COALESCE(responded_at, now()),
               outcome = ${body.outcome}, summary = ${body.summary},
               reviewer_name_snapshot = ${pro.display_name.slice(0, 120)},
               review_expires_at = now() + make_interval(days => ${limits.review_expiry_days})
         WHERE id = ${reviewId}`);
      await this.notifications.emit(tx, {
        userId: row.owner_user_id,
        copy: NTF.planReviewSubmitted(firstNameOf(pro.display_name), row.plan_id),
        entity: { type: 'home_plan', id: row.plan_id },
        dedupeKey: `planreview:${reviewId}:submitted`,
        actorUserId: actor.userId,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'plan_review.submit',
        entityType: 'plan_review',
        entityId: reviewId,
        after: { outcome: body.outcome, ladder: LADDER_OUTCOMES.includes(body.outcome) },
      });
      await this.events.write(
        tx,
        { userId: actor.userId, role: actor.activeRole },
        'plan_review_submitted',
        { plan_id: row.plan_id, review_id: reviewId, version: row.version, outcome: body.outcome },
      );
      return this.toSummary(await this.reviewerRow(tx, actor.userId, reviewId));
    });
  }
}
