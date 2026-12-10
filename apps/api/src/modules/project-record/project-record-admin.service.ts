import { Inject, Injectable } from '@nestjs/common';
import {
  ADMIN_PROJECT_BROWSE_MAX,
  ADMIN_PROJECT_EVENTS_MAX,
  type AdminProjectBrowse,
  type AdminProjectBrowseQuery,
  type AdminOverdueIssueList,
  type AdminProjectEvent,
  type AdminProjectList,
  type AdminProjectRecord,
  projectClosureItems,
  type ProjectCancelCode,
  type ProjectEventKind,
} from '@tatva/contracts';
import { loadHandoverRecord, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { runnerOf } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { isoSql } from '../discovery/cards';
import { loadIssuesWithHistory } from './project-issues.service';
import { loadDateChanges, loadMilestones } from './project-milestones.service';
import { DB } from '../../infra/infra.module';
import {
  homeownerNameOf,
  loadEstimates,
  loadEstimateMilestones,
  loadLines,
  PROJECT_COLUMNS,
  PROJECT_JOINS,
  proNameOf,
  type ProjectRow,
  toEstimate,
} from './project-record.views';

interface EventRow {
  id: string;
  kind: ProjectEventKind;
  actor_user_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
}

const FIELDS = new Set(['created', 'title', 'board', 'design']);
const CANCEL_CODES = new Set<string>(['by_homeowner', 'by_professional', 'account_closed']);

/** The safe parts of a history row's payload: a version, the field names, a cancel code. No free text. */
function eventOf(row: EventRow, project: ProjectRow): AdminProjectEvent {
  const p = row.payload ?? {};
  const version = typeof p.version === 'number' && p.version >= 1 ? p.version : null;
  const named = Array.isArray(p.fields) ? p.fields : p.change === 'created' ? ['created'] : [];
  const fields = named
    .filter((f): f is string => typeof f === 'string' && FIELDS.has(f))
    .slice(0, 8);
  const cancel =
    typeof p.cancel_code === 'string' && CANCEL_CODES.has(p.cancel_code)
      ? (p.cancel_code as ProjectCancelCode)
      : null;
  let actor: AdminProjectEvent['actor'] = null;
  if (row.actor_user_id === project.homeowner_user_id) {
    actor = {
      user_id: row.actor_user_id,
      side: 'homeowner',
      display_name: homeownerNameOf(project).name,
    };
  } else if (row.actor_user_id !== null && row.actor_user_id === project.pro_user_id) {
    actor = { user_id: row.actor_user_id, side: 'professional', display_name: proNameOf(project) };
  }
  return {
    id: row.id,
    kind: row.kind,
    actor,
    version,
    fields,
    cancel_code: cancel,
    created_at: row.created_at,
  };
}

/**
 * ADM-PR-01, the staff read-only project view (PR1.4, D-PR1-24, D-PR1-52 to D-PR1-58). Staff read any
 * project whatever `features.project_record` says (a record made while the switch was on stays readable).
 * Every read writes one `audit_log` row with the access reason inside the same transaction, before the data
 * returns, as the person record does. Nothing here writes to a project table: there is no admin write.
 */
@Injectable()
export class ProjectRecordAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  async record(staff: StaffActor, id: string, reason: string): Promise<AdminProjectRecord> {
    return this.db.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT ${PROJECT_COLUMNS} ${PROJECT_JOINS} WHERE p.id = ${id}`)) as unknown as ProjectRow[];
      if (!row) throw new ApiError('NOT_FOUND');

      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.view',
        entityType: 'project',
        entityId: row.id,
      });

      // The professional's working draft is not shown: it has not left them (D-PR1-54).
      const all = await loadEstimates(tx, row.id, 'professional');
      const shown = all.filter((e) => e.status !== 'draft');
      const estimates = await Promise.all(
        shown.map(async (e) =>
          toEstimate(
            e,
            await loadLines(tx, row.id, e.version),
            await loadEstimateMilestones(tx, row.id, e.version),
          ),
        ),
      );
      // W4.04: the agreed timeline and its date history, read only; staff see no photos.
      const milestones = await Promise.all(
        (await loadMilestones(tx, row.id)).map(async (m) => ({
          ...m,
          date_changes: await loadDateChanges(tx, m.id),
        })),
      );
      // W4.01: every snag and issue with its status history, read only; staff see photo counts only.
      const issues = await loadIssuesWithHistory(tx, row, row.id);
      // W4.02: the handover line checks, read only; null when handover was never requested.
      const record = await loadHandoverRecord(runnerOf(tx), row.id);
      const [latest] = (await tx.execute(sql`
        SELECT status FROM project_exports WHERE project_id = ${row.id}
         ORDER BY created_at DESC, id DESC LIMIT 1`)) as unknown as {
        status: NonNullable<AdminProjectRecord['handover']>['latest_export_status'];
      }[];
      const handover: AdminProjectRecord['handover'] =
        record && record.requested_at
          ? {
              requested_at: record.requested_at,
              lines: record.rooms.flatMap((r) => r.lines),
              outstanding_count: record.outstanding_count,
              latest_export_status: latest?.status ?? null,
            }
          : null;
      // W4.03: the closure list, read only; null when handover was never requested.
      let closure: AdminProjectRecord['closure'] = null;
      if (record && (record.requested_at || record.status === 'closed')) {
        const items = projectClosureItems({
          status: record.status,
          accepted_estimate_version: record.accepted_estimate_version,
          lines: record.rooms.flatMap((r) => r.lines),
          issues: record.issues,
          milestones: record.milestones,
        });
        const [a] = (await tx.execute(sql`
          SELECT ${sql.raw(isoSql('decided_at'))} AS decided_at FROM approvals
           WHERE subject_kind = 'handover' AND subject_id = ${row.id} AND decision = 'approved'
           ORDER BY decided_at DESC, id DESC LIMIT 1`)) as unknown as { decided_at: string }[];
        const missing = items.filter((i) => !i.done).length;
        closure = {
          ready: record.status === 'handover' && missing === 0,
          missing_count: missing,
          not_done_count: record.rooms
            .flatMap((r) => r.lines)
            .filter((l) => l.result === 'not_done').length,
          items,
          approved_at: a?.decided_at ?? null,
        };
      }
      const events = (await tx.execute(sql`
        SELECT id, kind::text AS kind, actor_user_id, payload,
               ${sql.raw(isoSql('created_at'))} AS created_at
          FROM project_events WHERE project_id = ${row.id}
         ORDER BY created_at, id
         LIMIT ${ADMIN_PROJECT_EVENTS_MAX}`)) as unknown as EventRow[];

      const ho = homeownerNameOf(row);
      return {
        id: row.id,
        conversation_id: row.conversation_id,
        title: row.title,
        status: row.status,
        homeowner: {
          user_id: row.homeowner_user_id,
          display_name: ho.name,
          is_former_member: ho.former,
        },
        professional: {
          user_id: row.pro_user_id,
          professional_id: row.professional_id,
          display_name: proNameOf(row),
          is_former_member: row.pro_deleted || row.pro_user_status === 'deleted',
          name_snapshot: row.professional_name,
        },
        design:
          row.design_project_id && row.design_version !== null
            ? { design_project_id: row.design_project_id, version: Number(row.design_version) }
            : null,
        board_id: row.board_id,
        accepted_estimate_version: row.accepted_estimate_version,
        accepted_at: row.accepted_at,
        closed_at: row.closed_at,
        cancelled_at: row.cancelled_at,
        cancel_code: row.cancel_code,
        cancel_reason: row.cancel_reason,
        frozen: row.blocked,
        has_draft: all.some((e) => e.status === 'draft'),
        estimates,
        milestones,
        issues,
        handover,
        closure,
        events: events.map((e) => eventOf(e, row)),
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });
  }

  /**
   * MVP-T17: every job, newest first, filtered by status, area (the enquiry's locality) and the
   * India date it was created (both ends included), paged by (created_at, id). Read only; audited
   * `project.list` with the reason and the filters (never a name).
   */
  async browse(
    staff: StaffActor,
    q: AdminProjectBrowseQuery,
    reason: string,
  ): Promise<AdminProjectBrowse> {
    if (q.created_from && q.created_to && q.created_from > q.created_to)
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.created_to', rule: 'not_before_created_from' }],
      });
    let after: { at: string; id: string } | null = null;
    if (q.cursor) {
      const [at, cid] = Buffer.from(q.cursor, 'base64url').toString().split('|');
      if (!at || !cid || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(cid))
        throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.cursor', rule: 'cursor' }] });
      after = { at, id: cid };
    }
    const limit = q.limit ?? ADMIN_PROJECT_BROWSE_MAX;
    const where = [
      q.status ? sql`j.status = ${q.status}::project_status` : null,
      q.locality_id ? sql`c.locality_id = ${q.locality_id}::uuid` : null,
      q.created_from
        ? sql`j.created_at >= (${q.created_from}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`
        : null,
      q.created_to
        ? sql`j.created_at < ((${q.created_to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`
        : null,
      after ? sql`(j.created_at, j.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : null,
    ].filter((w) => w !== null);
    return this.db.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT j.id, j.title, j.status::text AS status, l.name AS area,
               ${sql.raw(isoSql('j.created_at'))} AS created_at,
               ${sql.raw(isoSql('j.updated_at'))} AS updated_at,
               j.created_at::text AS cursor_at
          FROM projects j
          JOIN conversations c ON c.id = j.conversation_id
          LEFT JOIN localities l ON l.id = c.locality_id
         ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}
         ORDER BY j.created_at DESC, j.id DESC
         LIMIT ${limit + 1}`)) as unknown as (AdminProjectBrowse['data'][number] & {
        cursor_at: string;
      })[];
      const page = rows.slice(0, limit);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.list',
        entityType: 'project',
        entityId: null,
        after: {
          count: page.length,
          filters: {
            status: q.status ?? null,
            locality_id: q.locality_id ?? null,
            created_from: q.created_from ?? null,
            created_to: q.created_to ?? null,
          },
        },
      });
      const last = rows.length > limit ? page[page.length - 1] : undefined;
      return {
        data: page.map(({ cursor_at: _c, ...r }) => r),
        next_cursor: last
          ? Buffer.from(`${last.cursor_at}|${last.id}`).toString('base64url')
          : null,
      };
    });
  }

  /**
   * ADM-PR-02 (W4.01): snags and issues past their due date (India time) and not accepted, on every
   * job, most days overdue first. Read only; audited `project.overdue_issues_view` with the reason.
   */
  async overdueIssues(
    staff: StaffActor,
    cursor: string | undefined,
    reason: string,
  ): Promise<AdminOverdueIssueList> {
    let after: { days: number; id: string } | null = null;
    if (cursor) {
      const [d, cid] = Buffer.from(cursor, 'base64url').toString().split('|');
      if (!d || !cid || !/^\d+$/.test(d) || !/^[0-9a-f-]{36}$/.test(cid)) {
        throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.cursor', rule: 'cursor' }] });
      }
      after = { days: Number(d), id: cid };
    }
    return this.db.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT * FROM (
          SELECT i.id, i.project_id, j.title AS project_title, i.kind, i.title, i.severity, i.status,
                 CASE WHEN i.owner_user_id = j.homeowner_user_id THEN 'homeowner'
                      WHEN i.owner_user_id = pr.user_id THEN 'professional' END AS owner,
                 to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
                 ((now() AT TIME ZONE 'Asia/Kolkata')::date - i.due_date)::int AS days_overdue
            FROM project_issues i
            JOIN projects j ON j.id = i.project_id
            JOIN professionals pr ON pr.id = j.professional_id
           WHERE i.status <> 'accepted' AND i.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
        ) o
         ${after ? sql`WHERE (o.days_overdue < ${after.days} OR (o.days_overdue = ${after.days} AND o.id > ${after.id}::uuid))` : sql``}
         ORDER BY o.days_overdue DESC, o.id
         LIMIT 101`)) as unknown as AdminOverdueIssueList['data'];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.overdue_issues_view',
        entityType: 'project',
        entityId: null,
        after: { count: Math.min(rows.length, 100) },
      });
      const page = rows.slice(0, 100).map((r) => ({ ...r, days_overdue: Number(r.days_overdue) }));
      const last = rows.length > 100 ? page[page.length - 1] : undefined;
      return {
        data: page,
        next_cursor: last
          ? Buffer.from(`${last.days_overdue}|${last.id}`).toString('base64url')
          : null,
      };
    });
  }

  /** The projects of one conversation, newest first: titles and states only, audited with the reason. */
  async list(staff: StaffActor, conversationId: string, reason: string): Promise<AdminProjectList> {
    return this.db.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT id, title, status::text AS status,
               ${sql.raw(isoSql('created_at'))} AS created_at,
               ${sql.raw(isoSql('updated_at'))} AS updated_at
          FROM projects WHERE conversation_id = ${conversationId}
         ORDER BY created_at DESC, id
         LIMIT 100`)) as unknown as AdminProjectList['data'];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.list',
        entityType: 'conversation',
        entityId: conversationId,
        after: { count: rows.length },
      });
      return { data: rows.map((r) => ({ ...r })) };
    });
  }
}
