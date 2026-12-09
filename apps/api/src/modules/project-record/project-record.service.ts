import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  computeTotals,
  diffEstimates,
  estimateLineAmount,
  projectEventFallbackText,
  ESTIMATE_LINES_MAX,
  PlanSceneAny,
  QuotationBody,
  QuotationUnit,
  type BoqLine,
  type EstimateStaleness,
  type FillFromPlan,
  type FillFromPlanResult,
  type FillFromPlanSkip,
  type CancelProjectBody,
  type CreateProjectBody,
  type Estimate,
  type EstimateDiff,
  type EstimateDraftBody,
  type EstimateLine,
  type EstimateLineInput,
  type EstimateList,
  type LineSpec,
  type PatchProjectBody,
  type Project,
  type ProjectCancelCode,
  type ProjectEventCardPayload,
  type ProjectEventKind,
  type ProjectList,
  type ProjectListQuery,
  type ProjectSide,
  type SendEstimateBody,
} from '@tatva/contracts';
import {
  ESTIMATE_APPROVAL_WORDING_VERSION,
  estimateSnapshot,
  isVerifiedNow,
  screenText,
} from '@tatva/core';
import { estimateStaleness, libraryMaterial, planBoq, upgradePlan } from '@tatva/design';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApprovalsService } from '../projects/approvals.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import {
  counterpartState,
  loadConversation,
  sideOf,
  type Runner,
} from '../conversations/conversation-views';
import { NTF, type InAppCopy } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import {
  homeownerNameOf,
  writableFor,
  type WriteAction,
  loadEstimate,
  loadEstimates,
  loadEstimateMilestones,
  loadLines,
  loadProject,
  PROJECT_JOINS,
  proNameOf,
  proSnapshotName,
  sideOfProject,
  summaryColumns,
  toEstimate,
  toProject,
  toProjectSummary,
  type EstimateRow,
  type ProjectRow,
  type SummaryRow,
} from './project-record.views';
import {
  applyAcceptedMilestones,
  assertSendable,
  copyMilestones,
  writeDraftMilestones,
} from './project-milestones.store';

const HOUR_S = 3_600;
export const DAY_S = 86_400;
/** Fallbacks when `limits.rate` does not hold the key (seed 032 adds them; estimates, D-PR1-20). */
const DEFAULT_LIMITS = {
  project_create_per_day: 10,
  estimate_send_per_hour: 6,
  project_nudge_per_day: 1,
  // W4.04: a reminder of one submitted milestone, per milestone (no seed; staff may add the key).
  milestone_nudge_per_day: 1,
  // W4.01: snags and issues one person raises on one job per day (an estimate, D-S2-4103), and a
  // reminder of one fixed snag per day (no seed; staff may add the keys).
  issue_raise_per_day: 30,
  issue_nudge_per_day: 1,
  // W4.02: handover packs one job may ask for in a day (an estimate, D-S2-4206; no seed).
  project_export_per_day: 10,
} as const;

/** The parts of a stored design scene a fill reads; the rest of the scene is not this module's. */
const FillScene = z.object({
  room: z.object({ name: z.string() }).passthrough(),
  objects: z
    .array(
      z
        .object({
          id: z.string(),
          catalog_id: z.string().nullable().optional(),
          label: z.string(),
          width_mm: z.number(),
          depth_mm: z.number(),
          height_mm: z.number(),
          material_id: z.string().nullable().optional(),
        })
        .passthrough(),
    )
    .max(200),
});

type LineIn = EstimateLineInput & { line_key: string };

const mm = (n: number) => Math.min(100_000, Math.max(1, Math.round(n)));

/** Screens every free-text field (BLOCKED_TEXT); the text is never echoed or logged (F-12). */
function screen(...texts: (string | null | undefined)[]) {
  for (const t of texts) if (t && screenText(t) !== null) throw new ApiError('BLOCKED_TEXT');
}

function screenLine(l: EstimateLineInput) {
  screen(l.label, l.room, l.spec?.note, l.spec?.finish);
}

const state = (reason: string) => new ApiError('PROJECT_STATE', { reason });

/**
 * A new engagement needs a professional who is verified now (MVP brief 3 Dec 2026, section 7.4;
 * MVP-D-132, recorded 3 Dec 2026). Starting a project, and sending or accepting its first estimate, are refused
 * once verification is revoked (or was never granted). Work already under way continues
 * (MVP-D-056): reads, drafts, declines, cancels, and change estimates on an active project.
 */
async function assertProfessionalVerified(tx: Tx, professionalId: string): Promise<void> {
  const [pro] = (await tx.execute(sql`
    SELECT verification_status FROM professionals WHERE id = ${professionalId}`)) as unknown as {
    verification_status: string;
  }[];
  if (!isVerifiedNow(pro?.verification_status)) throw state('professional_not_verified');
}

/**
 * Project record, Part 1 (PR1.2; TATVA-DOCS/33-PROJECT-RECORD/03 sections 2 to 4, corrected by
 * PROJECT-RECORD-PART-1/02). A project is one home job between the homeowner and the professional of one
 * active conversation, with a versioned, item-wise estimate. No money moves through Tatva (D-PR1-23).
 * Only the two people reach a project; anyone else reads NOT_FOUND, and so does everyone while
 * `features.project_record` is off. A block between the pair freezes every write (PROJECT_STATE with
 * reason `frozen`); reads stay. Every write runs in one transaction with its `project_events` row, and the
 * changes the other side must see post a `project_event` card and a notice.
 */
@Injectable()
export class ProjectRecordService {
  private readonly cursorKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly settings: SettingsService,
    private readonly events: ServerEventsService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  // -------------------------------------------------------------------------------------------
  // Switch, seats and state

