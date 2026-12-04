import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type FixIssueBody,
  type IssueDetail,
  type IssueList,
  type IssueListQuery,
  type IssueRoom,
  type IssueStatus,
  type IssueStatusChange,
  type PatchIssueBody,
  type ProjectEventKind,
  type ProjectIssue,
  type ProjectSide,
  type RaiseIssueBody,
  type ReopenIssueBody,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { isoSql } from '../discovery/cards';
import { FilesService } from '../files/files.service';
import { NTF } from '../notifications/catalogue';
import { TODAY_IST, invalid } from './project-milestones.store';
import { DAY_S, ProjectRecordService } from './project-record.service';
import { homeownerNameOf, proNameOf, type ProjectRow } from './project-record.views';

const state = (reason: string) => new ApiError('PROJECT_STATE', { reason });
const PAGE = 50;

function screen(...texts: (string | null | undefined)[]) {
  for (const t of texts) if (t && screenText(t) !== null) throw new ApiError('BLOCKED_TEXT');
}

/** Today in India as a date, for overdue (computed on read, never stored). */
const TODAY_DATE = sql.raw(`(now() AT TIME ZONE 'Asia/Kolkata')::date`);

interface IssueRow {
  id: string;
  project_id: string;
  kind: ProjectIssue['kind'];
  title: string;
  detail: string;
  severity: ProjectIssue['severity'];
  status: IssueStatus;
  owner_user_id: string;
  raised_by_user_id: string;
  fixed_by_user_id: string | null;
  due_date: string;
  days_overdue: number;
  milestone_id: string | null;
  plan_id: string | null;
  plan_version: number | null;
  plan_room_id: string | null;
  room_name: string | null;
  location_note: string | null;
  resolution_note: string | null;
  reopen_count: number;
  report_photos: number;
  fix_photos: number;
  started_at: string | null;
  fixed_at: string | null;
  accepted_at: string | null;
  created_at: string;
  updated_at: string;
}

const ISSUE_COLUMNS = sql.raw(`
  i.id, i.project_id, i.kind, i.title, i.detail, i.severity, i.status, i.owner_user_id,
  i.raised_by_user_id, i.fixed_by_user_id, to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
  CASE WHEN i.status <> 'accepted' AND i.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
       THEN ((now() AT TIME ZONE 'Asia/Kolkata')::date - i.due_date) ELSE 0 END AS days_overdue,
  i.milestone_id, i.plan_id, i.plan_version, i.plan_room_id, i.room_name, i.location_note,
  i.resolution_note, i.reopen_count,
  (SELECT count(*) FROM project_evidence x WHERE x.issue_id = i.id AND x.role = 'report')::int AS report_photos,
  (SELECT count(*) FROM project_evidence x WHERE x.issue_id = i.id AND x.role = 'fix')::int AS fix_photos,
  ${isoSql('i.started_at')} AS started_at, ${isoSql('i.fixed_at')} AS fixed_at,
  ${isoSql('i.accepted_at')} AS accepted_at, ${isoSql('i.created_at')} AS created_at,
  ${isoSql('i.updated_at')} AS updated_at`);

/** Which side a user is on this job; null for anyone else. */
function sideOf(row: Pick<ProjectRow, 'homeowner_user_id' | 'pro_user_id'>, u: string | null) {
  if (u === null) return null;
  if (u === row.homeowner_user_id) return 'homeowner' as const;
  if (u === row.pro_user_id) return 'professional' as const;
  return null;
}

