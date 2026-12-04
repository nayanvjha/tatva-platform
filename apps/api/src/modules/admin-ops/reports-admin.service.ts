import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminModerationQueueItem,
  AdminReportCase,
  AdminReportDecision,
  AdminReportDecisionResult,
  AdminReportList,
  AdminReportPatch,
  AdminReportsQuery,
  AdminReportSummary,
  AdminReportTarget,
  ReportsFilter,
} from '@tatva/contracts';
import {
  allowedDecisions,
  compareQueueItems,
  decidedStatus,
  decisionRefusal,
  isPastSla,
  wholeHours,
  type ReportTargetType,
} from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AccountActionsService } from './account-actions.service';
import { ModerationService, type TargetChange } from './moderation.service';

const PAGE = 20;
const EXCERPT_EACH_SIDE = 5;
const OPEN = ['open', 'in_review'] as const;
type Severity = 'high' | 'normal' | 'low';

interface ReportRow {
  id: string;
  reporter_user_id: string;
  reporter_role: 'homeowner' | 'professional' | null;
  subject_user_id: string | null;
  target_type: ReportTargetType;
  target_id: string;
  reason: AdminReportCase['report']['reason'];
  severity: Severity;
  status: AdminReportCase['report']['status'];
  note: string | null;
  created_at: Date;
  auto_hidden_at: Date | null;
  assigned_staff_id: string | null;
  assigned_name: string | null;
  decided_at: Date | null;
  decided_by_staff_id: string | null;
  decided_name: string | null;
  subject_status: string | null;
}

const iso = (d: Date | string) => new Date(d).toISOString();
const isoOrNull = (d: Date | string | null) => (d ? iso(d) : null);
const ref = (id: string | null, name: string | null) => (id ? { id, name: name ?? '' } : null);

const one = async <T>(tx: Pick<Tx, 'execute'>, query: ReturnType<typeof sql>) =>
  ((await tx.execute(query)) as unknown as T[])[0];
const all = async <T>(tx: Pick<Tx, 'execute'>, query: ReturnType<typeof sql>) =>
  (await tx.execute(query)) as unknown as T[];

const textList = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/**
 * ADM-21 Reports queue and ADM-26 Report case (08 §4.6.1 to §4.6.4; ADMIN-013, SAFETY-006 to
 * SAFETY-011). One decision closes every open report on the same target (D-P14-16) and tells each
 * reporter once (NTF-32), the subject as `decisionNotices` says. The reporter's note and message
 * text appear only in the case response: never in audit metadata, events, notices or logs.
 */
@Injectable()
export class ReportsAdminService {
  private readonly cursorKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly notifications: NotificationService,
    private readonly settings: SettingsService,
    private readonly actions: AccountActionsService,
    private readonly moderation: ModerationService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  private slaHours() {
    return this.settings.get(SETTING.moderationSlaHours.key, SETTING.moderationSlaHours.schema);
  }

  // -------------------------------------------------------------------------------------------
  // GET /admin/reports