  /** Also used by ProjectMilestonesService (W4.04). */
  async assertOn(): Promise<void> {
    const flag = await this.settings.get(
      SETTING.projectRecordFeatures.key,
      SETTING.projectRecordFeatures.schema,
    );
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  /** Also used by ProjectMilestonesService (W4.04). */
  async limit(key: keyof typeof DEFAULT_LIMITS): Promise<number> {
    const limits = (await this.settings.get(
      SETTING.rateLimits.key,
      SETTING.rateLimits.schema,
    )) as Record<string, unknown>;
    const v = limits[key];
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : DEFAULT_LIMITS[key];
  }

  /**
   * The project for one of its two people. `seat` limits a route to one side: the other side reads
   * NOT_FOUND, as a stranger does. On routes either side may use, the active role must be the seat
   * (ROLE_REQUIRED), as conversations do.
   * Also used by ProjectMilestonesService (W4.04).
   */
  async project(
    runner: Runner,
    actor: UserActor,
    id: string,
    opts: { seat?: ProjectSide; lock?: boolean } = {},
  ): Promise<{ row: ProjectRow; side: ProjectSide }> {
    const row = await loadProject(runner, id, actor.userId, opts.lock);
    if (!row) throw new ApiError('NOT_FOUND');
    const side = sideOfProject(row, actor.userId);
    if (opts.seat && opts.seat !== side) throw new ApiError('NOT_FOUND');
    if (!opts.seat && actor.activeRole !== side) {
      throw new ApiError('ROLE_REQUIRED', { required_role: side });
    }
    return { row, side };
  }

  /**
   * Writes need an open project, no block between the pair and both people still members. Also used
   * by ProjectMilestonesService (W4.04).
   */
  assertWritable(row: ProjectRow) {
    if (row.blocked) throw state('frozen');
    this.assertStatus(row, 'record');
    this.assertLive(row);
  }

  /** W4.03: 409 PROJECT_STATE (the state as the reason) unless the action accepts the job's state. */
  assertStatus(row: ProjectRow, action: WriteAction) {
    if (!writableFor(action, row.status)) throw state(row.status);
  }

  /**
   * W4.02: no block between the pair and both people still members, whatever the state. Handover
   * writes (request, withdraw, line checks, the homeowner's snag) check their own state on top; estimate
   * and milestone writes keep `assertWritable`, so they stay refused during handover (D-S2-4201).
   */
  assertLive(row: ProjectRow) {
    if (row.blocked) throw state('frozen');
    if (row.ho_status === 'deleted' || row.pro_deleted || row.pro_user_status === 'deleted') {
      throw state('member_left');
    }
  }

  private async view(runner: Runner, row: ProjectRow, me: string): Promise<Project> {
    const fresh = (await loadProject(runner, row.id, me)) ?? row;
    const side = sideOfProject(fresh, me);
    return toProject(fresh, me, await loadEstimates(runner, row.id, side));
  }

  private async draftOf(runner: Runner, projectId: string): Promise<EstimateRow | null> {
    const [d] = (await runner.execute(sql`
      SELECT version FROM project_estimates WHERE project_id = ${projectId} AND status = 'draft'`)) as unknown as {
      version: number;
    }[];
    return d ? loadEstimate(runner, projectId, d.version) : null;
  }

  private async estimateOut(runner: Runner, projectId: string, version: number): Promise<Estimate> {
    const e = await loadEstimate(runner, projectId, version);
    if (!e) throw new ApiError('NOT_FOUND');
    return toEstimate(
      e,
      await loadLines(runner, projectId, version),
      await loadEstimateMilestones(runner, projectId, version),
    );
  }

  // -------------------------------------------------------------------------------------------
  // Boards, cards, notices

  /** A board shared into this conversation (an unrevoked conversation share of a live board). */
  private async assertSharedBoard(runner: Runner, conversationId: string, boardId: string) {
    const rows = (await runner.execute(sql`
      SELECT 1 FROM board_shares s JOIN boards b ON b.id = s.board_id
       WHERE s.conversation_id = ${conversationId} AND s.kind = 'conversation' AND s.revoked_at IS NULL
         AND b.id = ${boardId} AND b.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = ${conversationId}
                       AND m.kind = 'board' AND m.card->>'board_id' = ${boardId}::text)
       LIMIT 1`)) as unknown as unknown[];
    if (rows.length === 0) throw new ApiError('NOT_FOUND');
  }

  /**
   * W0.03: the home project a new job hangs from. It must be a live project owned by the job's
   * homeowner: an unknown or deleted one is 404 PROJECT_NOT_FOUND, one owned by someone else 409
   * PROJECT_MISMATCH. While `projects.job_home_project` is off a job may still be created without one
   * (installed apps); once on, it is required.
   */
  private async homeProjectFor(
    tx: Tx,
    homeownerId: string,
    body: CreateProjectBody,
  ): Promise<string | null> {
    if (!body.home_project_id) {
      const required = await this.settings.get(
        SETTING.jobHomeProject.key,
        SETTING.jobHomeProject.schema,
      );
      if (required.enabled)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ field: 'home_project_id', rule: 'required' }],
        });
      return null;
    }
    const [hp] = (await tx.execute(sql`
      SELECT owner_user_id FROM home_projects
       WHERE id = ${body.home_project_id} AND deleted_at IS NULL
       FOR SHARE`)) as unknown as { owner_user_id: string }[];
    if (!hp) throw new ApiError('PROJECT_NOT_FOUND');
    if (hp.owner_user_id !== homeownerId) throw new ApiError('PROJECT_MISMATCH');
    return body.home_project_id;
  }

  /**
   * W0.04: the homeowner's decision on an estimate version, in the approvals record (scope
   * commercial, role homeowner), with the design version the job was accepted against pinned. A job
   * has no plan of its own, so the plan pin is null.
   */
  private async recordEstimate(
    tx: Tx,
    row: {
      id: string;
      design_project_id: string | null;
      design_version: number | null;
      board_id: string | null;
    },
    me: string,
    version: number,
    totalPaise: number,
    decision: 'approved' | 'rejected',
  ) {
    const [j] = (await tx.execute(sql`
      SELECT home_project_id FROM projects WHERE id = ${row.id}`)) as unknown as {
      home_project_id: string | null;
    }[];
    const design =
      row.design_project_id && row.design_version !== null
        ? { design_project_id: row.design_project_id, version: Number(row.design_version) }
        : null;
    await this.approvals.record(tx, {
      homeProjectId: j?.home_project_id ?? null,
      subjectKind: 'estimate',
      subjectId: row.id,
      subjectVersion: version,
      scope: 'commercial',
      decision,
      snapshot: estimateSnapshot({
        job_id: row.id,
        version,
        total_paise: totalPaise,
        design_project_id: row.design_project_id,
        design_version: row.design_version,
        board_id: row.board_id,
      }),
      approverUserId: me,
      approverRole: 'homeowner',
      wordingVersion: ESTIMATE_APPROVAL_WORDING_VERSION,
      pins: { design, plan: null },
      same: 'skip',
    });
  }

  /** A history row with no card (project_updated). */
  /** Also used by ProjectMilestonesService (W4.04). */
  async history(
    tx: Tx,
    projectId: string,
    kind: ProjectEventKind,
    actorUserId: string,
    payload: Record<string, unknown>,
  ) {
    await tx.execute(sql`
      INSERT INTO project_events (project_id, kind, actor_user_id, payload)
      VALUES (${projectId}, ${kind}::project_event_kind, ${actorUserId}, ${JSON.stringify(payload)}::jsonb)`);
  }

  /**
   * The history row and its `project_event` card (D-PR1-05). The event id is chosen first so the card can
   * name it and the row can name its message in one insert each (the API may not update history). The card
   * moves the inbox order and the actor's read marker, as every other card.
   * Also used by ProjectMilestonesService (W4.04).
   */
  async card(
    tx: Tx,
    row: ProjectRow,
    side: ProjectSide,
    actorUserId: string,
    kind: ProjectEventKind,
    extra: Pick<
      ProjectEventCardPayload,
      | 'version'
      | 'total_paise'
      | 'reason'
      | 'cancel_code'
      | 'milestone_id'
      | 'milestone_title'
      | 'from_date'
      | 'to_date'
      | 'issue_id'
      | 'issue_title'
    >,
    payload: Record<string, unknown>,
  ): Promise<string> {
    const eventId = randomUUID();
    const proName = proNameOf(row);
    const card: ProjectEventCardPayload = {
      type: 'project_event',
      event_id: eventId,
      project_id: row.id,
      kind,
      title: row.title,
      professional_name: proName,
      ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)),
    };
    const actor = side === 'professional' ? proName : homeownerNameOf(row).name;
    const body = projectEventFallbackText(kind, { actor, title: row.title });
    const [message] = (await tx.execute(sql`
      INSERT INTO messages (conversation_id, sender_user_id, kind, body, card, client_msg_id, created_at)
      VALUES (${row.conversation_id}, ${actorUserId}, 'project_event', ${body}, ${JSON.stringify(card)}::jsonb,
              ${randomUUID()}, clock_timestamp())
      RETURNING id`)) as unknown as { id: string }[];
    const marker = sql.raw(
      side === 'homeowner' ? 'homeowner_last_read_message_id' : 'professional_last_read_message_id',
    );
    await tx.execute(sql`
      UPDATE conversations SET last_message_at = now(), ${marker} = ${message!.id}
       WHERE id = ${row.conversation_id}`);
    await tx.execute(sql`
      INSERT INTO project_events (id, project_id, kind, actor_user_id, payload, message_id)
      VALUES (${eventId}, ${row.id}, ${kind}::project_event_kind, ${actorUserId},
              ${JSON.stringify(payload)}::jsonb, ${message!.id})`);
    return eventId;
  }

  /** Also used by ProjectMilestonesService (W4.04). */
  async notify(
    tx: Tx,
    row: ProjectRow,
    to: ProjectSide,
    actorUserId: string,
    copy: InAppCopy,
    dedupeKey: string,
  ) {
    await this.notifications.emit(tx, {
      userId: to === 'homeowner' ? row.homeowner_user_id : row.pro_user_id,
      copy,
      entity: { type: 'project', id: row.id },
      dedupeKey,
      actorUserId,
    });
  }

  /** Also used by ProjectMilestonesService (W4.04). */
  async touch(tx: Tx, projectId: string) {
    await tx.execute(sql`UPDATE projects SET updated_at = now() WHERE id = ${projectId}`);
  }

  /** Also used by ProjectMilestonesService (W4.04). */
  rateLimited(oldest: string | null, windowS: number): ApiError {
    const until = oldest ? new Date(oldest).getTime() + windowS * 1000 : Date.now();
    const retry = Math.max(1, Math.ceil((until - Date.now()) / 1000));
    return new ApiError('RATE_LIMITED', { retry_after_s: retry }, undefined, {
      'Retry-After': String(retry),
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /conversations/{id}/projects

  async create(
    actor: UserActor,
    conversationId: string,
    body: CreateProjectBody,
  ): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const conv = await loadConversation(tx, conversationId, me, true);
      if (!conv || sideOf(conv, me) !== 'professional') throw new ApiError('NOT_FOUND');
      if (conv.blocked) throw state('frozen');
      if (conv.status !== 'active') throw state('conversation_not_active');
      if (counterpartState(conv, 'professional') !== 'active') throw state('member_left');
      await assertProfessionalVerified(tx, conv.professional_id);
      screen(body.title);
      if (body.board_id) await this.assertSharedBoard(tx, conv.id, body.board_id);
      const homeProjectId = await this.homeProjectFor(tx, conv.homeowner_user_id, body);
      const [open] = (await tx.execute(sql`
        SELECT 1 FROM projects
         WHERE conversation_id = ${conv.id} AND status IN ('proposed', 'active', 'handover')`)) as unknown as unknown[];
      if (open) throw state('open_project');
      const limit = await this.limit('project_create_per_day');
      const [made] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw('to_char(min(created_at) AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\')')} AS oldest
          FROM projects WHERE created_by_user_id = ${me} AND created_at > now() - interval '1 day'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(made?.n ?? 0) >= limit) throw this.rateLimited(made?.oldest ?? null, DAY_S);

      const [inserted] = (await tx.execute(sql`
        INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, board_id,
                              created_by_user_id, home_project_id)
        VALUES (${conv.id}, ${conv.homeowner_user_id}, ${conv.professional_id}, ${body.title},
                ${body.board_id ?? null}, ${me}, ${homeProjectId})
        RETURNING id`)) as unknown as { id: string }[];
      const projectId = inserted!.id;
      if (homeProjectId)
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: me },
          action: 'project.home_project_link',
          entityType: 'project',
          entityId: projectId,
          after: { home_project_id: homeProjectId, linked_by: 'create' },
        });
      await tx.execute(sql`
        INSERT INTO project_estimates (project_id, version) VALUES (${projectId}, 1)`);
      await this.history(tx, projectId, 'project_updated', me, { change: 'created' });
      await this.events.write(tx, { userId: me, role: 'professional' }, 'project_created', {
        project_id: projectId,
        conversation_id: conv.id,
      });
      const row = (await loadProject(tx, projectId, me))!;
      return this.view(tx, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // GET /projects, GET /projects/{id}

  async list(actor: UserActor, query: ProjectListQuery): Promise<ProjectList> {
    await this.assertOn();
    const me = actor.userId;
    const side: ProjectSide = actor.activeRole ?? 'homeowner';
    const limit = query.limit ?? 20;
    const hash = inputHash({ side, list: 'projects' });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const mine = side === 'homeowner' ? sql`p.homeowner_user_id = ${me}` : sql`pr.user_id = ${me}`;
    const page = after
      ? sql`AND (p.updated_at, p.id) < (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const rows = (await this.db.db.execute(sql`
      SELECT ${summaryColumns(side)} ${PROJECT_JOINS}
       WHERE ${mine} ${page}
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT ${limit + 1}`)) as unknown as SummaryRow[];
    const data = rows.slice(0, limit);
    const last = data.at(-1);
    return {
      data: data.map((r) => toProjectSummary(r, me)),
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [last.sort_at], id: last.id }, hash)
          : null,
    };
  }

  async get(actor: UserActor, id: string): Promise<Project> {
    await this.assertOn();
    const { row } = await this.project(this.db.db, actor, id);
    return this.view(this.db.db, row, actor.userId);
  }

  // -------------------------------------------------------------------------------------------
  // PATCH /projects/{id}, PUT /projects/{id}/design

  async patch(actor: UserActor, id: string, body: PatchProjectBody): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      if (row.status !== 'proposed') throw state(row.status);
      if (body.title !== undefined) screen(body.title);
      if (body.board_id) await this.assertSharedBoard(tx, row.conversation_id, body.board_id);
      const fields: string[] = [];
      if (body.title !== undefined && body.title !== row.title) fields.push('title');
      if (body.board_id !== undefined && body.board_id !== row.board_id) fields.push('board');
      if (fields.length > 0) {
        await tx.execute(sql`
          UPDATE projects
             SET title = ${body.title ?? row.title},
                 board_id = ${body.board_id === undefined ? row.board_id : body.board_id}
           WHERE id = ${row.id}`);
        await this.history(tx, row.id, 'project_updated', me, { fields });
      }
      return this.view(tx, row, me);
    });
  }

  /** The homeowner links one of their own designs, at its newest version, or clears it (D-PR1-09). */
  async linkDesign(actor: UserActor, id: string, designId: string | null): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'homeowner', lock: true });
      this.assertWritable(row);
      // W0.04: the design an estimate was accepted against is pinned; it cannot change after that.
      if (row.accepted_estimate_version !== null) throw state('accepted');
      let version: number | null = null;
      if (designId) {
        const [d] = (await tx.execute(sql`
          SELECT current_version FROM design_projects
           WHERE id = ${designId} AND owner_user_id = ${me} AND deleted_at IS NULL AND current_version >= 1`)) as unknown as {
          current_version: number;
        }[];
        if (!d) throw new ApiError('NOT_FOUND');
        version = Number(d.current_version);
      }
      if (designId !== row.design_project_id || version !== row.design_version) {
        await tx.execute(sql`
          UPDATE projects SET design_project_id = ${designId}, design_version = ${version}
           WHERE id = ${row.id}`);
        await this.history(tx, row.id, 'project_updated', me, {
          fields: ['design'],
          ...(version === null ? {} : { design_version: version }),
        });
      }
      return this.view(tx, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /projects/{id}/cancel

  async cancel(actor: UserActor, id: string, body: CancelProjectBody): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.project(tx, actor, id, { lock: true });
      this.assertWritable(row);
      const reason = body.reason?.trim() || null;
      if (row.status === 'active' && !reason) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.reason', rule: 'required' }],
        });
      }
      screen(reason);
      const code: ProjectCancelCode = side === 'homeowner' ? 'by_homeowner' : 'by_professional';
      await tx.execute(sql`
        UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = ${code},
                            cancel_reason = ${reason}
         WHERE id = ${row.id}`);
      const eventId = await this.card(
        tx,
        row,
        side,
        me,
        'project_cancelled',
        { cancel_code: code, ...(reason ? { reason } : {}) },
        { cancel_code: code, from_status: row.status },
      );
      const other: ProjectSide = side === 'homeowner' ? 'professional' : 'homeowner';
      await this.notify(
        tx,
        row,
        other,
        me,
        NTF.projectCancelled(row.title, row.id),
        `ntf75:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: side }, 'project_cancelled', {
        project_id: row.id,
        cancel_code: code,
        from_status: row.status as 'proposed' | 'active',
      });
      return this.view(tx, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Estimates: reads

  async listEstimates(actor: UserActor, id: string): Promise<EstimateList> {
    await this.assertOn();
    const { row, side } = await this.project(this.db.db, actor, id);
    const rows = await loadEstimates(this.db.db, row.id, side);
    return {
      data: rows.map((e) => ({
        version: e.version,
        status: e.status,
        total_paise: Number(e.total_paise),
        line_count: Number(e.line_count),
        sent_at: e.sent_at,
        decided_at: e.decided_at,
      })),
    };
  }

  /** A version the viewer may see: the draft only to the professional. */
  private async visibleEstimate(
    runner: Runner,
    row: ProjectRow,
    side: ProjectSide,
    version: number,
  ): Promise<EstimateRow> {
    const e = await loadEstimate(runner, row.id, version);
    if (!e || (side === 'homeowner' && e.status === 'draft')) throw new ApiError('NOT_FOUND');
    return e;
  }

  async getEstimate(actor: UserActor, id: string, version: number): Promise<Estimate> {
    await this.assertOn();
    const { row, side } = await this.project(this.db.db, actor, id);
    const e = await this.visibleEstimate(this.db.db, row, side, version);
    return toEstimate(
      e,
      await loadLines(this.db.db, row.id, version),
      await loadEstimateMilestones(this.db.db, row.id, version),
    );
  }

  /**
   * Lines added, removed and changed from `against` to `v`, matched on `line_key`. Without `against`: the
   * agreed version, else the newest version before `v` that the viewer may see (D-PR1-32).
   */
  async diff(
    actor: UserActor,
    id: string,
    version: number,
    against: number | undefined,
  ): Promise<EstimateDiff> {
    await this.assertOn();
    const runner = this.db.db;
    const { row, side } = await this.project(runner, actor, id);
    const to = await this.visibleEstimate(runner, row, side, version);
    let base = against;
    if (base === undefined) {
      const accepted = row.accepted_estimate_version;
      if (accepted !== null && accepted !== version) base = accepted;
      else {
        const earlier = (await loadEstimates(runner, row.id, side)).filter(
          (e) => e.version < version,
        );
        base = earlier.at(-1)?.version;
      }
    }
    if (base === undefined) throw new ApiError('NOT_FOUND');
    const from = await this.visibleEstimate(runner, row, side, base);
    return diffEstimates(
      {
        version: from.version,
        total_paise: Number(from.total_paise),
        lines: await loadLines(runner, row.id, from.version),
      },
      {
        version: to.version,
        total_paise: Number(to.total_paise),
        lines: await loadLines(runner, row.id, to.version),
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Estimates: the draft

  /**
   * The draft, made when there is none: the next version, copying the lines (with their `line_key`s),
   * terms and GST of the newest sent, accepted or declined version so the diff matches (D-PR1-33).
   */
  private async ensureDraft(tx: Tx, projectId: string): Promise<number> {
    const draft = await this.draftOf(tx, projectId);
    if (draft) return draft.version;
    const [base] = (await tx.execute(sql`
      SELECT version FROM project_estimates
       WHERE project_id = ${projectId} AND status IN ('sent', 'accepted', 'declined')
       ORDER BY version DESC LIMIT 1`)) as unknown as { version: number }[];
    const [next] = (await tx.execute(sql`
      SELECT coalesce(max(version), 0) + 1 AS v FROM project_estimates WHERE project_id = ${projectId}`)) as unknown as {
      v: number;
    }[];
    const version = Number(next!.v);
    if (base) {
      await tx.execute(sql`
        INSERT INTO project_estimates (project_id, version, payment_terms, gst_mode, gst_rate_percent,
                                       subtotal_paise, gst_paise, total_paise)
        SELECT project_id, ${version}, payment_terms, gst_mode, gst_rate_percent, subtotal_paise, gst_paise,
               total_paise
          FROM project_estimates WHERE project_id = ${projectId} AND version = ${base.version}`);
      await tx.execute(sql`
        INSERT INTO project_estimate_lines (project_id, version, line_no, line_key, room, kind, label, quantity,
                                            unit, rate_paise, amount_paise, spec, source)
        SELECT project_id, ${version}, line_no, line_key, room, kind, label, quantity, unit, rate_paise,
               amount_paise, spec, source
          FROM project_estimate_lines WHERE project_id = ${projectId} AND version = ${base.version}`);
      await copyMilestones(tx, projectId, base.version, version);
    } else {
      await tx.execute(sql`
        INSERT INTO project_estimates (project_id, version) VALUES (${projectId}, ${version})`);
    }
    return version;
  }

  /** Replaces the draft's lines and recomputes its totals with `computeTotals` (never a float round). */
  private async writeLines(
    tx: Tx,
    projectId: string,
    version: number,
    lines: readonly LineIn[],
    terms: {
      payment_terms: string;
      gst_mode: Estimate['gst_mode'];
      gst_rate_percent: number | null;
    },
  ) {
    if (lines.length > ESTIMATE_LINES_MAX) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.lines', rule: 'too_many_lines' }],
      });
    }
    const keys = new Set(lines.map((l) => l.line_key));
    if (keys.size !== lines.length) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.lines', rule: 'line_key_repeated' }],
      });
    }
    await tx.execute(sql`
      DELETE FROM project_estimate_lines WHERE project_id = ${projectId} AND version = ${version}`);
    if (lines.length > 0) {
      const records = lines.map((l, i) => ({
        line_no: i + 1,
        line_key: l.line_key,
        room: l.room,
        kind: l.kind,
        label: l.label,
        quantity: l.quantity,
        unit: l.unit,
        rate_paise: l.rate_paise,
        amount_paise: estimateLineAmount(l),
        spec: l.spec,
        source: l.source,
      }));
      await tx.execute(sql`
        INSERT INTO project_estimate_lines (project_id, version, line_no, line_key, room, kind, label, quantity,
                                            unit, rate_paise, amount_paise, spec, source)
        SELECT ${projectId}, ${version}, x.line_no, x.line_key, x.room, x.kind, x.label, x.quantity, x.unit,
               x.rate_paise, x.amount_paise, x.spec, x.source
          FROM jsonb_to_recordset(${JSON.stringify(records)}::jsonb) AS x(
                 line_no int, line_key uuid, room text, kind project_line_kind, label text, quantity numeric,
                 unit text, rate_paise bigint, amount_paise bigint, spec jsonb, source jsonb)`);
    }
    const totals = computeTotals(lines, terms);
    await tx.execute(sql`
      UPDATE project_estimates
         SET payment_terms = ${terms.payment_terms}, gst_mode = ${terms.gst_mode},
             gst_rate_percent = ${terms.gst_rate_percent}, subtotal_paise = ${totals.subtotal_paise},
             gst_paise = ${totals.gst_paise}, total_paise = ${totals.total_paise}
       WHERE project_id = ${projectId} AND version = ${version} AND status = 'draft'`);
    await this.touch(tx, projectId);
  }

  /** `PUT /projects/{id}/estimates/draft`: the whole draft, idempotent (D-PR1-13). */
  async putDraft(actor: UserActor, id: string, body: EstimateDraftBody): Promise<Estimate> {
    await this.assertOn();
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      screen(body.title, body.payment_terms);
      for (const l of body.lines) screenLine(l);
      if (body.title !== undefined && body.title !== row.title) {
        if (row.status !== 'proposed') throw state(row.status);
        await tx.execute(sql`UPDATE projects SET title = ${body.title} WHERE id = ${row.id}`);
      }
      // W4.04: a new draft starts from the newest sent version (lines and milestones), as the fills
      // do, so a draft saved without milestones keeps the agreed ones.
      const version = await this.ensureDraft(tx, row.id);
      const lines = body.lines.map((l) => ({ ...l, line_key: l.line_key ?? randomUUID() }));
      await this.writeLines(tx, row.id, version, lines, {
        payment_terms: body.payment_terms,
        gst_mode: body.gst_mode,
        gst_rate_percent: body.gst_rate_percent,
      });
      // W4.04: absent leaves the draft's milestones as they are (installed apps send none).
      if (body.milestones !== undefined) {
        const totals = computeTotals(lines, {
          gst_mode: body.gst_mode,
          gst_rate_percent: body.gst_rate_percent,
        });
        await writeDraftMilestones(tx, row.id, version, body.milestones, totals.total_paise);
      }
      return this.estimateOut(tx, row.id, version);
    });
  }

  private asInputs(lines: readonly EstimateLine[]): LineIn[] {
    return lines.map((l) => ({
      line_key: l.line_key,
      room: l.room,
      kind: l.kind,
      label: l.label,
      quantity: l.quantity,
      unit: l.unit,
      rate_paise: l.rate_paise,
      spec: l.spec,
      source: l.source,
    }));
  }

  /**
   * Fill from design (D-PR1-10): one unpriced line per object of the design version the homeowner linked
   * to this project, appended to the draft. A project with no linked design, or a design since deleted,
   * reads NOT_FOUND. Never prices anything.
   */
  async fillFromDesign(actor: UserActor, id: string): Promise<Estimate> {
    await this.assertOn();
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      if (!row.design_project_id || row.design_version === null) throw new ApiError('NOT_FOUND');
      const [v] = (await tx.execute(sql`
        SELECT dv.scene FROM design_versions dv JOIN design_projects dp ON dp.id = dv.project_id
         WHERE dv.project_id = ${row.design_project_id} AND dv.version = ${row.design_version}
           AND dp.owner_user_id = ${row.homeowner_user_id} AND dp.deleted_at IS NULL`)) as unknown as {
        scene: unknown;
      }[];
      if (!v) throw new ApiError('NOT_FOUND');
      const parsed = FillScene.safeParse(v.scene);
      if (!parsed.success) throw new ApiError('NOT_FOUND');
      const scene = parsed.data;
      const room = scene.room.name.trim().slice(0, 60) || null;
      const added: LineIn[] = scene.objects.map((o) => {
        const materialId = o.material_id?.slice(0, 80) ?? null;
        const spec: LineSpec = {
          width_mm: mm(o.width_mm),
          depth_mm: mm(o.depth_mm),
          height_mm: mm(o.height_mm),
          material_id: materialId,
          material_label: libraryMaterial(materialId)?.label.slice(0, 120) ?? null,
        };
        return {
          line_key: randomUUID(),
          room,
          kind: 'item',
          label: o.label.trim().slice(0, 120) || 'Item',
          quantity: 1,
          unit: 'nos',
          rate_paise: 0,
          spec,
          source: {
            kind: 'design',
            design_project_id: row.design_project_id!,
            version: row.design_version!,
            scene_object_id: o.id.slice(0, 80),
            catalog_id: o.catalog_id?.slice(0, 80) ?? null,
          },
        };
      });
      for (const l of added) screenLine(l);
      const version = await this.ensureDraft(tx, row.id);
      const current = await this.estimateOut(tx, row.id, version);
      await this.writeLines(tx, row.id, version, [...this.asInputs(current.lines), ...added], {
        payment_terms: current.payment_terms,
        gst_mode: current.gst_mode,
        gst_rate_percent: current.gst_rate_percent,
      });
      return this.estimateOut(tx, row.id, version);
    });
  }

  /**
   * Scenario 2 W3.06: fill from plan. Appends one line per BOQ line of the job's plan (a plan of the
   * job's home project, the newest unless `plan_id` names one; its current version unless
   * `plan_version`), with the BOQ quantity, unit, room and item, and a `plan` source naming the plan,
   * the version and the BOQ line id. `planBoq` is the only quantity source. A zero quantity, a unit
   * the estimate does not take, or a BOQ line already filled for that version is skipped and listed.
   * A specification line on the surface adds its maker and code; a published rate card with a band
   * prices the line (exact unit match only), else the rate stays 0. Over 300 lines is refused whole.
   * Only the job's professional fills (the homeowner is refused); the fill is a `project_updated`
   * history row. Behind `features.project_record` and `features.estimate_fill_from_plan`.
   */
  async fillFromPlan(
    actor: UserActor,
    id: string,
    body: FillFromPlan,
  ): Promise<FillFromPlanResult> {
    await this.assertOn();
    const flag = await this.settings.get(
      SETTING.estimateFillFromPlanFeatures.key,
      SETTING.estimateFillFromPlanFeatures.schema,
    );
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.project(tx, actor, id, { lock: true });
      if (side !== 'professional') throw new ApiError('FORBIDDEN');
      this.assertWritable(row);
      const [job] = (await tx.execute(sql`
        SELECT home_project_id FROM projects WHERE id = ${row.id}`)) as unknown as {
        home_project_id: string | null;
      }[];
      const noPlan = () =>
        new ApiError('NOT_FOUND', { reason: 'no_plan', message: 'Link a plan to this job first.' });
      if (!job?.home_project_id) throw noPlan();
      const [plan] = (await tx.execute(sql`
        SELECT p.id, p.current_version FROM home_plans p
         WHERE p.project_id = ${job.home_project_id} AND p.deleted_at IS NULL
           ${body.plan_id ? sql`AND p.id = ${body.plan_id}` : sql``}
         ORDER BY p.updated_at DESC LIMIT 1`)) as unknown as {
        id: string;
        current_version: number;
      }[];
      if (!plan) throw noPlan();
      const planVersion = body.plan_version ?? Number(plan.current_version);
      const [stored] = (await tx.execute(sql`
        SELECT scene, created_at FROM home_plan_versions
         WHERE plan_id = ${plan.id} AND version = ${planVersion}`)) as unknown as {
        scene: unknown;
        created_at: string | Date;
      }[];
      if (!stored) throw new ApiError('NOT_FOUND', { reason: 'no_plan_version' });
      const parsed = PlanSceneAny.safeParse(stored.scene);
      if (!parsed.success) throw new ApiError('NOT_FOUND', { reason: 'no_plan_version' });
      const boq = planBoq(upgradePlan(parsed.data), {
        generated_at: new Date(stored.created_at).toISOString(),
        plan_id: plan.id,
        version: planVersion,
        units: 'metric',
      });

      const specOf = await this.planSpecText(tx, plan.id);

      // Rates: a published card's item of the same category and unit, low or high.
      let items: {
        category: string;
        unit: string;
        low_paise: number;
        high_paise: number;
        item_code: string;
      }[] = [];
      if (body.rate_card_id && body.band) {
        items = (await tx.execute(sql`
          SELECT i.category, i.unit, i.low_paise::int AS low_paise, i.high_paise::int AS high_paise,
                 i.item_code
            FROM rate_card_items i JOIN rate_cards c ON c.id = i.card_id
           WHERE c.id = ${body.rate_card_id} AND c.status = 'published' AND c.withdrawn_at IS NULL
           ORDER BY i.item_code`)) as unknown as typeof items;
        if (items.length === 0) throw new ApiError('NOT_FOUND', { reason: 'no_rate_card' });
      }
      const rateOf = (category: string, unit: string) => {
        const it = items.find((i) => i.category === category && i.unit === unit);
        if (!it) return 0;
        return Number(body.band === 'high' ? it.high_paise : it.low_paise);
      };

      const version = await this.ensureDraft(tx, row.id);
      const current = await this.estimateOut(tx, row.id, version);
      const filled = new Set(
        current.lines.flatMap((l) =>
          l.source?.kind === 'plan' && l.source.plan_version === planVersion
            ? [l.source.boq_line_id]
            : [],
        ),
      );
      const skipped: FillFromPlanSkip[] = [];
      const added: LineIn[] = [];
      const units = new Set<string>(QuotationUnit.options);
      const all = [
        ...boq.rooms.flatMap((r) => r.lines.map((l) => ({ l, room: r.room_name }))),
        ...boq.home_lines.map((l) => ({ l, room: null as string | null })),
      ];
      for (const { l, room } of all) {
        if (l.category === 'area' || l.category === 'schedule') continue;
        if (filled.has(l.id)) {
          skipped.push({ boq_line_id: l.id, item: l.item, reason: 'already_filled' });
          continue;
        }
        if (!(l.quantity > 0)) {
          skipped.push({ boq_line_id: l.id, item: l.item, reason: 'zero_quantity' });
          continue;
        }
        if (!units.has(l.unit)) {
          skipped.push({ boq_line_id: l.id, item: l.item, reason: 'unit' });
          continue;
        }
        const finish = l.surface_ref ? specOf.get(l.surface_ref) : undefined;
        const spec: LineSpec | null =
          finish || l.caution
            ? {
                ...(finish ? { finish } : {}),
                ...(l.caution
                  ? { note: 'Measured from an estimate: measure before ordering' }
                  : {}),
              }
            : null;
        added.push({
          line_key: randomUUID(),
          room: room ? room.trim().slice(0, 60) || null : null,
          kind: 'item',
          label: l.item.trim().slice(0, 120) || 'Item',
          quantity: Math.min(1_000_000, Math.round(l.quantity * 100) / 100),
          unit: l.unit,
          rate_paise: rateOf(l.category, l.unit),
          spec,
          source: {
            kind: 'plan',
            plan_id: plan.id,
            plan_version: planVersion,
            boq_line_id: l.id,
            caution: l.caution,
            rate_card_id: body.rate_card_id && body.band ? body.rate_card_id : null,
            band: body.rate_card_id && body.band ? body.band : null,
          },
        });
      }
      if (current.lines.length + added.length > ESTIMATE_LINES_MAX)
        throw new ApiError('ESTIMATE_INCOMPLETE', {
          reason: 'too_many_lines',
          lines: current.lines.length + added.length,
          max: ESTIMATE_LINES_MAX,
        });
      for (const l of added) screenLine(l);
      await this.writeLines(tx, row.id, version, [...this.asInputs(current.lines), ...added], {
        payment_terms: current.payment_terms,
        gst_mode: current.gst_mode,
        gst_rate_percent: current.gst_rate_percent,
      });
      await this.history(tx, row.id, 'project_updated', actor.userId, {
        change: 'estimate_filled_from_plan',
        plan_id: plan.id,
        plan_version: planVersion,
        lines: added.length,
      });
      return {
        estimate: await this.estimateOut(tx, row.id, version),
        plan_id: plan.id,
        plan_version: planVersion,
        added: added.length,
        skipped,
      };
    });
  }

  /** W3.06/W3.07: the specification code text per BOQ surface ref (W3.01 lines of the plan). */
  private async planSpecText(tx: Tx, planId: string): Promise<Map<string, string>> {
    const specs = (await tx.execute(sql`
      SELECT s.subject_kind, s.subject_id, coalesce(m1.name, m2.name) AS maker, v.maker_sku,
             c.code, f.label AS finish
        FROM spec_items s
        LEFT JOIN catalogue_variants v ON v.id = s.variant_id
        LEFT JOIN catalogue_products cp ON cp.id = v.product_id
        LEFT JOIN catalogue_makers m1 ON m1.id = cp.maker_id
        LEFT JOIN spec_colours c ON c.id = s.colour_id
        LEFT JOIN catalogue_makers m2 ON m2.id = c.maker_id
        LEFT JOIN catalogue_finishes f ON f.id = s.finish_id
       WHERE s.plan_id = ${planId}`)) as unknown as {
      subject_kind: string;
      subject_id: string;
      maker: string | null;
      maker_sku: string | null;
      code: string | null;
      finish: string | null;
    }[];
    const specOf = new Map<string, string>();
    for (const sp of specs) {
      const [room, ...face] = sp.subject_id.split(':');
      const ref =
        sp.subject_kind === 'room_floor'
          ? `room:${sp.subject_id}:floor`
          : sp.subject_kind === 'ceiling'
            ? `room:${sp.subject_id}:ceiling`
            : sp.subject_kind === 'wall_face'
              ? `room:${room}:wall:${face.join(':')}`
              : null;
      if (!ref) continue;
      const text = [sp.maker, sp.code ?? sp.maker_sku ?? sp.finish].filter(Boolean).join(', ');
      if (text) specOf.set(ref, text.slice(0, 120));
    }
    return specOf;
  }

  /** W3.07: the plan's current version, BOQ and spec text, or null when the plan or version is gone. */
  private async planNow(tx: Tx, planId: string) {
    const [plan] = (await tx.execute(sql`
      SELECT p.current_version, v.scene, v.created_at FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.id = ${planId} AND p.deleted_at IS NULL`)) as unknown as {
      current_version: number;
      scene: unknown;
      created_at: string | Date;
    }[];
    if (!plan) return null;
    const parsed = PlanSceneAny.safeParse(plan.scene);
    if (!parsed.success) return null;
    const version = Number(plan.current_version);
    const boq = planBoq(upgradePlan(parsed.data), {
      generated_at: new Date(plan.created_at).toISOString(),
      plan_id: planId,
      version,
      units: 'metric',
    });
    const spec = await this.planSpecText(tx, planId);
    return {
      version,
      boq,
      specOf: (l: BoqLine) => (l.surface_ref ? (spec.get(l.surface_ref) ?? null) : null),
    };
  }

  /** W3.07: the staleness of one estimate version's lines against the plan as it is now. */
  private async stalenessOf(tx: Tx, lines: readonly EstimateLine[]): Promise<EstimateStaleness> {
    const first = lines.find((l) => l.source?.kind === 'plan');
    const empty: EstimateStaleness = {
      stale: false,
      reason: null,
      plan_id: null,
      from_plan_version: null,
      to_plan_version: null,
      changed: [],
      removed: [],
      added: [],
      spec_changed: [],
    };
    if (!first || first.source?.kind !== 'plan') return empty;
    const planId = first.source.plan_id;
    const now = await this.planNow(tx, planId);
    if (!now) return { ...empty, reason: 'plan_unavailable', plan_id: planId };
    return estimateStaleness(lines, { plan_id: planId, ...now });
  }

  /** `GET /projects/{id}/estimates/{v}/staleness`: both seats read it (W3.07). */
  async staleness(actor: UserActor, id: string, version: number): Promise<EstimateStaleness> {
    await this.assertOn();
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id);
      const e = await loadEstimate(tx, row.id, version);
      if (!e) throw new ApiError('NOT_FOUND');
      return this.stalenessOf(tx, await loadLines(tx, row.id, version));
    });
  }

  /**
   * `POST /projects/{id}/estimates/draft/recalculate-from-plan` (W3.07): the draft (made from the
   * newest sent version when there is none) gets the plan's current quantities, units and items on
   * every plan line, its rate kept and its source moved to the current version; a line whose BOQ
   * line is gone is dropped (it is in the report); manual lines are unchanged. Only the job's
   * professional; a closed or cancelled job is PROJECT_STATE; a gone plan is NOT_FOUND
   * `plan_unavailable`. A `project_updated` history row records the old and new plan versions.
   */
  async recalculateFromPlan(actor: UserActor, id: string): Promise<Estimate> {
    await this.assertOn();
    const flag = await this.settings.get(
      SETTING.estimateFillFromPlanFeatures.key,
      SETTING.estimateFillFromPlanFeatures.schema,
    );
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.project(tx, actor, id, { lock: true });
      if (side !== 'professional') throw new ApiError('FORBIDDEN');
      this.assertWritable(row);
      const version = await this.ensureDraft(tx, row.id);
      const current = await this.estimateOut(tx, row.id, version);
      const first = current.lines.find((l) => l.source?.kind === 'plan');
      if (!first || first.source?.kind !== 'plan')
        throw new ApiError('NOT_FOUND', { reason: 'no_plan_lines' });
      const planId = first.source.plan_id;
      const now = await this.planNow(tx, planId);
      if (!now) throw new ApiError('NOT_FOUND', { reason: 'plan_unavailable' });
      const byId = new Map<string, BoqLine>();
      for (const r of now.boq.rooms) for (const l of r.lines) byId.set(l.id, l);
      for (const l of now.boq.home_lines) byId.set(l.id, l);
      const fromVersions = new Set<number>();
      const lines: LineIn[] = [];
      for (const l of this.asInputs(current.lines)) {
        const src = l.source;
        if (src?.kind !== 'plan' || src.plan_id !== planId) {
          lines.push(l);
          continue;
        }
        fromVersions.add(src.plan_version);
        const b = byId.get(src.boq_line_id);
        if (!b || !(b.quantity > 0) || !QuotationUnit.safeParse(b.unit).success) continue;
        const code = now.specOf(b);
        lines.push({
          ...l,
          label: b.item.trim().slice(0, 120) || l.label,
          quantity: Math.min(1_000_000, Math.round(b.quantity * 100) / 100),
          unit: b.unit,
          spec:
            code || l.spec
              ? { ...(l.spec ?? {}), ...(code ? { finish: code } : { finish: null }) }
              : null,
          source: { ...src, plan_version: now.version, caution: b.caution },
        });
      }
      await this.writeLines(tx, row.id, version, lines, {
        payment_terms: current.payment_terms,
        gst_mode: current.gst_mode,
        gst_rate_percent: current.gst_rate_percent,
      });
      await this.history(tx, row.id, 'project_updated', actor.userId, {
        change: 'estimate_recalculated_from_plan',
        plan_id: planId,
        from_plan_versions: [...fromVersions].sort((x, y) => x - y),
        to_plan_version: now.version,
      });
      return this.estimateOut(tx, row.id, version);
    });
  }

  /**
   * Fill from quotation (D-PR1-10): a `quotation` document this professional sent in this conversation.
   * Its lines are appended (a line marked to be confirmed arrives at rate 0 with the note "To be
   * confirmed"); its terms and GST fill the draft's only when the draft has none. The AI mark is never
   * copied: the estimate is the professional's. Never synced afterwards (D-PR1-06).
   */
  async fillFromQuotation(actor: UserActor, id: string, documentId: string): Promise<Estimate> {
    await this.assertOn();
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      const [doc] = (await tx.execute(sql`
        SELECT body FROM pro_documents
         WHERE id = ${documentId} AND tool = 'quotation' AND conversation_id = ${row.conversation_id}
           AND author_user_id = ${actor.userId} AND sent_at IS NOT NULL AND deleted_at IS NULL`)) as unknown as {
        body: unknown;
      }[];
      if (!doc) throw new ApiError('NOT_FOUND');
      const parsed = QuotationBody.safeParse(doc.body);
      if (!parsed.success) throw new ApiError('NOT_FOUND');
      const q = parsed.data;
      const added: LineIn[] = q.groups.flatMap((g) =>
        g.lines.map((l) => {
          const tbc = l.to_be_confirmed || l.rate_paise === null;
          return {
            line_key: randomUUID(),
            room: g.name.trim().slice(0, 60) || null,
            kind: 'item' as const,
            label: l.description.trim().slice(0, 120),
            quantity: l.qty !== null && l.qty > 0 ? l.qty : 1,
            unit: l.unit,
            rate_paise: tbc ? 0 : l.rate_paise!,
            spec: tbc ? { note: 'To be confirmed' } : null,
            source: { kind: 'quotation' as const, document_id: documentId },
          };
        }),
      );
      for (const l of added) screenLine(l);
      const version = await this.ensureDraft(tx, row.id);
      const current = await this.estimateOut(tx, row.id, version);
      const takeGst = current.gst_mode === null && q.gst_mode !== null;
      const terms = current.payment_terms.trim() ? current.payment_terms : q.terms.slice(0, 2_000);
      screen(terms);
      await this.writeLines(tx, row.id, version, [...this.asInputs(current.lines), ...added], {
        payment_terms: terms,
        gst_mode: takeGst ? q.gst_mode : current.gst_mode,
        gst_rate_percent: takeGst
          ? q.gst_rate_percent === null
            ? null
            : Math.round(q.gst_rate_percent * 100) / 100
          : current.gst_rate_percent,
      });
      return this.estimateOut(tx, row.id, version);
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /projects/{id}/estimates/draft/send

  async send(actor: UserActor, id: string, body: SendEstimateBody): Promise<Estimate> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      const draft = await this.draftOf(tx, row.id);
      if (!draft) throw state('no_draft');
      if (row.accepted_estimate_version === null)
        await assertProfessionalVerified(tx, row.professional_id);
      const lines = await loadLines(tx, row.id, draft.version);
      if (lines.length === 0) throw new ApiError('ESTIMATE_INCOMPLETE', { reason: 'empty' });
      const unpriced = lines.filter((l) => l.rate_paise === 0).map((l) => l.line_no);
      if (unpriced.length > 0) {
        throw new ApiError('ESTIMATE_INCOMPLETE', { reason: 'unpriced', line_nos: unpriced });
      }
      const reason = draft.version >= 2 ? (body.change_reason?.trim() ?? '') : '';
      if (draft.version >= 2 && !reason) {
        throw new ApiError('ESTIMATE_INCOMPLETE', { reason: 'change_reason' });
      }
      screen(reason);
      // W4.04: the milestones keep their rules against the final total and the send date.
      await assertSendable(tx, row.id, draft.version, Number(draft.total_paise));
      const limit = await this.limit('estimate_send_per_hour');
      const [sent] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw('to_char(min(sent_at) AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\')')} AS oldest
          FROM project_estimates WHERE project_id = ${row.id} AND sent_at > now() - interval '1 hour'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(sent?.n ?? 0) >= limit) throw this.rateLimited(sent?.oldest ?? null, HOUR_S);

      // An older version still waiting on the homeowner is withdrawn: only the newest can be answered.
      await tx.execute(sql`
        UPDATE project_estimates SET status = 'withdrawn'
         WHERE project_id = ${row.id} AND status = 'sent'`);
      await tx.execute(sql`
        UPDATE project_estimates SET status = 'sent', sent_at = now(), change_reason = ${reason || null}
         WHERE project_id = ${row.id} AND version = ${draft.version} AND status = 'draft'`);
      if (!row.professional_name) {
        await tx.execute(sql`
          UPDATE projects SET professional_name = ${proSnapshotName(row)} WHERE id = ${row.id}`);
      }
      await this.touch(tx, row.id);
      const fresh = (await loadProject(tx, row.id, me))!;
      const agreed = fresh.accepted_estimate_version !== null;
      const kind: ProjectEventKind =
        draft.version === 1 ? 'project_proposed' : agreed ? 'change_sent' : 'estimate_sent';
      const total = Number(draft.total_paise);
      const eventId = await this.card(
        tx,
        fresh,
        'professional',
        me,
        kind,
        { version: draft.version, total_paise: total, ...(reason ? { reason } : {}) },
        { version: draft.version },
      );
      const proName = proNameOf(fresh);
      await this.notify(
        tx,
        fresh,
        'homeowner',
        me,
        draft.version === 1
          ? NTF.projectProposed(proName, fresh.title, fresh.id)
          : NTF.estimateToReview(proName, fresh.title, fresh.id, agreed),
        `ntf${draft.version === 1 ? 71 : 72}:${eventId}`,
      );
      const role = { userId: me, role: 'professional' as const };
      await this.events.write(tx, role, 'estimate_sent', {
        project_id: row.id,
        version: draft.version,
        line_count: lines.length,
      });
      if (draft.version >= 2) {
        const baseVersion =
          fresh.accepted_estimate_version ??
          (
            (await tx.execute(sql`
              SELECT max(version) AS v FROM project_estimates
               WHERE project_id = ${row.id} AND version < ${draft.version} AND status <> 'draft'`)) as unknown as {
              v: number | null;
            }[]
          )[0]?.v ??
          null;
        const base = baseVersion === null ? [] : await loadLines(tx, row.id, Number(baseVersion));
        const d = diffEstimates(
          { version: Number(baseVersion ?? 1), total_paise: 0, lines: base },
          { version: draft.version, total_paise: total, lines },
        );
        await this.events.write(tx, role, 'estimate_change_sent', {
          project_id: row.id,
          version: draft.version,
          lines_added: d.added.length,
          lines_removed: d.removed.length,
          lines_changed: d.changed.length,
        });
      }
      return this.estimateOut(tx, row.id, draft.version);
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /projects/{id}/estimates/{v}/accept and /decline

  /** The version must be the newest sent one, with the total the homeowner saw (D-PR1-12). */
  private async answerable(
    tx: Tx,
    actor: UserActor,
    id: string,
    version: number,
    body: { version: number; total_paise: number },
    checkPlan = false,
  ) {
    const { row } = await this.project(tx, actor, id, { seat: 'homeowner', lock: true });
    this.assertWritable(row);
    const e = await loadEstimate(tx, row.id, version);
    if (!e || e.status === 'draft') throw new ApiError('NOT_FOUND');
    const [newest] = (await tx.execute(sql`
      SELECT max(version) AS v FROM project_estimates
       WHERE project_id = ${row.id} AND status <> 'draft'`)) as unknown as { v: number | null }[];
    // W3.07: a newer sent version says so (the phone shows "A newer estimate arrived").
    if (Number(newest?.v) > version)
      throw new ApiError('ESTIMATE_STALE', { reason: 'newer_version' });
    if (
      body.version !== version ||
      e.status !== 'sent' ||
      Number(newest?.v) !== version ||
      Number(e.total_paise) !== body.total_paise
    ) {
      throw new ApiError('ESTIMATE_STALE');
    }
    // W3.07: a sent estimate filled from a plan that has changed since cannot be accepted.
    if (checkPlan) {
      const st = await this.stalenessOf(tx, await loadLines(tx, row.id, version));
      if (st.stale) throw new ApiError('ESTIMATE_STALE', { reason: 'plan_changed' });
    }
    return { row, e };
  }

  async accept(
    actor: UserActor,
    id: string,
    version: number,
    body: { version: number; total_paise: number },
  ): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, e } = await this.answerable(tx, actor, id, version, body, true);
      const change = row.accepted_estimate_version !== null;
      if (!change) await assertProfessionalVerified(tx, row.professional_id);
      await tx.execute(sql`
        UPDATE project_estimates SET status = 'superseded'
         WHERE project_id = ${row.id} AND status = 'accepted'`);
      await tx.execute(sql`
        UPDATE project_estimates SET status = 'accepted', decided_at = now(), decided_by_user_id = ${me}
         WHERE project_id = ${row.id} AND version = ${version}`);
      await tx.execute(sql`
        UPDATE projects SET status = 'active', accepted_estimate_version = ${version}, accepted_at = now()
         WHERE id = ${row.id}`);
      await this.recordEstimate(tx, row, me, version, Number(e.total_paise), 'approved');
      // W4.04: the accepted version's milestones become the agreed timeline, in this transaction.
      await applyAcceptedMilestones(
        tx,
        row.id,
        version,
        me,
        e.change_reason,
        row.accepted_estimate_version === null ? null : Number(row.accepted_estimate_version),
      );
      const eventId = await this.card(
        tx,
        row,
        'homeowner',
        me,
        change ? 'change_accepted' : 'estimate_accepted',
        { version, total_paise: Number(e.total_paise) },
        { version },
      );
      await this.notify(
        tx,
        row,
        'professional',
        me,
        NTF.estimateAccepted(homeownerNameOf(row).name, row.title, row.id, change),
        `ntf73:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'homeowner' }, 'estimate_accepted', {
        project_id: row.id,
        version,
      });
      return this.view(tx, row, me);
    });
  }

  async decline(
    actor: UserActor,
    id: string,
    version: number,
    body: { version: number; total_paise: number },
  ): Promise<Project> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, e } = await this.answerable(tx, actor, id, version, body);
      await tx.execute(sql`
        UPDATE project_estimates SET status = 'declined', decided_at = now(), decided_by_user_id = ${me}
         WHERE project_id = ${row.id} AND version = ${version}`);
      await this.recordEstimate(tx, row, me, version, Number(e.total_paise), 'rejected');
      await this.touch(tx, row.id);
      const eventId = await this.card(
        tx,
        row,
        'homeowner',
        me,
        'estimate_declined',
        { version },
        { version },
      );
      await this.notify(
        tx,
        row,
        'professional',
        me,
        NTF.estimateDeclined(homeownerNameOf(row).name, row.title, row.id),
        `ntf74:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'homeowner' }, 'estimate_declined', {
        project_id: row.id,
        version,
      });
      return this.view(tx, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /projects/{id}/nudge

  /** A reminder to the homeowner of a version waiting for them: a notice, no card (D-PR1-34). */
  async nudge(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    const me = actor.userId;
    await this.db.db.transaction(async (tx) => {
      const { row } = await this.project(tx, actor, id, { seat: 'professional', lock: true });
      this.assertWritable(row);
      const [waiting] = (await tx.execute(sql`
        SELECT 1 FROM project_estimates WHERE project_id = ${row.id} AND status = 'sent'`)) as unknown as unknown[];
      if (!waiting) throw state('nothing_waiting');
      const limit = await this.limit('project_nudge_per_day');
      const [done] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw('to_char(min(created_at) AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\')')} AS oldest
          FROM notifications
         WHERE event_code = 'NTF-76' AND entity_type = 'project' AND entity_id = ${row.id}
           AND created_at > now() - interval '1 day'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(done?.n ?? 0) >= limit) throw this.rateLimited(done?.oldest ?? null, DAY_S);
      await this.notify(
        tx,
        row,
        'homeowner',
        me,
        NTF.projectNudge(proNameOf(row), row.title, row.id),
        `ntf76:${row.id}:${randomUUID()}`,
      );
    });
  }
}