function toIssue(
  r: IssueRow,
  people: Pick<ProjectRow, 'homeowner_user_id' | 'pro_user_id'>,
): ProjectIssue {
  const days = Number(r.days_overdue);
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    detail: r.detail,
    severity: r.severity,
    status: r.status,
    owner: sideOf(people, r.owner_user_id),
    raised_by: sideOf(people, r.raised_by_user_id),
    fixed_by: sideOf(people, r.fixed_by_user_id),
    due_date: r.due_date,
    overdue: days > 0,
    days_overdue: days,
    milestone_id: r.milestone_id,
    room:
      r.plan_id && r.plan_room_id && r.room_name && r.plan_version !== null
        ? {
            plan_id: r.plan_id,
            plan_version: Number(r.plan_version),
            plan_room_id: r.plan_room_id,
            name: r.room_name,
          }
        : null,
    location_note: r.location_note,
    resolution_note: r.resolution_note,
    reopen_count: Number(r.reopen_count),
    report_photo_count: Number(r.report_photos),
    fix_photo_count: Number(r.fix_photos),
    started_at: r.started_at,
    fixed_at: r.fixed_at,
    accepted_at: r.accepted_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

/** The status changes of one issue, from its history rows (staff and either side). */
export async function loadIssueHistory(
  runner: Runner,
  people: Pick<ProjectRow, 'homeowner_user_id' | 'pro_user_id'>,
  projectId: string,
  issueId: string,
): Promise<IssueStatusChange[]> {
  const rows = (await runner.execute(sql`
    SELECT kind::text AS kind, payload, actor_user_id, ${sql.raw(isoSql('created_at'))} AS created_at
      FROM project_events
     WHERE project_id = ${projectId} AND payload->>'issue_id' = ${issueId}
       AND kind::text IN ('issue_raised', 'issue_updated', 'issue_fixed', 'issue_accepted',
                          'issue_reopened')
     ORDER BY created_at, id`)) as unknown as {
    kind: ProjectEventKind;
    payload: { from?: IssueStatus | null; to?: IssueStatus | null; reason?: string | null };
    actor_user_id: string | null;
    created_at: string;
  }[];
  return rows.map((r) => ({
    kind: r.kind,
    from: r.payload.from ?? null,
    to: r.payload.to ?? null,
    by: sideOf(people, r.actor_user_id),
    reason: r.payload.reason ?? null,
    created_at: r.created_at,
  }));
}

/** Every issue of a job with its history, oldest first (the staff record). */
export async function loadIssuesWithHistory(
  runner: Runner,
  people: Pick<ProjectRow, 'homeowner_user_id' | 'pro_user_id'>,
  projectId: string,
) {
  const rows = (await runner.execute(sql`
    SELECT ${ISSUE_COLUMNS} FROM project_issues i
     WHERE i.project_id = ${projectId} ORDER BY i.created_at, i.id`)) as unknown as IssueRow[];
  return Promise.all(
    rows.map(async (r) => ({
      ...toIssue(r, people),
      history: await loadIssueHistory(runner, people, projectId, r.id),
    })),
  );
}

function encodeCursor(createdAt: string, id: string) {
  return Buffer.from(`${createdAt}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (!cursor) return null;
  const raw = Buffer.from(cursor, 'base64url').toString();
  const [at, id] = raw.split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(id)) {
    throw invalid([{ path: '$.cursor', rule: 'cursor' }]);
  }
  return { at, id };
}

/**
 * Scenario 2 W4.01 snag list (PR-3 of 33-PROJECT-RECORD/04). Either side raises a snag (with 1 to 6
 * photos) or an issue on an active job and names its owner, one of the two people. Only the owner
 * starts and fixes it (a snag needs a fix photo); only the other side accepts or reopens. No automatic
 * accept (D-PR-11); staff only read (D-PR-18); Tatva AI never raises, fixes or accepts. Every change is
 * one transaction with the project row locked and its `project_events` row; raise, fix and reopen tell
 * the other side, raise and accept also post a card.
 */
@Injectable()
export class ProjectIssuesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly records: ProjectRecordService,
    private readonly events: ServerEventsService,
    private readonly files: FilesService,
  ) {}

  private async issue(runner: Runner, row: ProjectRow, iid: string, lock = false) {
    const [r] = (await runner.execute(sql`
      SELECT ${ISSUE_COLUMNS} FROM project_issues i
       WHERE i.project_id = ${row.id} AND i.id = ${iid}
       ${lock ? sql`FOR UPDATE OF i` : sql``}`)) as unknown as IssueRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return r;
  }

  private async detail(runner: Runner, row: ProjectRow, iid: string, me: string) {
    const r = await this.issue(runner, row, iid);
    const ev = (await runner.execute(sql`
      SELECT id, file_id, caption, role, uploaded_by_user_id, ${sql.raw(isoSql('created_at'))} AS created_at
        FROM project_evidence WHERE issue_id = ${iid}
       ORDER BY created_at, id`)) as unknown as {
      id: string;
      file_id: string;
      caption: string | null;
      role: 'report' | 'fix';
      uploaded_by_user_id: string | null;
      created_at: string;
    }[];
    const link = async (fileId: string, variant: 'thumb' | 'display') => {
      try {
        return (await this.files.readerLink(me, fileId, variant)).path;
      } catch {
        // Still scanning, or gone: the row shows without a picture.
        return null;
      }
    };
    const out: IssueDetail = {
      ...toIssue(r, row),
      photos: await Promise.all(
        ev.map(async (e) => ({
          id: e.id,
          file_id: e.file_id,
          caption: e.caption,
          role: e.role,
          added_by: sideOf(row, e.uploaded_by_user_id),
          thumb_path: await link(e.file_id, 'thumb'),
          display_path: await link(e.file_id, 'display'),
          created_at: e.created_at,
        })),
      ),
      history: await loadIssueHistory(runner, row, row.id, iid),
    };
    return out;
  }

  /** Snags move only on an active job that is writable (W4.02: raise also allows the homeowner in handover). */
  private assertActive(row: ProjectRow) {
    this.records.assertWritable(row);
    if (row.status !== 'active') throw state(row.status);
  }

  private async today(tx: Tx): Promise<string> {
    const [t] = (await tx.execute(sql`SELECT ${TODAY_IST} AS today`)) as unknown as {
      today: string;
    }[];
    return t!.today;
  }

  private userOf(row: ProjectRow, side: ProjectSide) {
    return side === 'homeowner' ? row.homeowner_user_id : row.pro_user_id;
  }

  private nameOf(row: ProjectRow, side: ProjectSide) {
    return side === 'homeowner' ? homeownerNameOf(row).name : proNameOf(row);
  }

  /**
   * Links the caller's own `project_evidence` photos to an issue with a role. Another person's file,
   * another purpose, a deleted file, a file already used or a repeat is VALIDATION_FAILED.
   */
  private async attach(
    tx: Tx,
    row: ProjectRow,
    iid: string,
    me: string,
    fileIds: readonly string[],
    role: 'report' | 'fix',
  ) {
    if (fileIds.length === 0) return;
    if (new Set(fileIds).size !== fileIds.length) {
      throw invalid([{ path: '$.file_ids', rule: 'repeated' }]);
    }
    const ok = (await tx.execute(sql`
      SELECT f.id FROM files f
       WHERE f.id = ANY(${`{${fileIds.join(',')}}`}::uuid[]) AND f.owner_user_id = ${me}
         AND f.purpose::text = 'project_evidence' AND f.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM project_evidence e WHERE e.file_id = f.id)`)) as unknown as {
      id: string;
    }[];
    const found = new Set(ok.map((f) => f.id));
    const bad = fileIds.findIndex((f) => !found.has(f));
    if (bad >= 0) throw invalid([{ path: `$.file_ids[${bad}]`, rule: 'file_not_allowed' }]);
    for (const f of fileIds) {
      await tx.execute(sql`
        INSERT INTO project_evidence (project_id, issue_id, role, file_id, uploaded_by_user_id)
        VALUES (${row.id}, ${iid}, ${role}, ${f}, ${me})`);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Reads

  async list(actor: UserActor, id: string, q: IssueListQuery): Promise<IssueList> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    const after = decodeCursor(q.cursor);
    const filter =
      q.filter === 'open'
        ? sql`AND i.status <> 'accepted'`
        : q.filter === 'resolved'
          ? sql`AND i.status = 'accepted'`
          : q.filter === 'overdue'
            ? sql`AND i.status <> 'accepted' AND i.due_date < ${TODAY_DATE}`
            : sql``;
    const rows = (await this.db.db.execute(sql`
      SELECT ${ISSUE_COLUMNS}, i.created_at AS sort_at FROM project_issues i
       WHERE i.project_id = ${row.id} ${filter}
         ${q.kind ? sql`AND i.kind = ${q.kind}` : sql``}
         ${after ? sql`AND (i.created_at, i.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
       ORDER BY i.created_at DESC, i.id DESC
       LIMIT ${PAGE + 1}`)) as unknown as (IssueRow & { sort_at: string | Date })[];
    const page = rows.slice(0, PAGE);
    const last = rows.length > PAGE ? page[page.length - 1] : undefined;
    return {
      data: page.map((r) => toIssue(r, row)),
      next_cursor: last
        ? encodeCursor(new Date(last.sort_at).toISOString().replace('Z', '') + 'Z', last.id)
        : null,
      rooms: await this.rooms(this.db.db, row.id),
    };
  }

  async get(actor: UserActor, id: string, iid: string): Promise<IssueDetail> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    return this.detail(this.db.db, row, iid, actor.userId);
  }

  /**
   * The rooms a snag can name: every room of the current version of each live plan of the job's home
   * project (W0.03). Read from the stored scene, never the client's copy.
   */
  private async rooms(runner: Runner, projectId: string): Promise<IssueRoom[]> {
    const rows = (await runner.execute(sql`
      SELECT p.id AS plan_id, p.current_version AS plan_version, r->>'id' AS plan_room_id,
             left(r->>'name', 40) AS name
        FROM projects j
        JOIN home_plans p ON p.project_id = j.home_project_id AND p.deleted_at IS NULL
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(v.scene->'rooms') = 'array' THEN v.scene->'rooms' ELSE '[]'::jsonb END) r
       WHERE j.id = ${projectId} AND r->>'id' IS NOT NULL AND coalesce(r->>'name', '') <> ''
       ORDER BY p.created_at, p.id, r->>'name'
       LIMIT 200`)) as unknown as {
      plan_id: string;
      plan_version: number;
      plan_room_id: string;
      name: string;
    }[];
    return rows.map((r) => ({ ...r, plan_version: Number(r.plan_version) }));
  }

  /** The room's name when the plan version belongs to the job's home project and has the room. */
  private async roomName(
    tx: Tx,
    projectId: string,
    planId: string,
    version: number,
    roomId: string,
  ): Promise<string> {
    const [r] = (await tx.execute(sql`
      SELECT left(r->>'name', 40) AS name
        FROM projects j
        JOIN home_plans p ON p.id = ${planId} AND p.project_id = j.home_project_id AND p.deleted_at IS NULL
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = ${version}
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(v.scene->'rooms') = 'array' THEN v.scene->'rooms' ELSE '[]'::jsonb END) r
       WHERE j.id = ${projectId} AND r->>'id' = ${roomId}
       LIMIT 1`)) as unknown as { name: string | null }[];
    if (!r?.name) throw invalid([{ path: '$.plan_room_id', rule: 'not_in_plan' }]);
    return r.name;
  }

  // -------------------------------------------------------------------------------------------
  // Raise and edit

  async raise(actor: UserActor, id: string, body: RaiseIssueBody): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, { lock: true });
      // W4.02: the homeowner may raise a snag on a job waiting for handover; it goes back to active
      // in this transaction (D-S2-4202). Everyone else needs an active job.
      const returning = row.status === 'handover' && side === 'homeowner';
      if (returning) this.records.assertLive(row);
      else this.assertActive(row);
      screen(body.title, body.detail, body.location_note);
      if (body.due_date < (await this.today(tx))) {
        throw invalid([{ path: '$.due_date', rule: 'date_in_past' }]);
      }
      const limit = await this.records.limit('issue_raise_per_day');
      const [made] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw(isoSql('min(created_at)'))} AS oldest FROM project_issues
         WHERE project_id = ${row.id} AND raised_by_user_id = ${me}
           AND created_at > now() - interval '1 day'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(made?.n ?? 0) >= limit)
        throw this.records.rateLimited(made?.oldest ?? null, DAY_S);
      let milestone: { id: string; status: string; title: string } | null = null;
      if (body.milestone_id) {
        const [m] = (await tx.execute(sql`
          SELECT id, status, title FROM project_milestones
           WHERE id = ${body.milestone_id} AND project_id = ${row.id} FOR UPDATE`)) as unknown as {
          id: string;
          status: string;
          title: string;
        }[];
        if (!m || m.status === 'withdrawn') {
          throw invalid([{ path: '$.milestone_id', rule: 'not_in_job' }]);
        }
        milestone = m;
      }
      const roomName =
        body.plan_id && body.plan_room_id && body.plan_version !== undefined
          ? await this.roomName(tx, row.id, body.plan_id, body.plan_version, body.plan_room_id)
          : null;
      const [created] = (await tx.execute(sql`
        INSERT INTO project_issues (project_id, milestone_id, kind, title, detail, severity, owner_user_id,
                                    raised_by_user_id, due_date, plan_id, plan_version, plan_room_id,
                                    room_name, location_note)
        VALUES (${row.id}, ${body.milestone_id ?? null}, ${body.kind}, ${body.title}, ${body.detail ?? ''},
                ${body.severity}, ${this.userOf(row, body.owner)}, ${me}, ${body.due_date},
                ${roomName ? body.plan_id! : null}, ${roomName ? body.plan_version! : null},
                ${roomName ? body.plan_room_id! : null}, ${roomName}, ${body.location_note ?? null})
        RETURNING id`)) as unknown as { id: string }[];
      const iid = created!.id;
      await this.attach(tx, row, iid, me, body.file_ids, 'report');
      const eventId = await this.records.card(
        tx,
        row,
        side,
        me,
        'issue_raised',
        { issue_id: iid, issue_title: body.title },
        { issue_id: iid, from: null, to: 'open' },
      );
      // An issue raised on a submitted milestone holds it back from confirmation (33/03 section 2).
      if (milestone?.status === 'submitted' && side === 'homeowner') {
        await tx.execute(sql`
          UPDATE project_milestones SET status = 'issue_raised' WHERE id = ${milestone.id}`);
        await this.records.history(tx, row.id, 'milestone_issue_raised', me, {
          milestone_id: milestone.id,
          issue_id: iid,
        });
      }
      if (returning) {
        await tx.execute(sql`UPDATE projects SET status = 'active' WHERE id = ${row.id}`);
        await this.records.card(
          tx,
          row,
          side,
          me,
          'handover_returned',
          { issue_id: iid, issue_title: body.title },
          { issue_id: iid, from: 'handover', to: 'active' },
        );
      }
      const other: ProjectSide = side === 'homeowner' ? 'professional' : 'homeowner';
      await this.records.notify(
        tx,
        row,
        other,
        me,
        NTF.issueRaised(this.nameOf(row, side), body.title, row.id, iid),
        `ntf96:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: side }, 'issue_raised', {
        project_id: row.id,
        issue_id: iid,
        kind: body.kind,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  async patch(
    actor: UserActor,
    id: string,
    iid: string,
    body: PatchIssueBody,
  ): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, { lock: true });
      this.assertActive(row);
      const r = await this.issue(tx, row, iid, true);
      if (r.raised_by_user_id !== me) throw state('not_raiser');
      if (r.status !== 'open') throw state(r.status);
      screen(body.title, body.detail);
      if (body.due_date !== undefined && body.due_date < (await this.today(tx))) {
        throw invalid([{ path: '$.due_date', rule: 'date_in_past' }]);
      }
      await tx.execute(sql`
        UPDATE project_issues
           SET title = coalesce(${body.title ?? null}, title),
               detail = coalesce(${body.detail ?? null}, detail),
               severity = coalesce(${body.severity ?? null}, severity),
               owner_user_id = coalesce(${body.owner ? this.userOf(row, body.owner) : null}::uuid, owner_user_id),
               due_date = coalesce(${body.due_date ?? null}::date, due_date),
               updated_at = now()
         WHERE id = ${iid}`);
      await this.records.history(tx, row.id, 'issue_updated', me, {
        issue_id: iid,
        from: 'open',
        to: 'open',
        fields: Object.keys(body).sort(),
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // The owner: start and fix

  async start(actor: UserActor, id: string, iid: string): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, { lock: true });
      this.assertActive(row);
      const r = await this.issue(tx, row, iid, true);
      if (r.owner_user_id !== me) throw state('not_owner');
      if (r.status !== 'open' && r.status !== 'reopened') throw state(r.status);
      await tx.execute(sql`
        UPDATE project_issues SET status = 'in_progress', started_at = coalesce(started_at, now()),
               updated_at = now()
         WHERE id = ${iid}`);
      await this.records.history(tx, row.id, 'issue_updated', me, {
        issue_id: iid,
        from: r.status,
        to: 'in_progress',
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  async fix(actor: UserActor, id: string, iid: string, body: FixIssueBody): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, { lock: true });
      this.assertActive(row);
      const r = await this.issue(tx, row, iid, true);
      if (r.owner_user_id !== me) throw state('not_owner');
      if (r.status !== 'in_progress') throw state(r.status);
      screen(body.resolution_note);
      await this.attach(tx, row, iid, me, body.file_ids, 'fix');
      if (r.kind === 'snag') {
        const [n] = (await tx.execute(sql`
          SELECT count(*)::int AS n FROM project_evidence
           WHERE issue_id = ${iid} AND role = 'fix'`)) as unknown as { n: number }[];
        if (Number(n?.n ?? 0) === 0)
          throw invalid([{ path: '$.file_ids', rule: 'fix_photo_required' }]);
      }
      await tx.execute(sql`
        UPDATE project_issues
           SET status = 'fixed', fixed_at = now(), fixed_by_user_id = ${me},
               resolution_note = coalesce(${body.resolution_note ?? null}, resolution_note),
               updated_at = now()
         WHERE id = ${iid}`);
      const eventId = randomUUID();
      await tx.execute(sql`
        INSERT INTO project_events (id, project_id, kind, actor_user_id, payload)
        VALUES (${eventId}, ${row.id}, 'issue_fixed'::project_event_kind, ${me},
                ${JSON.stringify({ issue_id: iid, from: 'in_progress', to: 'fixed' })}::jsonb)`);
      await this.records.notify(
        tx,
        row,
        side === 'homeowner' ? 'professional' : 'homeowner',
        me,
        NTF.issueFixed(this.nameOf(row, side), r.title, row.id, iid),
        `ntf97:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: side }, 'issue_fixed', {
        project_id: row.id,
        issue_id: iid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // The other side: accept and reopen

  async accept(actor: UserActor, id: string, iid: string): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, { lock: true });
      const r = await this.issue(tx, row, iid, true);
      // A repeat after a lost answer reads the accepted issue and writes nothing.
      if (r.status === 'accepted') return this.detail(tx, row, iid, me);
      this.assertActive(row);
      if (r.status !== 'fixed') throw state(r.status);
      if (r.fixed_by_user_id === me) throw state('own_fix');
      await tx.execute(sql`
        UPDATE project_issues SET status = 'accepted', accepted_at = now(), accepted_by_user_id = ${me},
               updated_at = now()
         WHERE id = ${iid}`);
      await this.records.card(
        tx,
        row,
        side,
        me,
        'issue_accepted',
        { issue_id: iid, issue_title: r.title },
        { issue_id: iid, from: 'fixed', to: 'accepted' },
      );
      // The milestone it held back goes back to waiting for confirmation once all its issues are accepted.
      if (r.milestone_id) {
        await tx.execute(sql`
          UPDATE project_milestones SET status = 'submitted'
           WHERE id = ${r.milestone_id} AND status = 'issue_raised'
             AND NOT EXISTS (SELECT 1 FROM project_issues x
                              WHERE x.milestone_id = ${r.milestone_id} AND x.status <> 'accepted')`);
      }
      await this.events.write(tx, { userId: me, role: side }, 'issue_accepted', {
        project_id: row.id,
        issue_id: iid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  async reopen(
    actor: UserActor,
    id: string,
    iid: string,
    body: ReopenIssueBody,
  ): Promise<IssueDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, { lock: true });
      this.assertActive(row);
      const r = await this.issue(tx, row, iid, true);
      if (r.status !== 'fixed') throw state(r.status);
      if (r.fixed_by_user_id === me) throw state('own_fix');
      screen(body.reason);
      await tx.execute(sql`
        UPDATE project_issues SET status = 'reopened', reopen_count = reopen_count + 1, updated_at = now()
         WHERE id = ${iid}`);
      const eventId = randomUUID();
      await tx.execute(sql`
        INSERT INTO project_events (id, project_id, kind, actor_user_id, payload)
        VALUES (${eventId}, ${row.id}, 'issue_reopened'::project_event_kind, ${me},
                ${JSON.stringify({ issue_id: iid, from: 'fixed', to: 'reopened', reason: body.reason })}::jsonb)`);
      await this.records.notify(
        tx,
        row,
        side === 'homeowner' ? 'professional' : 'homeowner',
        me,
        NTF.issueReopened(this.nameOf(row, side), r.title, row.id, iid),
        `ntf98:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: side }, 'issue_reopened', {
        project_id: row.id,
        issue_id: iid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row, iid, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // The professional: a reminder of a fixed snag waiting for the homeowner

  /** `POST /projects/{id}/nudge` with an issue: a notice, no card; once per issue a day. */
  async nudge(actor: UserActor, id: string, iid: string): Promise<void> {
    await this.records.assertOn();
    const me = actor.userId;
    await this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.assertActive(row);
      const r = await this.issue(tx, row, iid, true);
      if (r.status !== 'fixed' || r.fixed_by_user_id !== me) throw state('nothing_waiting');
      const limit = await this.records.limit('issue_nudge_per_day');
      const prefix = `ntf97n:${iid}:%`;
      const [done] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw(isoSql('min(created_at)'))} AS oldest
          FROM notifications
         WHERE event_code = 'NTF-97' AND user_id = ${row.homeowner_user_id}
           AND dedupe_key LIKE ${prefix} AND created_at > now() - interval '1 day'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(done?.n ?? 0) >= limit) {
        throw this.records.rateLimited(done?.oldest ?? null, DAY_S);
      }
      await this.records.notify(
        tx,
        row,
        'homeowner',
        me,
        NTF.issueFixed(proNameOf(row), r.title, row.id, iid, true),
        `ntf97n:${iid}:${randomUUID()}`,
      );
    });
  }
}