  /**
   * The queue: one row per target (the oldest report stands for its siblings), plus images an
   * automated check flagged that no open report already covers, ordered severity then age
   * (D-P14-06). Pilot volume keeps the whole queue in one read; the cursor is a signed keyset over
   * the merged order (as D-MB6-06).
   */
  async list(
    staff: StaffActor,
    query: AdminReportsQuery,
    now = new Date(),
  ): Promise<AdminReportList> {
    const filter: ReportsFilter = query.filter ?? 'all';
    const limit = query.limit ?? PAGE;
    const sla = await this.slaHours();
    const statuses = query.status ? [query.status] : [...OPEN];
    const items = await this.queueItems(staff, statuses, query, sla, now);
    const held =
      query.status || query.target_type || query.reason || query.assigned
        ? []
        : await this.heldItems(now);

    const pick = (f: ReportsFilter): AdminModerationQueueItem[] => {
      switch (f) {
        case 'reports':
          return items;
        case 'auto_hidden':
          return items.filter((i) => i.kind === 'report' && i.auto_hidden_at !== null);
        case 'held_images':
          return held;
        case 'high_severity':
          return items.filter((i) => i.severity === 'high');
        case 'past_sla':
          return items.filter((i) => i.kind === 'report' && i.past_sla);
        default:
          return [...items, ...held];
      }
    };
    const key = (i: AdminModerationQueueItem) => ({
      severity: i.severity,
      createdAt: new Date(i.kind === 'report' ? i.created_at : i.held_at),
      id: i.kind === 'report' ? i.id : i.file_id,
    });
    const sorted = pick(filter).sort((a, b) => compareQueueItems(key(a), key(b)));

    const hash = inputHash({ route: 'admin.reports', ...query, cursor: undefined, limit });
    let start = 0;
    if (query.cursor) {
      const after = decodeCursor(this.cursorKey, query.cursor, hash);
      const pos = {
        severity: after.k[0] as Severity,
        createdAt: new Date(String(after.k[1])),
        id: after.id,
      };
      start = sorted.findIndex((i) => compareQueueItems(key(i), pos) > 0);
      if (start < 0) start = sorted.length;
    }
    const page = sorted.slice(start, start + limit);
    const last = page[page.length - 1];
    const counts = Object.fromEntries(
      (['all', 'reports', 'auto_hidden', 'held_images', 'high_severity', 'past_sla'] as const).map(
        (f) => [f, pick(f).length],
      ),
    ) as AdminReportList['counts'];
    return {
      data: page,
      next_cursor:
        last && start + limit < sorted.length
          ? encodeCursor(
              this.cursorKey,
              { k: [key(last).severity, key(last).createdAt.toISOString()], id: key(last).id },
              hash,
            )
          : null,
      counts,
    };
  }

  private async queueItems(
    staff: StaffActor,
    statuses: readonly string[],
    query: AdminReportsQuery,
    sla: number,
    now: Date,
  ): Promise<AdminModerationQueueItem[]> {
    const rows = await all<{
      id: string;
      target_type: ReportTargetType;
      target_id: string;
      reason: AdminReportCase['report']['reason'];
      severity: Severity;
      status: AdminReportCase['report']['status'];
      created_at: Date;
      auto_hidden_at: Date | null;
      assigned_staff_id: string | null;
      assigned_name: string | null;
      subject_user_id: string | null;
      subject_role: 'homeowner' | 'professional' | null;
      reporters: number;
    }>(
      this.db.db,
      sql`
        WITH f AS (
          SELECT r.* FROM reports r
           WHERE r.status::text IN (${textList(statuses)})
             ${query.target_type ? sql`AND r.target_type = ${query.target_type}::report_target` : sql``}
             ${query.reason ? sql`AND r.reason = ${query.reason}::report_reason` : sql``}
             ${query.assigned === 'me' ? sql`AND r.assigned_staff_id = ${staff.staffId}` : sql``}
             ${query.assigned === 'unassigned' ? sql`AND r.assigned_staff_id IS NULL` : sql``}
        ), g AS (
          SELECT target_type, target_id, count(DISTINCT reporter_user_id)::int AS reporters,
                 min(CASE severity WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END) AS rank,
                 max(auto_hidden_at) AS auto_hidden_at
            FROM f GROUP BY target_type, target_id
        )
        SELECT DISTINCT ON (f.target_type, f.target_id)
               f.id, f.target_type::text AS target_type, f.target_id, f.reason::text AS reason,
               (CASE g.rank WHEN 0 THEN 'high' WHEN 1 THEN 'normal' ELSE 'low' END) AS severity,
               f.status::text AS status, f.created_at, g.auto_hidden_at,
               f.assigned_staff_id, s.name AS assigned_name,
               f.subject_user_id, su.active_role::text AS subject_role, g.reporters
          FROM f
          JOIN g ON g.target_type = f.target_type AND g.target_id = f.target_id
          LEFT JOIN staff s ON s.id = f.assigned_staff_id
          LEFT JOIN users su ON su.id = f.subject_user_id
         ORDER BY f.target_type, f.target_id, f.created_at, f.id`,
    );
    return rows.map((r) => {
      const created = new Date(r.created_at);
      return {
        kind: 'report' as const,
        id: r.id,
        target_type: r.target_type,
        target_id: r.target_id,
        reason: r.reason,
        severity: r.severity,
        status: r.status,
        created_at: created.toISOString(),
        age_s: Math.max(0, Math.floor((now.getTime() - created.getTime()) / 1000)),
        auto_hidden_at: isoOrNull(r.auto_hidden_at),
        open_reports_on_target: Math.max(1, r.reporters),
        assigned_staff: ref(r.assigned_staff_id, r.assigned_name),
        subject: { user_id: r.subject_user_id, role: r.subject_role },
        past_sla: isPastSla(created, now, sla),
      };
    });
  }

