import { Inject, Injectable } from '@nestjs/common';
import {
  EXECUTION_APPROVAL_WORDING,
  EXECUTION_APPROVAL_WORDING_VERSION,
  type ApproveExecution,
  type CreateSiteVisit,
  type ExecutionApprovalState,
  type PutSiteMeasurements,
  type SiteMeasurement,
  type SiteVisitDetail,
  type SiteVisitList,
  type SiteVisitListQuery,
  type SiteVisitSubmitted,
  type SiteVisitSummary,
  type WithdrawExecutionApproval,
} from '@tatva/contracts';
import { executionSnapshot, screenText, type ApproverRole } from '@tatva/core';
import {
  analysePlan,
  applySiteVerification,
  compareSiteMeasurements,
  drawnWallLengths,
  geometryFingerprint,
  statusLadder,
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
import { firstNameOf, reviewerEligible, reviewerRecord } from '../plan-reviews/eligibility';
import { reviewEntriesFor } from '../plan-reviews/review-entries';
import { planAccess } from '../plans/plan-access';
import { ApprovalsService } from '../projects/approvals.service';
import { insertVersionRow, lockBreaches, preparePlan } from '../plans/plan-store';
import { PlansService } from '../plans/plans.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { pgArray } from '../catalogue/sql-array';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: string | Date | null) => (v === null ? null : iso(v));
const day = (v: Date) =>
  v.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

interface VisitRow {
  id: string;
  plan_id: string;
  version: number;
  owner_user_id: string;
  visitor_user_id: string | null;
  visitor_professional_id: string | null;
  review_id: string | null;
  visitor_name_snapshot: string;
  request_note: string | null;
  status: string;
  effective_status: SiteVisitSummary['status'];
  requested_at: string | Date;
  submitted_at: string | Date | null;
  withdrawn_at: string | Date | null;
  expires_at: string | Date;
  result_version: number | null;
  tolerance_mm: number | null;
}

const VISIT_COLUMNS = sql`
  v.*, CASE WHEN v.status IN ('requested', 'in_progress') AND v.expires_at <= now() THEN 'expired'
            ELSE v.status END AS effective_status`;

interface ApprovalRow {
  id: string;
  plan_id: string;
  version: number;
  owner_user_id: string;
  owner_name_snapshot: string;
  owner_approved_at: string | Date | null;
  reviewer_user_id: string | null;
  reviewer_review_id: string | null;
  reviewer_name_snapshot: string;
  reviewer_approved_at: string | Date | null;
  completed_at: string | Date | null;
  withdrawn_at: string | Date | null;
}

/**
 * BF-141 running DS-055: site visits and two-party execution approval. The only code that writes
 * `site_visits`, `site_measurements`, `site_measurement_photos` and `execution_approvals` (a test
 * fails if any other module does), and the only path that writes `site_verified` lengths (on
 * submit, as a new version authored by the visitor). Who may visit follows SD-10 option A (the
 * plan's reviewing professional); approval needs the homeowner and the reviewing professional
 * (SD-11 option B), each from their own session. Both switches are off until counsel reads the
 * wording. No staff override, no AI, no payment, quote or contract.
 */
@Injectable()
export class SiteVisitsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly plans: PlansService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly idempotency: IdempotencyService,
    private readonly approvals: ApprovalsService,
  ) {}

  /**
   * W0.04: an execution decision in the approvals record (scope execution). The owner's row has role
   * homeowner and the reviewer's role professional, each its own chain, so both rows of one version
   * stand side by side. Approving twice changes nothing, as the source's COALESCE does.
   */
  private async recordExecution(
    tx: Runner,
    me: string,
    planId: string,
    version: number,
    reviewId: string | null,
    role: ApproverRole,
    decision: 'approved' | 'withdrawn',
    actor?: string,
  ) {
    const [p] = (await tx.execute(sql`
      SELECT project_id FROM home_plans WHERE id = ${planId}`)) as unknown as {
      project_id: string | null;
    }[];
    await this.approvals.record(tx, {
      homeProjectId: p?.project_id ?? null,
      subjectKind: 'execution',
      subjectId: planId,
      subjectVersion: version,
      subjectRefId: reviewId,
      scope: 'execution',
      decision,
      snapshot: executionSnapshot({ plan_id: planId, version, review_id: reviewId }),
      approverUserId: me,
      approverRole: role,
      ...(actor && actor !== me
        ? {
            actorUserId: actor,
            wording: 'Withdrawn because the other party withdrew the approval.',
          }
        : {}),
      wordingVersion: EXECUTION_APPROVAL_WORDING_VERSION,
      pins: { plan: { plan_id: planId, version } },
      same: 'skip',
    });
  }

  private get db() {
    return this.handle.db;
  }

  private async on(key: 'planSiteVisit' | 'planExecutionApproval'): Promise<boolean> {
    return (await this.settings.get(SETTING[key].key, SETTING[key].schema)).enabled;
  }

  private async assertVisitsOn(): Promise<void> {
    await this.plans.assertOn();
    if (!(await this.on('planSiteVisit'))) throw new ApiError('NOT_FOUND');
  }

  private async assertApprovalOn(): Promise<void> {
    await this.plans.assertOn();
    if (!(await this.on('planExecutionApproval'))) throw new ApiError('NOT_FOUND');
  }

  private limits() {
    return this.settings.get(SETTING.planSiteVisitLimits.key, SETTING.planSiteVisitLimits.schema);
  }

  private eligibility() {
    return this.settings.get(
      SETTING.planSiteVisitEligibility.key,
      SETTING.planSiteVisitEligibility.schema,
    );
  }

  private async versionScene(runner: Runner, planId: string, version: number) {
    const [row] = (await runner.execute(sql`
      SELECT scene, findings FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as {
      scene: unknown;
      findings: unknown;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    return { scene: PlansService.readStored(planId, row.scene), findings: row.findings };
  }

  // -------------------------------------------------------------------------------------------
  // Mapping

  private async measurements(runner: Runner, visitId: string): Promise<SiteMeasurement[]> {
    const rows = (await runner.execute(sql`
      SELECT m.element_id, m.measured_mm, m.note,
             COALESCE(array_agg(ph.file_id ORDER BY ph.file_id) FILTER (WHERE ph.file_id IS NOT NULL), '{}') AS photos
        FROM site_measurements m
        LEFT JOIN site_measurement_photos ph ON ph.measurement_id = m.id
       WHERE m.visit_id = ${visitId}
       GROUP BY m.id ORDER BY m.element_id`)) as unknown as {
      element_id: string;
      measured_mm: number;
      note: string | null;
      photos: string[];
    }[];
    return rows.map((r) => ({
      element_id: r.element_id,
      measured_mm: r.measured_mm,
      note: r.note,
      photo_file_ids: r.photos,
    }));
  }

  private async toSummary(runner: Runner, v: VisitRow): Promise<SiteVisitSummary> {
    const { scene } = await this.versionScene(runner, v.plan_id, v.version);
    const measured = await this.measurements(runner, v.id);
    const differences =
      v.status === 'submitted' && v.tolerance_mm !== null
        ? compareSiteMeasurements(
            scene,
            measured.map((m) => ({
              element_id: m.element_id,
              measured_mm: m.measured_mm,
              photos: m.photo_file_ids.length,
            })),
            v.tolerance_mm,
          )
        : [];
    return {
      id: v.id,
      plan_id: v.plan_id,
      version: v.version,
      status: v.effective_status,
      visitor_name: v.visitor_name_snapshot,
      visitor_first_name: firstNameOf(v.visitor_name_snapshot, 'Your professional'),
      request_note: v.request_note,
      requested_at: iso(v.requested_at),
      submitted_at: isoOrNull(v.submitted_at),
      withdrawn_at: isoOrNull(v.withdrawn_at),
      expires_at: iso(v.expires_at),
      result_version: v.result_version,
      tolerance_mm: v.tolerance_mm,
      wall_count: scene.walls.length,
      measured_count: measured.length,
      differences,
    };
  }

  /**
   * The submitted review that lets this professional visit (SD-10 A): a submitted, unremoved review
   * by them of this version, or of a version with the same geometry.
   */
  private async visitingReview(
    runner: Runner,
    planId: string,
    version: number,
    professionalId: string,
  ): Promise<string | null> {
    const { scene } = await this.versionScene(runner, planId, version);
    const [row] = (await runner.execute(sql`
      SELECT id FROM plan_reviews
       WHERE plan_id = ${planId} AND reviewer_professional_id = ${professionalId}
         AND status = 'submitted' AND removed_by_owner_at IS NULL
         AND (review_expires_at IS NULL OR review_expires_at > now())
         AND (version = ${version} OR geometry_fingerprint = ${geometryFingerprint(scene)})
       ORDER BY submitted_at DESC LIMIT 1`)) as unknown as { id: string }[];
    return row?.id ?? null;
  }

  private async visitorAllowed(
    runner: Runner,
    planId: string,
    version: number,
    pro: Awaited<ReturnType<typeof reviewerRecord>>,
  ): Promise<string | null> {
    if (!pro) return null;
    const rule = await this.eligibility();
    if (rule.policy !== 'reviewer') return null;
    const reviewPolicy = await this.settings.get(
      SETTING.planReviewEligibility.key,
      SETTING.planReviewEligibility.schema,
    );
    const policy = rule.reviewer_policy ? { policy: rule.reviewer_policy } : reviewPolicy;
    if (!reviewerEligible(pro, policy)) return null;
    return this.visitingReview(runner, planId, version, pro.professional_id);
  }

  // -------------------------------------------------------------------------------------------
  // Owner

  async create(
    actor: UserActor,
    planId: string,
    body: CreateSiteVisit,
    key: string | undefined,
  ): Promise<{ status: number; body: SiteVisitSummary; replayed: boolean }> {
    await this.assertVisitsOn();
    const me = actor.userId;
    if (body.note && screenText(body.note) !== null) throw new ApiError('BLOCKED_TEXT');
    await planAccess(this.db, me, planId, 'owner');
    const limits = await this.limits();
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /plans/:id/site-visits', key, body: { planId, ...body } },
        async () => {
          await planAccess(tx, me, planId, 'owner', true);
          await this.versionScene(tx, planId, body.version);
          const pro = await reviewerRecord(tx, { professionalId: body.professional_id });
          if (!pro || pro.user_id === me) throw new ApiError('PLAN_SITE_NOT_ELIGIBLE');
          const reviewId = await this.visitorAllowed(tx, planId, body.version, pro);
          if (!reviewId) throw new ApiError('PLAN_SITE_NOT_ELIGIBLE');
          const [blocked] = (await tx.execute(sql`
            SELECT 1 AS x FROM blocks
             WHERE (blocker_user_id = ${me} AND blocked_user_id = ${pro.user_id})
                OR (blocker_user_id = ${pro.user_id} AND blocked_user_id = ${me}) LIMIT 1`)) as unknown as {
            x: number;
          }[];
          if (blocked) throw new ApiError('PLAN_SITE_NOT_ELIGIBLE');
          await tx.execute(sql`
            UPDATE site_visits SET status = 'expired'
             WHERE plan_id = ${planId} AND version = ${body.version}
               AND status IN ('requested', 'in_progress') AND expires_at <= now()`);
          const [open] = (await tx.execute(sql`
            SELECT 1 AS x FROM site_visits WHERE plan_id = ${planId} AND version = ${body.version}
               AND status IN ('requested', 'in_progress')`)) as unknown as { x: number }[];
          if (open) throw new ApiError('PLAN_SITE_DUPLICATE');
          const [row] = (await tx.execute(sql`
            INSERT INTO site_visits (plan_id, version, owner_user_id, visitor_user_id, visitor_professional_id,
                                     review_id, visitor_name_snapshot, request_note, expires_at)
            VALUES (${planId}, ${body.version}, ${me}, ${pro.user_id}, ${pro.professional_id}, ${reviewId},
                    ${pro.display_name.slice(0, 120)}, ${body.note ?? null},
                    now() + make_interval(days => ${limits.visit_expiry_days}))
            RETURNING id`)) as unknown as { id: string }[];
          const id = row!.id;
          const [owner] = (await tx.execute(
            sql`SELECT name FROM users WHERE id = ${me}`,
          )) as unknown as {
            name: string | null;
          }[];
          await this.notifications.emit(tx, {
            userId: pro.user_id,
            copy: NTF.planSiteVisitRequested(firstNameOf(owner?.name), id),
            entity: { type: 'home_plan', id: planId },
            dedupeKey: `sitevisit:${id}:requested`,
            actorUserId: me,
          });
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: me },
            action: 'site_visit.request',
            entityType: 'site_visit',
            entityId: id,
            after: { plan_id: planId, version: body.version },
          });
          return {
            status: 201,
            resourceType: 'site_visit',
            resourceId: id,
            body: await this.toSummary(tx, await this.ownerVisit(tx, me, planId, id)),
          };
        },
        async (_type, id) => this.toSummary(tx, await this.ownerVisit(tx, me, planId, id)),
      ),
    );
  }

  private async ownerVisit(
    runner: Runner,
    me: string,
    planId: string,
    visitId: string,
    lock = false,
  ): Promise<VisitRow> {
    const rows = (await runner.execute(sql`
      SELECT ${VISIT_COLUMNS} FROM site_visits v
       WHERE v.id = ${visitId} AND v.plan_id = ${planId} AND v.owner_user_id = ${me}
       ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as VisitRow[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0];
  }

  async list(actor: UserActor, planId: string): Promise<SiteVisitList> {
    await this.assertVisitsOn();
    await planAccess(this.db, actor.userId, planId, 'owner');
    const rows = (await this.db.execute(sql`
      SELECT ${VISIT_COLUMNS} FROM site_visits v
       WHERE v.plan_id = ${planId} AND v.owner_user_id = ${actor.userId}
       ORDER BY v.requested_at DESC LIMIT 50`)) as unknown as VisitRow[];
    const items: SiteVisitSummary[] = [];
    for (const r of rows) items.push(await this.toSummary(this.db, r));
    return { items };
  }

  async withdraw(actor: UserActor, planId: string, visitId: string): Promise<SiteVisitSummary> {
    await this.assertVisitsOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner');
      const v = await this.ownerVisit(tx, me, planId, visitId, true);
      if (v.effective_status !== 'requested' && v.effective_status !== 'in_progress')
        throw new ApiError('PLAN_SITE_STATE', { status: v.effective_status });
      await tx.execute(sql`
        UPDATE site_visits SET status = 'withdrawn', withdrawn_at = now() WHERE id = ${visitId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'site_visit.withdraw',
        entityType: 'site_visit',
        entityId: visitId,
      });
      return this.toSummary(tx, await this.ownerVisit(tx, me, planId, visitId));
    });
  }

  // -------------------------------------------------------------------------------------------
  // Visitor

  private async visitorVisit(
    runner: Runner,
    me: string,
    visitId: string,
    lock = false,
  ): Promise<
    VisitRow & { plan_title: string; owner_name: string | null; current_version: number }
  > {
    const rows = (await runner.execute(sql`
      SELECT ${VISIT_COLUMNS}, p.title AS plan_title, p.current_version, u.name AS owner_name
        FROM site_visits v
        JOIN home_plans p ON p.id = v.plan_id AND p.deleted_at IS NULL
        JOIN users u ON u.id = v.owner_user_id
       WHERE v.id = ${visitId} AND v.visitor_user_id = ${me} AND v.status <> 'withdrawn'
         AND NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${me} AND b.blocked_user_id = v.owner_user_id)
                             OR (b.blocker_user_id = v.owner_user_id AND b.blocked_user_id = ${me}))
       ${lock ? sql`FOR UPDATE OF v` : sql``}`)) as unknown as (VisitRow & {
      plan_title: string;
      owner_name: string | null;
      current_version: number;
    })[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0];
  }

  private openVisit(v: VisitRow) {
    if (v.effective_status === 'expired') throw new ApiError('PLAN_SITE_EXPIRED');
    if (v.effective_status !== 'requested' && v.effective_status !== 'in_progress')
      throw new ApiError('PLAN_SITE_STATE', { status: v.effective_status });
  }

  async visitorList(actor: UserActor, query: SiteVisitListQuery): Promise<SiteVisitList> {
    await this.assertVisitsOn();
    const rows = (await this.db.execute(sql`
      SELECT ${VISIT_COLUMNS} FROM site_visits v
        JOIN home_plans p ON p.id = v.plan_id AND p.deleted_at IS NULL
       WHERE v.visitor_user_id = ${actor.userId} AND v.status <> 'withdrawn'
       ORDER BY v.requested_at DESC LIMIT 100`)) as unknown as VisitRow[];
    const items: SiteVisitSummary[] = [];
    for (const r of rows)
      if (!query.status || r.effective_status === query.status)
        items.push(await this.toSummary(this.db, r));
    return { items };
  }

  async visitorDetail(actor: UserActor, visitId: string): Promise<SiteVisitDetail> {
    await this.assertVisitsOn();
    const v = await this.visitorVisit(this.db, actor.userId, visitId);
    if (v.effective_status === 'expired') throw new ApiError('PLAN_SITE_EXPIRED');
    const { scene } = await this.versionScene(this.db, v.plan_id, v.version);
    const drawn = drawnWallLengths(scene);
    const levelOf = new Map(scene.nodes.map((n) => [n.id, n.level_id]));
    const levelName = new Map(scene.levels.map((l) => [l.id, l.name]));
    const roomName = new Map(scene.rooms.map((r) => [r.id, r.name]));
    const roomsOfWall = new Map<string, Set<string>>();
    for (const level of scene.levels) {
      const an = analysePlan(scene, level.id);
      for (const e of an.edges)
        for (const f of e.faces) {
          const room = f >= 0 ? an.roomOfFace.get(f) : undefined;
          if (room) roomsOfWall.set(e.wall_id, (roomsOfWall.get(e.wall_id) ?? new Set()).add(room));
        }
    }
    const limits = await this.limits();
    return {
      visit: await this.toSummary(this.db, v),
      plan_title: v.plan_title,
      owner_first_name: firstNameOf(v.owner_name),
      walls: scene.walls.map((w) => {
        const level = levelOf.get(w.a) ?? '';
        return {
          wall_id: w.id,
          level_id: level,
          level_name: levelName.get(level) ?? '',
          rooms: [...(roomsOfWall.get(w.id) ?? [])].map((id) => roomName.get(id) ?? id).sort(),
          drawn_mm: drawn.get(w.id) ?? 0,
        };
      }),
      measurements: await this.measurements(this.db, v.id),
      limits: {
        tolerance_mm: limits.tolerance_mm,
        photos_min_per_wall: limits.photos_min_per_wall,
        photos_max_per_wall: limits.photos_max_per_wall,
      },
    };
  }

  /** Replaces the visit's measurements (the phone keeps drafts; this is the sent set). */
  async putMeasurements(
    actor: UserActor,
    visitId: string,
    body: PutSiteMeasurements,
  ): Promise<SiteVisitDetail> {
    await this.assertVisitsOn();
    const me = actor.userId;
    const limits = await this.limits();
    for (const m of body.measurements)
      if (m.note && screenText(m.note) !== null) throw new ApiError('BLOCKED_TEXT');
    await this.db.transaction(async (tx) => {
      const v = await this.visitorVisit(tx, me, visitId, true);
      this.openVisit(v);
      const { scene } = await this.versionScene(tx, v.plan_id, v.version);
      const drawn = drawnWallLengths(scene);
      for (const m of body.measurements) {
        if (!drawn.has(m.element_id))
          throw new ApiError('PLAN_SITE_MEASUREMENT_INVALID', {
            reason: 'unknown_element',
            element_id: m.element_id,
          });
        if (m.photo_file_ids.length > limits.photos_max_per_wall)
          throw new ApiError('PLAN_SITE_MEASUREMENT_INVALID', { reason: 'too_many_photos' });
      }
      const photoIds = [...new Set(body.measurements.flatMap((m) => m.photo_file_ids))];
      if (photoIds.length) {
        const ok = (await tx.execute(sql`
          SELECT id FROM files
           WHERE id = ANY(${pgArray(photoIds, 'uuid')})
             AND owner_user_id = ${me} AND purpose::text = 'site_photo' AND deleted_at IS NULL
             AND upload_completed_at IS NOT NULL`)) as unknown as { id: string }[];
        if (ok.length !== photoIds.length)
          throw new ApiError('PLAN_SITE_MEASUREMENT_INVALID', { reason: 'photo_not_allowed' });
      }
      await tx.execute(sql`DELETE FROM site_measurements WHERE visit_id = ${visitId}`);
      for (const m of body.measurements) {
        const [row] = (await tx.execute(sql`
          INSERT INTO site_measurements (visit_id, element_kind, element_id, drawn_mm, measured_mm, note)
          VALUES (${visitId}, 'wall', ${m.element_id}, ${drawn.get(m.element_id)!}, ${m.measured_mm}, ${m.note ?? null})
          RETURNING id`)) as unknown as { id: string }[];
        for (const f of m.photo_file_ids)
          await tx.execute(sql`
            INSERT INTO site_measurement_photos (measurement_id, file_id) VALUES (${row!.id}, ${f})`);
      }
      await tx.execute(sql`
        UPDATE site_visits SET status = 'in_progress', started_at = COALESCE(started_at, now())
         WHERE id = ${visitId}`);
    });
    return this.visitorDetail(actor, visitId);
  }

  /**
   * DS-055 item 7: the only path that writes `site_verified`. The visit's version must still be
   * current (else 409 `PLAN_SITE_VERSION_STALE`, D-DS row); the new version is the visit's scene
   * with only in-tolerance walls verified, authored by the visitor, with the note naming the visit.
   */
  async submit(actor: UserActor, visitId: string): Promise<SiteVisitSubmitted> {
    await this.assertVisitsOn();
    const me = actor.userId;
    const limits = await this.limits();
    return this.db.transaction(async (tx) => {
      const v = await this.visitorVisit(tx, me, visitId, true);
      this.openVisit(v);
      await tx.execute(sql`SELECT 1 FROM home_plans WHERE id = ${v.plan_id} FOR UPDATE`);
      const [head] = (await tx.execute(sql`
        SELECT current_version FROM home_plans WHERE id = ${v.plan_id}`)) as unknown as {
        current_version: number;
      }[];
      if (head!.current_version !== v.version)
        throw new ApiError('PLAN_SITE_VERSION_STALE', { current_version: head!.current_version });
      const pro = await reviewerRecord(tx, { userId: me });
      if (!(await this.visitorAllowed(tx, v.plan_id, v.version, pro)))
        throw new ApiError('PLAN_SITE_NOT_ELIGIBLE');
      const measured = await this.measurements(tx, visitId);
      if (!measured.length)
        throw new ApiError('PLAN_SITE_MEASUREMENT_INVALID', { reason: 'nothing_measured' });
      if (measured.some((m) => m.photo_file_ids.length < limits.photos_min_per_wall))
        throw new ApiError('PLAN_SITE_MEASUREMENT_INVALID', {
          reason: 'photos_missing',
          photos_min_per_wall: limits.photos_min_per_wall,
        });
      const { scene } = await this.versionScene(tx, v.plan_id, v.version);
      const name = pro!.display_name.slice(0, 120);
      const applied = applySiteVerification(
        scene,
        measured.map((m) => ({
          element_id: m.element_id,
          measured_mm: m.measured_mm,
          photos: m.photo_file_ids.length,
        })),
        limits.tolerance_mm,
        { visitor_name: name, date: day(new Date()) },
      );
      const next = v.version + 1;
      const ready = preparePlan(applied.plan, next, [], undefined, new Set(applied.verified));
      // W1.07 (AC-07): a site visit is never refused; what it breaks is audited for the owner.
      const notices = await lockBreaches(tx, v.plan_id, scene, ready.scene);
      if (notices.length > 0)
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: me },
          action: 'plan.lock_notice',
          entityType: 'home_plan',
          entityId: v.plan_id,
          after: {
            version: next,
            breaches: notices.map((n) => ({ lock_id: n.lock_id, kind: n.kind })),
          },
        });
      await insertVersionRow(tx, v.plan_id, next, ready, me, {
        kind: 'save',
        note: `Site visit by ${name}, ${day(new Date())}`.slice(0, 200),
      });
      await tx.execute(
        sql`UPDATE home_plans SET current_version = ${next} WHERE id = ${v.plan_id}`,
      );
      await tx.execute(sql`
        UPDATE site_visits SET status = 'submitted', submitted_at = now(), result_version = ${next},
               tolerance_mm = ${limits.tolerance_mm}, visitor_name_snapshot = ${name}
         WHERE id = ${visitId}`);
      await this.notifications.emit(tx, {
        userId: v.owner_user_id,
        copy: NTF.planSiteVisitSubmitted(firstNameOf(name), v.plan_id),
        entity: { type: 'home_plan', id: v.plan_id },
        dedupeKey: `sitevisit:${visitId}:submitted`,
        actorUserId: me,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'site_visit.submit',
        entityType: 'site_visit',
        entityId: visitId,
        after: {
          result_version: next,
          verified: applied.verified.length,
          outside: applied.outside.length,
        },
      });
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole },
        'plan_site_visit_recorded',
        {
          plan_id: v.plan_id,
          visit_id: visitId,
          result_version: next,
          verified_count: applied.verified.length,
          outside_count: applied.outside.length,
        },
      );
      return {
        result_version: next,
        verified_count: applied.verified.length,
        outside_count: applied.outside.length,
        differences: compareSiteMeasurements(
          scene,
          measured.map((m) => ({
            element_id: m.element_id,
            measured_mm: m.measured_mm,
            photos: m.photo_file_ids.length,
          })),
          limits.tolerance_mm,
        ),
      };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Execution approval (SD-11 option B)

  /** Ladder at "Site verified" on this version, and the review that counts for it. */
  private async readiness(runner: Runner, planId: string, version: number) {
    const [row] = (await runner.execute(sql`
      SELECT scene, findings FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as {
      scene: unknown;
      findings: Parameters<typeof statusLadder>[1] | null;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    const stored = PlansService.readStored(planId, row.scene);
    const entries = await reviewEntriesFor(runner, planId, version, stored);
    const ladder = statusLadder({ ...stored, reviews: entries }, row.findings ?? [], version);
    const ready = ladder.find((s) => s.step === 'site_verified')!.reached;
    const fingerprint = geometryFingerprint(stored);
    const [review] = (await runner.execute(sql`
      SELECT r.id, r.reviewer_user_id, r.reviewer_name_snapshot FROM plan_reviews r
       WHERE r.plan_id = ${planId} AND r.status = 'submitted' AND r.removed_by_owner_at IS NULL
         AND (r.review_expires_at IS NULL OR r.review_expires_at > now())
         AND r.outcome IN ('no_concerns', 'minor_concerns')
         AND (r.version = ${version}
              OR (r.geometry_fingerprint = ${fingerprint}
                  AND EXISTS (SELECT 1 FROM site_visits sv WHERE sv.plan_id = r.plan_id AND sv.version = r.version
                                 AND sv.status = 'submitted' AND sv.result_version = ${version})))
       ORDER BY r.submitted_at DESC LIMIT 1`)) as unknown as {
      id: string;
      reviewer_user_id: string | null;
      reviewer_name_snapshot: string;
    }[];
    return { ready, review: review ?? null };
  }

  private async approvalRow(
    runner: Runner,
    planId: string,
    version: number,
    lock = false,
  ): Promise<ApprovalRow | null> {
    const rows = (await runner.execute(sql`
      SELECT * FROM execution_approvals
       WHERE plan_id = ${planId} AND version = ${version} AND withdrawn_at IS NULL
       ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as ApprovalRow[];
    return rows[0] ?? null;
  }

  private async state(
    runner: Runner,
    planId: string,
    version: number,
    ownerName: string,
  ): Promise<ExecutionApprovalState> {
    const { ready, review } = await this.readiness(runner, planId, version);
    const row = await this.approvalRow(runner, planId, version);
    return {
      plan_id: planId,
      version,
      ready,
      enabled: await this.on('planExecutionApproval'),
      wording: EXECUTION_APPROVAL_WORDING,
      wording_version: EXECUTION_APPROVAL_WORDING_VERSION,
      owner: {
        name: row?.owner_name_snapshot ?? ownerName,
        approved_at: isoOrNull(row?.owner_approved_at ?? null),
      },
      reviewer:
        row || review
          ? {
              name: row?.reviewer_name_snapshot ?? review!.reviewer_name_snapshot,
              approved_at: isoOrNull(row?.reviewer_approved_at ?? null),
            }
          : null,
      completed_at: isoOrNull(row?.completed_at ?? null),
      withdrawn_at: null,
    };
  }

  private async ownerName(runner: Runner, userId: string): Promise<string> {
    const [u] = (await runner.execute(
      sql`SELECT name FROM users WHERE id = ${userId}`,
    )) as unknown as {
      name: string | null;
    }[];
    return (u?.name ?? 'Homeowner').slice(0, 120);
  }

  /** The owner's read (works while switched off, with `enabled: false`). */
  async approvalForOwner(
    actor: UserActor,
    planId: string,
    version?: number,
  ): Promise<ExecutionApprovalState> {
    await this.plans.assertOn();
    const { plan } = await planAccess(this.db, actor.userId, planId, 'owner');
    return this.state(
      this.db,
      planId,
      version ?? plan.current_version,
      await this.ownerName(this.db, actor.userId),
    );
  }

  /** The reviewer's read: only the professional whose review counts for that version. */
  async approvalForReviewer(
    actor: UserActor,
    reviewId: string,
    version?: number,
  ): Promise<ExecutionApprovalState> {
    await this.plans.assertOn();
    const { planId, current, ownerUserId } = await this.reviewerPlan(
      this.db,
      actor.userId,
      reviewId,
    );
    return this.state(
      this.db,
      planId,
      version ?? current,
      await this.ownerName(this.db, ownerUserId),
    );
  }

  private async reviewerPlan(runner: Runner, me: string, reviewId: string) {
    const [row] = (await runner.execute(sql`
      SELECT r.plan_id, p.current_version, r.owner_user_id FROM plan_reviews r
        JOIN home_plans p ON p.id = r.plan_id AND p.deleted_at IS NULL
       WHERE r.id = ${reviewId} AND r.reviewer_user_id = ${me} AND r.status = 'submitted'`)) as unknown as {
      plan_id: string;
      current_version: number;
      owner_user_id: string;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    return { planId: row.plan_id, current: row.current_version, ownerUserId: row.owner_user_id };
  }

  async approve(
    actor: UserActor,
    party: { kind: 'owner'; planId: string } | { kind: 'reviewer'; reviewId: string },
    body: ApproveExecution,
  ): Promise<ExecutionApprovalState> {
    await this.assertApprovalOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      let planId: string;
      let ownerUserId: string;
      if (party.kind === 'owner') {
        const { plan } = await planAccess(tx, me, party.planId, 'owner', true);
        planId = plan.id;
        ownerUserId = me;
        if (plan.current_version !== body.version)
          throw new ApiError('PLAN_APPROVAL_NOT_READY', { reason: 'not_current_version' });
      } else {
        const r = await this.reviewerPlan(tx, me, party.reviewId);
        planId = r.planId;
        ownerUserId = r.ownerUserId;
        await tx.execute(sql`SELECT 1 FROM home_plans WHERE id = ${planId} FOR UPDATE`);
        if (r.current !== body.version)
          throw new ApiError('PLAN_APPROVAL_NOT_READY', { reason: 'not_current_version' });
      }
      const { ready, review } = await this.readiness(tx, planId, body.version);
      if (!ready || !review || !review.reviewer_user_id)
        throw new ApiError('PLAN_APPROVAL_NOT_READY', { reason: 'not_site_verified' });
      if (party.kind === 'reviewer') {
        if (review.id !== party.reviewId || review.reviewer_user_id !== me)
          throw new ApiError('NOT_FOUND');
        const pro = await reviewerRecord(tx, { userId: me });
        const policy = await this.settings.get(
          SETTING.planReviewEligibility.key,
          SETTING.planReviewEligibility.schema,
        );
        if (!pro || !reviewerEligible(pro, policy)) throw new ApiError('PLAN_REVIEW_NOT_ELIGIBLE');
      }
      if (review.reviewer_user_id === ownerUserId) throw new ApiError('PLAN_APPROVAL_SAME_PERSON');
      let row = await this.approvalRow(tx, planId, body.version, true);
      if (!row) {
        await tx.execute(sql`
          INSERT INTO execution_approvals (plan_id, version, owner_user_id, owner_name_snapshot, reviewer_user_id,
                                           reviewer_review_id, reviewer_name_snapshot, wording_version)
          VALUES (${planId}, ${body.version}, ${ownerUserId}, ${await this.ownerName(tx, ownerUserId)},
                  ${review.reviewer_user_id}, ${review.id}, ${review.reviewer_name_snapshot.slice(0, 120)},
                  ${EXECUTION_APPROVAL_WORDING_VERSION})`);
        row = (await this.approvalRow(tx, planId, body.version, true))!;
      }
      if (row.completed_at) throw new ApiError('PLAN_APPROVAL_LOCKED');
      if (party.kind === 'reviewer' && row.reviewer_user_id !== me) throw new ApiError('NOT_FOUND');
      const column = party.kind === 'owner' ? sql`owner_approved_at` : sql`reviewer_approved_at`;
      await tx.execute(sql`
        UPDATE execution_approvals SET ${column} = COALESCE(${column}, now()) WHERE id = ${row.id}`);
      const after = (await this.approvalRow(tx, planId, body.version, true))!;
      await this.recordExecution(
        tx,
        me,
        planId,
        body.version,
        review.id,
        party.kind === 'owner' ? 'homeowner' : 'professional',
        'approved',
      );
      const complete = after.owner_approved_at !== null && after.reviewer_approved_at !== null;
      if (complete)
        await tx.execute(
          sql`UPDATE execution_approvals SET completed_at = now() WHERE id = ${row.id}`,
        );
      const ownerLink = `/studio/plan/approve/${planId}`;
      const reviewerLink = `/studio/plan/review/${review.id}/approve`;
      if (complete) {
        for (const [userId, link] of [
          [ownerUserId, ownerLink],
          [review.reviewer_user_id, reviewerLink],
        ] as const)
          await this.notifications.emit(tx, {
            userId,
            copy: NTF.planApprovalComplete(link),
            entity: { type: 'home_plan', id: planId },
            dedupeKey: `approval:${row.id}:complete:${userId}`,
          });
      } else {
        const other = party.kind === 'owner' ? review.reviewer_user_id : ownerUserId;
        const name =
          party.kind === 'owner' ? after.owner_name_snapshot : after.reviewer_name_snapshot;
        await this.notifications.emit(tx, {
          userId: other,
          copy: NTF.planApprovalWaiting(
            firstNameOf(name),
            party.kind === 'owner' ? reviewerLink : ownerLink,
          ),
          entity: { type: 'home_plan', id: planId },
          dedupeKey: `approval:${row.id}:waiting:${party.kind}`,
          actorUserId: me,
        });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'execution_approval.approve',
        entityType: 'execution_approval',
        entityId: row.id,
        after: { party: party.kind, version: body.version, complete },
      });
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole },
        'plan_execution_approved',
        { plan_id: planId, version: body.version, party: party.kind },
      );
      return this.state(tx, planId, body.version, after.owner_name_snapshot);
    });
  }

  async withdrawApproval(
    actor: UserActor,
    party: { kind: 'owner'; planId: string } | { kind: 'reviewer'; reviewId: string },
    body: WithdrawExecutionApproval,
  ): Promise<ExecutionApprovalState> {
    await this.assertApprovalOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const planId =
        party.kind === 'owner'
          ? (await planAccess(tx, me, party.planId, 'owner', true)).plan.id
          : (await this.reviewerPlan(tx, me, party.reviewId)).planId;
      const row = await this.approvalRow(tx, planId, body.version, true);
      if (!row) throw new ApiError('NOT_FOUND');
      if (party.kind === 'reviewer' && row.reviewer_user_id !== me) throw new ApiError('NOT_FOUND');
      if (row.completed_at) throw new ApiError('PLAN_APPROVAL_LOCKED');
      await tx.execute(sql`
        UPDATE execution_approvals SET withdrawn_at = now(), withdrawn_by = ${me} WHERE id = ${row.id}`);
      // W0.04: the withdrawal voids both halves in the source, so both chains get a withdrawn row
      // (each only while it holds an approval in force). The other party's row is in their own name
      // with wording that says the other party withdrew; the audit row names who acted.
      const mine: ApproverRole = party.kind === 'owner' ? 'homeowner' : 'professional';
      const theirs: ApproverRole = party.kind === 'owner' ? 'professional' : 'homeowner';
      const theirId = party.kind === 'owner' ? row.reviewer_user_id : row.owner_user_id;
      await this.recordExecution(
        tx,
        me,
        planId,
        body.version,
        row.reviewer_review_id,
        mine,
        'withdrawn',
      );
      if (theirId)
        await this.recordExecution(
          tx,
          theirId,
          planId,
          body.version,
          row.reviewer_review_id,
          theirs,
          'withdrawn',
          me,
        );
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'execution_approval.withdraw',
        entityType: 'execution_approval',
        entityId: row.id,
        after: { party: party.kind, version: body.version },
      });
      return this.state(tx, planId, body.version, row.owner_name_snapshot);
    });
  }
}