  /**
   * Images an automated check flagged (08 §4.6.1 `held_image`), the same rows Image review lists
   * as `flagged` (D-P14-24). An image held because of reports already has a report row, so it is
   * left out here and never listed twice.
   */
  private async heldItems(now: Date): Promise<AdminModerationQueueItem[]> {
    const rows = await all<{
      file_id: string;
      purpose: 'cover' | 'portfolio';
      image_id: string | null;
      project_id: string | null;
      professional_id: string | null;
      held_at: Date;
    }>(
      this.db.db,
      sql`
        SELECT f.id AS file_id, f.purpose::text AS purpose, pi.id AS image_id, pp.id AS project_id,
               coalesce(pp.professional_id, cp.id) AS professional_id, f.updated_at AS held_at
          FROM files f
          LEFT JOIN portfolio_images pi ON pi.file_id = f.id
          LEFT JOIN portfolio_projects pp ON pp.id = pi.project_id AND pp.deleted_at IS NULL
          LEFT JOIN professionals cp ON f.purpose = 'cover' AND cp.user_id = f.owner_user_id
         WHERE f.moderation_status = 'flagged' AND f.scan_status = 'clean' AND f.deleted_at IS NULL
           AND f.purpose IN ('cover', 'portfolio')
           AND (f.purpose = 'cover' OR pp.id IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM reports r
                            WHERE r.target_type = 'portfolio_image' AND r.target_id = pi.id
                              AND r.status IN ('open', 'in_review'))`,
    );
    return rows.map((r) => {
      const at = new Date(r.held_at);
      return {
        kind: 'held_image' as const,
        file_id: r.file_id,
        context: r.purpose === 'cover' ? ('cover' as const) : ('portfolio_image' as const),
        portfolio_image_id: r.image_id,
        project_id: r.project_id,
        professional_id: r.professional_id,
        held_at: at.toISOString(),
        age_s: Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000)),
        severity: 'normal' as const,
      };
    });
  }

  // -------------------------------------------------------------------------------------------
  // GET /admin/reports/{id}

  private async report(runner: Pick<Tx, 'execute'>, id: string, lock = false): Promise<ReportRow> {
    const row = await one<ReportRow>(
      runner,
      sql`
        SELECT r.id, r.reporter_user_id, ru.active_role::text AS reporter_role, r.subject_user_id,
               r.target_type::text AS target_type, r.target_id, r.reason::text AS reason,
               r.severity::text AS severity, r.status::text AS status, r.note, r.created_at,
               r.auto_hidden_at, r.assigned_staff_id, sa.name AS assigned_name, r.decided_at,
               r.decided_by_staff_id, sd.name AS decided_name, su.status::text AS subject_status
          FROM reports r
          JOIN users ru ON ru.id = r.reporter_user_id
          LEFT JOIN users su ON su.id = r.subject_user_id
          LEFT JOIN staff sa ON sa.id = r.assigned_staff_id
          LEFT JOIN staff sd ON sd.id = r.decided_by_staff_id
         WHERE r.id = ${id}
         ${lock ? sql`FOR UPDATE OF r` : sql``}`,
    );
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private state(r: ReportRow) {
    return {
      autoHidden: r.auto_hidden_at !== null,
      hasSubject: r.subject_user_id !== null,
      subjectSuspended: r.subject_status === 'suspended',
    };
  }

  /** The decision standing on a decided report (the 409 frame and the case's `decision`). */
  private async standing(runner: Pick<Tx, 'execute'>, r: ReportRow) {
    const action = await one<{
      action: string;
      reason_code: string;
      staff_id: string | null;
      name: string | null;
      created_at: Date;
    }>(
      runner,
      sql`
        SELECT m.action::text AS action, m.reason_code::text AS reason_code, m.staff_id,
               s.name, m.created_at
          FROM moderation_actions m LEFT JOIN staff s ON s.id = m.staff_id
         WHERE m.source = 'staff'
           AND m.action IN ('dismiss', 'hide', 'warn', 'suspend')
           AND m.report_id IN (SELECT id FROM reports
                                WHERE target_type = ${r.target_type}::report_target
                                  AND target_id = ${r.target_id})
         ORDER BY m.created_at DESC LIMIT 1`,
    );
    return {
      action: action?.action ?? (r.status === 'dismissed' ? 'dismiss' : 'hide'),
      reason_code: (action?.reason_code ??
        'other') as AdminReportCase['subject_history']['prior_actions'][number]['reason_code'],
      decided_at: iso(r.decided_at ?? action?.created_at ?? new Date()),
      decided_by: ref(r.decided_by_staff_id, r.decided_name),
    };
  }

  async case(staff: StaffActor, id: string, reason: string): Promise<AdminReportCase> {
    return this.db.db.transaction(async (tx) => {
      const r = await this.report(tx, id);
      const { target, excerptIds } = await this.target(tx, r);
      // Audited inside the transaction, before anything is returned (12 §3.4); ids only.
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'report.read_private',
        entityType: 'report',
        entityId: r.id,
        after: {
          target_type: r.target_type,
          target_id: r.target_id,
          ...(excerptIds ? { excerpt_message_ids: excerptIds } : {}),
        },
      });
      const others = await all<{
        id: string;
        reason: AdminReportCase['report']['reason'];
        created_at: Date;
      }>(
        tx,
        sql`SELECT id, reason::text AS reason, created_at FROM reports
             WHERE target_type = ${r.target_type}::report_target AND target_id = ${r.target_id}
               AND id <> ${r.id}
             ORDER BY created_at`,
      );
      const prior = r.subject_user_id
        ? await all<{ action: string; reason_code: string; created_at: Date }>(
            tx,
            sql`SELECT action::text AS action, reason_code::text AS reason_code, created_at
                  FROM moderation_actions WHERE subject_user_id = ${r.subject_user_id}
                 ORDER BY created_at DESC LIMIT 20`,
          )
        : [];
      const strikes = r.subject_user_id ? await this.actionsStrikes(tx, r.subject_user_id) : 0;
      const subject = r.subject_user_id
        ? await one<{ name: string | null; role: string | null; status: string }>(
            tx,
            sql`SELECT name, active_role::text AS role, status::text AS status
                  FROM users WHERE id = ${r.subject_user_id}`,
          )
        : null;
      const decided = !OPEN.includes(r.status as (typeof OPEN)[number]);
      return {
        report: {
          id: r.id,
          reason: r.reason,
          severity: r.severity,
          status: r.status,
          note: r.note,
          created_at: iso(r.created_at),
          auto_hidden_at: isoOrNull(r.auto_hidden_at),
          assigned_staff: ref(r.assigned_staff_id, r.assigned_name),
          decided_at: isoOrNull(r.decided_at),
          decided_by: ref(r.decided_by_staff_id, r.decided_name),
        },
        // The reporter is not the subject of the case: id and role only (08 §4.6.2).
        reporter: { user_id: r.reporter_user_id, role: r.reporter_role },
        subject:
          subject && r.subject_user_id
            ? {
                user_id: r.subject_user_id,
                name: subject.name,
                role: subject.role as NonNullable<AdminReportCase['subject']>['role'],
                status: subject.status as NonNullable<AdminReportCase['subject']>['status'],
              }
            : null,
        target,
        other_reports_on_target: others.map((o) => ({
          id: o.id,
          reason: o.reason,
          created_at: iso(o.created_at),
        })),
        subject_history: {
          prior_actions: prior.map((p) => ({
            action: p.action,
            reason_code:
              p.reason_code as AdminReportCase['subject_history']['prior_actions'][number]['reason_code'],
            created_at: iso(p.created_at),
          })),
          copyright_strikes: strikes,
          account_status: (r.subject_status ??
            null) as AdminReportCase['subject_history']['account_status'],
        },
        allowed_actions: decided ? [] : allowedDecisions(staff.role, r.target_type, this.state(r)),
        decision: decided ? await this.standing(tx, r) : null,
      };
    });
  }

  private async actionsStrikes(tx: Tx, userId: string): Promise<number> {
    const row = await one<{ n: number }>(
      tx,
      sql`SELECT count(*)::int AS n FROM moderation_actions h
           WHERE h.subject_user_id = ${userId} AND h.source = 'staff' AND h.action = 'hide'
             AND h.reason_code = 'copyright'
             AND NOT EXISTS (SELECT 1 FROM moderation_actions x
                              WHERE x.target_type = h.target_type AND x.target_id = h.target_id
                                AND x.action = 'restore' AND x.created_at > h.created_at)`,
    );
    return row?.n ?? 0;
  }

  /** The reported item in context (08 §4.6.2, C-10). A message shows at most 5 either side. */
  private async target(
    tx: Tx,
    r: ReportRow,
  ): Promise<{ target: AdminReportTarget; excerptIds?: string[] }> {
    switch (r.target_type) {
      case 'user': {
        const u = await one<{ name: string | null; roles: string[] | null; status: string }>(
          tx,
          sql`SELECT u.name, array_remove(array_agg(ur.role::text), NULL) AS roles, u.status::text AS status
                FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
               WHERE u.id = ${r.target_id} GROUP BY u.id`,
        );
        if (!u) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'user',
            user_id: r.target_id,
            name: u.name,
            roles: (u.roles ?? []) as ('homeowner' | 'professional')[],
            status: u.status as Extract<AdminReportTarget, { type: 'user' }>['status'],
          },
        };
      }
      case 'message': {
        const m = await one<{ conversation_id: string; created_at: Date }>(
          tx,
          sql`SELECT conversation_id, created_at FROM messages WHERE id = ${r.target_id}`,
        );
        if (!m) throw new ApiError('NOT_FOUND');
        // The row's own timestamp: a JavaScript Date drops the microseconds PostgreSQL keeps.
        const pivot = sql`(SELECT created_at FROM messages WHERE id = ${r.target_id})`;
        const cols = sql`m.id, m.kind::text AS kind, m.body, m.created_at,
                         m.moderation_hidden_at IS NOT NULL AS hidden,
                         (CASE WHEN m.sender_user_id = c.homeowner_user_id THEN 'homeowner'
                               ELSE 'professional' END) AS sender_role`;
        const from = sql`FROM messages m JOIN conversations c ON c.id = m.conversation_id
                         WHERE m.conversation_id = ${m.conversation_id} AND m.sender_user_id IS NOT NULL`;
        const rows = await all<{
          id: string;
          kind: string;
          body: string | null;
          created_at: Date;
          hidden: boolean;
          sender_role: 'homeowner' | 'professional';
        }>(
          tx,
          sql`
            (SELECT ${cols} ${from}
               AND (m.created_at, m.id) < (${pivot}, ${r.target_id}::uuid)
             ORDER BY m.created_at DESC, m.id DESC LIMIT ${EXCERPT_EACH_SIDE})
            UNION ALL
            (SELECT ${cols} ${from} AND m.id = ${r.target_id})
            UNION ALL
            (SELECT ${cols} ${from}
               AND (m.created_at, m.id) > (${pivot}, ${r.target_id}::uuid)
             ORDER BY m.created_at, m.id LIMIT ${EXCERPT_EACH_SIDE})`,
        );
        const excerpt = rows
          .map((x) => ({
            id: x.id,
            sender_role: x.sender_role,
            body: x.body,
            kind: x.kind,
            sent_at: iso(x.created_at),
            is_reported: x.id === r.target_id,
            hidden: x.hidden,
          }))
          .sort((a, b) => a.sent_at.localeCompare(b.sent_at) || a.id.localeCompare(b.id));
        return {
          target: {
            type: 'message',
            conversation_id: m.conversation_id,
            message_id: r.target_id,
            excerpt,
          },
          excerptIds: excerpt.map((e) => e.id),
        };
      }
      case 'portfolio_project': {
        const p = await one<{ title: string | null; status: string; files: string[] | null }>(
          tx,
          sql`SELECT pp.title, pp.status::text AS status,
                     array_remove(array_agg(pi.file_id ORDER BY pi.sort_order, pi.id), NULL) AS files
                FROM portfolio_projects pp LEFT JOIN portfolio_images pi ON pi.project_id = pp.id
               WHERE pp.id = ${r.target_id} GROUP BY pp.id`,
        );
        if (!p) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'portfolio_project',
            project_id: r.target_id,
            title: p.title,
            status: p.status,
            image_file_ids: p.files ?? [],
          },
        };
      }
      case 'portfolio_image': {
        const i = await one<{ file_id: string; project_id: string; status: string }>(
          tx,
          sql`SELECT pi.file_id, pi.project_id,
                     (CASE WHEN pi.moderation_hidden_at IS NOT NULL THEN 'hidden'
                           ELSE f.moderation_status::text END) AS status
                FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
               WHERE pi.id = ${r.target_id}`,
        );
        if (!i) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'portfolio_image',
            image_id: r.target_id,
            file_id: i.file_id,
            project_id: i.project_id,
            status: i.status,
          },
        };
      }
      case 'board': {
        const b = await one<{ title: string | null; items: number; files: string[] | null }>(
          tx,
          sql`SELECT bd.title,
                     (SELECT count(*)::int FROM board_items bi WHERE bi.board_id = bd.id) AS items,
                     (SELECT array_agg(x.file_id) FROM (
                        SELECT bi.file_id FROM board_items bi
                         WHERE bi.board_id = bd.id AND bi.file_id IS NOT NULL
                         ORDER BY bi.sort_order, bi.id LIMIT 12) x) AS files
                FROM boards bd WHERE bd.id = ${r.target_id}`,
        );
        if (!b) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'board',
            board_id: r.target_id,
            title: b.title,
            item_count: b.items,
            preview_file_ids: b.files ?? [],
          },
        };
      }
      case 'ai_output': {
        const o = await one<{
          run_id: string;
          capability: string;
          provider: string | null;
          model_id: string | null;
          region: string | null;
          prompt_version: string;
          data_left_india: boolean;
        }>(
          tx,
          sql`SELECT r.id AS run_id, r.capability::text AS capability, r.provider, r.model_id,
                     r.region, r.prompt_version, r.data_left_india
                FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
               WHERE o.id = ${r.target_id}`,
        );
        if (!o) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'ai_output',
            run_id: o.run_id,
            output_id: r.target_id,
            capability: o.capability,
            // MB-8 provenance (D-MB8-15): never the prompt text or the output.
            provenance: {
              provider: o.provider,
              model_id: o.model_id,
              region: o.region,
              prompt_version: o.prompt_version,
              data_left_india: o.data_left_india,
            },
          },
        };
      }
      case 'plan_comment': {
        // BF-140 / DS-060: the comment and its state for staff; decisions on it are DS-066.
        const c = await one<{
          plan_id: string;
          body: string | null;
          removed: boolean;
          held: boolean;
        }>(
          tx,
          sql`SELECT t.plan_id, c.body, c.deleted_at IS NOT NULL AS removed, c.hidden_at IS NOT NULL AS held
                FROM plan_comments c JOIN plan_threads t ON t.id = c.thread_id
               WHERE c.id = ${r.target_id}`,
        );
        if (!c) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'plan_comment',
            comment_id: r.target_id,
            plan_id: c.plan_id,
            body: c.body,
            removed: c.removed,
            held: c.held,
          },
        };
      }
      case 'project': {
        // Scenario 2 W4.01: the job's title and status; staff open ADM-PR-01 for the rest.
        const j = await one<{ title: string; status: string }>(
          tx,
          sql`SELECT title, status::text AS status FROM projects WHERE id = ${r.target_id}`,
        );
        if (!j) throw new ApiError('NOT_FOUND');
        return {
          target: { type: 'project', project_id: r.target_id, title: j.title, status: j.status },
        };
      }
      case 'library_design': {
        // TC-15 (D-EV-01): what staff need to follow the takedown path; never the licence terms.
        const d = await one<{
          title: string;
          asset_id: string | null;
          source_name: string | null;
          licence_id: string | null;
          file_id: string | null;
          status: string;
        }>(
          tx,
          sql`SELECT d.title, la.id AS asset_id, cs.name AS source_name, la.licence_id, d.file_id,
                     coalesce(la.status::text, d.status::text) AS status
                FROM studio_designs d
                LEFT JOIN library_assets la ON la.studio_design_id = d.id
                LEFT JOIN content_sources cs ON cs.id = la.source_id
               WHERE d.id = ${r.target_id}`,
        );
        if (!d) throw new ApiError('NOT_FOUND');
        return {
          target: {
            type: 'library_design',
            design_id: r.target_id,
            asset_id: d.asset_id,
            title: d.title,
            source_name: d.source_name,
            licence_id: d.licence_id,
            file_id: d.file_id,
            status: d.status,
          },
        };
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // PATCH /admin/reports/{id}

  async patch(
    staff: StaffActor,
    id: string,
    body: AdminReportPatch,
    reason: string,
  ): Promise<AdminReportSummary> {
    if (body.severity !== undefined && staff.role === 'support') {
      throw new ApiError('STAFF_ROLE_REQUIRED');
    }
    return this.db.db.transaction(async (tx) => {
      const r = await this.report(tx, id, true);
      if (!OPEN.includes(r.status as (typeof OPEN)[number])) {
        throw new ApiError('INVALID_STATE', { status: r.status });
      }
      if (body.assigned_staff_id) {
        const s = await one<{ id: string }>(
          tx,
          sql`SELECT id FROM staff WHERE id = ${body.assigned_staff_id} AND status = 'active'`,
        );
        if (!s) {
          throw new ApiError('VALIDATION_FAILED', {
            field: 'assigned_staff_id',
            fields: [{ path: 'assigned_staff_id', rule: 'active_staff' }],
          });
        }
      }
      const next = {
        assigned_staff_id:
          body.assigned_staff_id !== undefined ? body.assigned_staff_id : r.assigned_staff_id,
        status: body.status ?? r.status,
        severity: body.severity ?? r.severity,
      };
      await tx.execute(sql`
        UPDATE reports SET assigned_staff_id = ${next.assigned_staff_id},
                           status = ${next.status}::report_status,
                           severity = ${next.severity}::report_severity, updated_at = now()
         WHERE id = ${id}`);
      const actor = { actorType: 'staff' as const, actorId: staff.staffId, reason };
      if (body.assigned_staff_id !== undefined || body.status !== undefined) {
        await this.audit.write(tx, {
          actor,
          action: 'report.assign',
          entityType: 'report',
          entityId: id,
          before: { assigned_staff_id: r.assigned_staff_id, status: r.status },
          after: { assigned_staff_id: next.assigned_staff_id, status: next.status },
        });
      }
      if (body.severity !== undefined) {
        // NTF-31 (the high-severity email) is cut with email in the native plan (D-P14-49).
        await this.audit.write(tx, {
          actor,
          action: 'report.severity_change',
          entityType: 'report',
          entityId: id,
          before: { severity: r.severity },
          after: { severity: next.severity },
        });
      }
      const name = next.assigned_staff_id
        ? ((
            await one<{ name: string }>(
              tx,
              sql`SELECT name FROM staff WHERE id = ${next.assigned_staff_id}`,
            )
          )?.name ?? null)
        : null;
      return {
        id,
        status: next.status,
        severity: next.severity,
        assigned_staff: ref(next.assigned_staff_id, name),
      };
    });
  }

  // -------------------------------------------------------------------------------------------
  // POST /admin/reports/{id}/decision

  async decide(
    staff: StaffActor,
    id: string,
    body: AdminReportDecision,
    reason: string,
    now = new Date(),
  ): Promise<AdminReportDecisionResult> {
    return this.db.db.transaction(async (tx) => {
      const r = await this.report(tx, id, true);
      if (!OPEN.includes(r.status as (typeof OPEN)[number])) {
        const decision = await this.standing(tx, r);
        throw new ApiError('INVALID_STATE', {
          decision: {
            action: decision.action,
            decided_at: decision.decided_at,
            decided_by: decision.decided_by,
          },
        });
      }
      const refusal = decisionRefusal(staff.role, r.target_type, body.action, this.state(r));
      if (refusal) throw new ApiError(refusal, { action: body.action });

      // One decision closes the target: every open report on it (D-P14-16, 08 §4.6.4).
      const status = decidedStatus(body.action);
      const closed = await all<{ id: string; reporter_user_id: string }>(
        tx,
        sql`
          UPDATE reports SET status = ${status}::report_status, decided_at = now(),
                             decided_by_staff_id = ${staff.staffId}, reporter_notified_at = now(),
                             updated_at = now()
           WHERE target_type = ${r.target_type}::report_target AND target_id = ${r.target_id}
             AND status IN ('open', 'in_review')
          RETURNING id, reporter_user_id`,
      );

      let actionId: string;
      let change: TargetChange | null = null;
      let publishingSuspended = false;
      let restored: TargetChange | null = null;
      if (body.action === 'suspend') {
        actionId = (
          await this.actions.suspendWithin(
            tx,
            staff,
            r.subject_user_id!,
            { reason_code: body.suspension_reason_code!, note: body.note },
            reason,
            r.id,
          )
        ).actionId;
      } else {
        if (body.action === 'hide') {
          // BF-140: a plan comment is not hideable by staff until DS-066 (`allowedDecisions`).
          if (r.target_type === 'plan_comment' || r.target_type === 'project') {
            throw new ApiError('INVALID_STATE');
          }
          change = await this.moderation.hideTarget(
            tx,
            r.target_type as Exclude<ReportTargetType, 'user' | 'plan_comment' | 'project'>,
            r.target_id,
            body.reason_code,
          );
        }
        actionId = await this.actions.moderationAction(tx, staff, {
          subjectUserId: r.subject_user_id,
          targetType: r.target_type,
          targetId: r.target_id,
          action: body.action,
          reasonCode: body.reason_code,
          note: body.note,
          reportId: r.id,
        });
        if (change) await this.moderation.notify(tx, change, actionId);
        if (body.action === 'warn') {
          await this.notifications.emit(tx, {
            userId: r.subject_user_id!,
            copy: NTF.warning(body.reason_code),
            entity: { type: 'user', id: r.subject_user_id! },
            dedupeKey: `ntf34:${actionId}`,
          });
        }
        // A dismiss of auto-hidden content restores it (12 §3.4) with its own `restore` action.
        if (
          body.action === 'dismiss' &&
          r.auto_hidden_at &&
          ['message', 'portfolio_project', 'portfolio_image'].includes(r.target_type)
        ) {
          restored = await this.moderation.restoreTarget(
            tx,
            r.target_type as 'message' | 'portfolio_project' | 'portfolio_image',
            r.target_id,
          );
          await this.actions.moderationAction(tx, staff, {
            subjectUserId: r.subject_user_id,
            targetType: r.target_type,
            targetId: r.target_id,
            action: 'restore',
            reasonCode: 'no_violation',
            note: body.note,
            reportId: r.id,
          });
        }
        if (body.action === 'hide' && body.reason_code === 'copyright' && r.subject_user_id) {
          publishingSuspended = await this.actions.applyCopyrightRule(
            tx,
            staff.staffId,
            r.subject_user_id,
            reason,
          );
        }
      }

      const closedIds = closed.map((c) => c.id);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'report.decide',
        entityType: 'report',
        entityId: r.id,
        before: { status: r.status, ...(change?.before ?? restored?.before ?? {}) },
        after: {
          status,
          action: body.action,
          reason_code: body.reason_code,
          moderation_action_id: actionId,
          closed_report_ids: closedIds,
          ...(change?.after ?? restored?.after ?? {}),
        },
      });
      // NTF-32 once to each reporter, whatever the number of their reports (D-P14-16).
      for (const reporter of new Set(closed.map((c) => c.reporter_user_id))) {
        await this.notifications.emit(tx, {
          userId: reporter,
          copy: NTF.reportOutcome(body.action),
          entity: { type: 'report', id: r.id },
          dedupeKey: `ntf32:${actionId}:${reporter}`,
        });
      }
      await this.events.write(tx, { staffId: staff.staffId }, 'report_decided', {
        report_id: r.id,
        target_type: r.target_type,
        reason: r.reason,
        action: body.action,
        hours_since_created: wholeHours(new Date(r.created_at), now),
      });
      const next = await one<{ id: string }>(
        tx,
        sql`SELECT id FROM reports WHERE status IN ('open', 'in_review')
             ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
                      created_at, id
             LIMIT 1`,
      );
      return {
        report: {
          id: r.id,
          status,
          severity: r.severity,
          assigned_staff: ref(r.assigned_staff_id, r.assigned_name),
        },
        moderation_action_id: actionId,
        closed_report_ids: closedIds,
        publishing_suspended: publishingSuspended,
        next_report_id: next?.id ?? null,
      };
    });
  }
}
