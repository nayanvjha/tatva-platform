import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AddEvidenceBody,
  type ConfirmMilestoneBody,
  type Milestone,
  type MilestoneDetail,
  type MilestoneList,
  type MoveMilestoneBody,
  type ProjectEvidence,
  type ProjectSide,
  type SubmitMilestoneBody,
} from '@tatva/contracts';
import {
  MILESTONE_CONFIRM_WORDING_VERSION,
  milestoneConfirmWording,
  milestoneSnapshot,
  screenText,
} from '@tatva/core';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { isoSql } from '../discovery/cards';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { FilesService } from '../files/files.service';
import { NTF } from '../notifications/catalogue';
import { ApprovalsService } from '../projects/approvals.service';
import { TODAY_IST, invalid } from './project-milestones.store';
import { DAY_S, ProjectRecordService } from './project-record.service';
import { homeownerNameOf, proNameOf, type ProjectRow } from './project-record.views';

const state = (reason: string) => new ApiError('PROJECT_STATE', { reason });

function screen(...texts: (string | null | undefined)[]) {
  for (const t of texts) if (t && screenText(t) !== null) throw new ApiError('BLOCKED_TEXT');
}

interface MilestoneRow {
  id: string;
  milestone_key: string;
  seq: number;
  title: string;
  agreed_condition: string;
  agreed_amount_paise: string | number | null;
  planned_date: string;
  due_date: string;
  status: Milestone['status'];
  note: string | null;
  estimate_version: number;
  started_at: string | null;
  submitted_at: string | null;
  confirmed_at: string | null;
  moves: number;
  days: number;
  evidence_count: number;
}

const MILESTONE_COLUMNS = sql.raw(`
  m.id, m.milestone_key, m.seq, m.title, m.agreed_condition, m.agreed_amount_paise,
  to_char(m.planned_date, 'YYYY-MM-DD') AS planned_date, to_char(m.due_date, 'YYYY-MM-DD') AS due_date,
  m.status, m.note, m.estimate_version,
  ${isoSql('m.started_at')} AS started_at, ${isoSql('m.submitted_at')} AS submitted_at,
  ${isoSql('m.confirmed_at')} AS confirmed_at,
  coalesce(d.n, 0)::int AS moves, (m.due_date - m.planned_date)::int AS days,
  coalesce(e.n, 0)::int AS evidence_count`);

const MILESTONE_FROM = sql.raw(`
  project_milestones m
  LEFT JOIN LATERAL (SELECT count(*) AS n FROM project_milestone_date_changes x
                      WHERE x.milestone_id = m.id) d ON true
  LEFT JOIN LATERAL (SELECT count(*) AS n FROM project_evidence x WHERE x.milestone_id = m.id) e ON true`);

function toMilestone(r: MilestoneRow): Milestone {
  return {
    id: r.id,
    milestone_key: r.milestone_key,
    seq: Number(r.seq),
    title: r.title,
    agreed_condition: r.agreed_condition,
    agreed_amount_paise: r.agreed_amount_paise === null ? null : Number(r.agreed_amount_paise),
    planned_date: r.planned_date,
    due_date: r.due_date,
    status: r.status,
    note: r.note,
    estimate_version: Number(r.estimate_version),
    started_at: r.started_at,
    submitted_at: r.submitted_at,
    confirmed_at: r.confirmed_at,
    slip: { moves: Number(r.moves), days: Number(r.days) },
    evidence_count: Number(r.evidence_count),
  };
}

/** Every milestone of a job, live ones in order and withdrawn ones last (staff and either side). */
export async function loadMilestones(runner: Runner, projectId: string): Promise<Milestone[]> {
  const rows = (await runner.execute(sql`
    SELECT ${MILESTONE_COLUMNS} FROM ${MILESTONE_FROM}
     WHERE m.project_id = ${projectId}
     ORDER BY (m.status = 'withdrawn'), m.seq`)) as unknown as MilestoneRow[];
  return rows.map(toMilestone);
}

export async function loadDateChanges(runner: Runner, milestoneId: string) {
  return (await runner.execute(sql`
    SELECT to_char(from_date, 'YYYY-MM-DD') AS from_date, to_char(to_date, 'YYYY-MM-DD') AS to_date,
           reason, ${sql.raw(isoSql('created_at'))} AS created_at
      FROM project_milestone_date_changes WHERE milestone_id = ${milestoneId}
     ORDER BY created_at, id`)) as unknown as MilestoneDetail['date_changes'];
}

/**
 * Scenario 2 W4.04 agreed milestones (PR-2): the routes that move a milestone after the estimate was
 * accepted. The professional starts, submits and moves; the homeowner confirms (an approvals row,
 * scope execution); either side adds photo evidence. No automatic confirm (D-PR-11); Tatva AI never
 * sets a date, a status or a confirm. Every change is one transaction with its `project_events` row;
 * the three changes the other side must see post a card and a notice. Amounts are agreed figures,
 * never a payment (D-PR-01).
 */
@Injectable()
export class ProjectMilestonesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly records: ProjectRecordService,
    private readonly events: ServerEventsService,
    private readonly approvals: ApprovalsService,
    private readonly files: FilesService,
  ) {}

  private async milestone(runner: Runner, projectId: string, mid: string, lock = false) {
    const [r] = (await runner.execute(sql`
      SELECT ${MILESTONE_COLUMNS} FROM ${MILESTONE_FROM}
       WHERE m.project_id = ${projectId} AND m.id = ${mid}
       ${lock ? sql`FOR UPDATE OF m` : sql``}`)) as unknown as MilestoneRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    return toMilestone(r);
  }

  /** Milestones move only on an agreed (active) job that is writable. */
  private assertMoving(row: ProjectRow) {
    this.records.assertWritable(row);
    if (row.status !== 'active') throw state(row.status);
  }

  private async detail(
    runner: Runner,
    projectId: string,
    mid: string,
    row: ProjectRow,
    me: string,
  ): Promise<MilestoneDetail> {
    const m = await this.milestone(runner, projectId, mid);
    const ev = (await runner.execute(sql`
      SELECT id, file_id, caption, uploaded_by_user_id, ${sql.raw(isoSql('created_at'))} AS created_at
        FROM project_evidence WHERE milestone_id = ${mid}
       ORDER BY created_at, id`)) as unknown as {
      id: string;
      file_id: string;
      caption: string | null;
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
    const side = (u: string | null): ProjectSide | null =>
      u === null
        ? null
        : u === row.homeowner_user_id
          ? 'homeowner'
          : u === row.pro_user_id
            ? 'professional'
            : null;
    return {
      ...m,
      date_changes: await loadDateChanges(runner, mid),
      evidence: await Promise.all(
        ev.map(async (e) => ({
          id: e.id,
          file_id: e.file_id,
          caption: e.caption,
          added_by: side(e.uploaded_by_user_id),
          thumb_path: await link(e.file_id, 'thumb'),
          display_path: await link(e.file_id, 'display'),
          created_at: e.created_at,
        })),
      ),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Reads

  async list(actor: UserActor, id: string): Promise<MilestoneList> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    return { data: await loadMilestones(this.db.db, row.id) };
  }

  async get(actor: UserActor, id: string, mid: string): Promise<MilestoneDetail> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    return this.detail(this.db.db, row.id, mid, row, actor.userId);
  }

  // -------------------------------------------------------------------------------------------
  // The professional: start, submit, move

  async start(actor: UserActor, id: string, mid: string): Promise<MilestoneDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.assertMoving(row);
      const m = await this.milestone(tx, row.id, mid, true);
      if (m.status !== 'planned') throw state(m.status);
      await tx.execute(sql`
        UPDATE project_milestones SET status = 'in_progress', started_at = now() WHERE id = ${mid}`);
      await this.records.history(tx, row.id, 'milestone_started', me, { milestone_id: mid });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row.id, mid, row, me);
    });
  }

  async submit(
    actor: UserActor,
    id: string,
    mid: string,
    body: SubmitMilestoneBody,
  ): Promise<MilestoneDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.assertMoving(row);
      const m = await this.milestone(tx, row.id, mid, true);
      if (m.status !== 'in_progress') throw state(m.status);
      screen(body.note);
      await tx.execute(sql`
        UPDATE project_milestones SET status = 'submitted', submitted_at = now(),
               note = coalesce(${body.note ?? null}, note)
         WHERE id = ${mid}`);
      const eventId = await this.records.card(
        tx,
        row,
        'professional',
        me,
        'milestone_submitted',
        { milestone_id: mid, milestone_title: m.title },
        { milestone_id: mid },
      );
      await this.records.notify(
        tx,
        row,
        'homeowner',
        me,
        NTF.milestoneSubmitted(proNameOf(row), m.title, row.id, mid),
        `ntf93:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'professional' }, 'milestone_submitted', {
        project_id: row.id,
        milestone_id: mid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row.id, mid, row, me);
    });
  }

  async move(
    actor: UserActor,
    id: string,
    mid: string,
    body: MoveMilestoneBody,
  ): Promise<MilestoneDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.assertMoving(row);
      const m = await this.milestone(tx, row.id, mid, true);
      if (m.status === 'confirmed' || m.status === 'withdrawn') throw state(m.status);
      screen(body.reason);
      const [t] = (await tx.execute(sql`SELECT ${TODAY_IST} AS today`)) as unknown as {
        today: string;
      }[];
      if (body.to_date === m.due_date) {
        throw invalid([{ path: '$.to_date', rule: 'same_date' }]);
      }
      if (body.to_date < t!.today) {
        throw invalid([{ path: '$.to_date', rule: 'date_in_past' }]);
      }
      await tx.execute(sql`
        INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason,
                                                    changed_by_user_id)
        VALUES (${mid}, ${m.due_date}, ${body.to_date}, ${body.reason}, ${me})`);
      await tx.execute(
        sql`UPDATE project_milestones SET due_date = ${body.to_date} WHERE id = ${mid}`,
      );
      const eventId = await this.records.card(
        tx,
        row,
        'professional',
        me,
        'milestone_date_moved',
        {
          milestone_id: mid,
          milestone_title: m.title,
          from_date: m.due_date,
          to_date: body.to_date,
          reason: body.reason,
        },
        { milestone_id: mid, from_date: m.due_date, to_date: body.to_date },
      );
      await this.records.notify(
        tx,
        row,
        'homeowner',
        me,
        NTF.milestoneDateMoved(proNameOf(row), m.title, row.id, mid),
        `ntf95:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'professional' }, 'milestone_date_moved', {
        project_id: row.id,
        milestone_id: mid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row.id, mid, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // The homeowner: confirm

  /**
   * The homeowner's confirm: an approvals row (subject_kind milestone, scope execution, the accepted
   * estimate version, the hash of the milestone with its photo ids). A repeat on a confirmed milestone
   * answers the confirmed milestone and writes nothing (a retry after a lost answer, AC-11).
   */
  async confirm(
    actor: UserActor,
    id: string,
    mid: string,
    body: ConfirmMilestoneBody,
  ): Promise<MilestoneDetail> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, { seat: 'homeowner', lock: true });
      const m = await this.milestone(tx, row.id, mid, true);
      if (m.status === 'confirmed') return this.detail(tx, row.id, mid, row, me);
      this.assertMoving(row);
      if (m.status !== 'submitted') throw state(m.status);
      if (body.wording_version !== MILESTONE_CONFIRM_WORDING_VERSION) {
        throw invalid([{ path: '$.wording_version', rule: 'wording_changed' }]);
      }
      const files = (await tx.execute(sql`
        SELECT file_id FROM project_evidence WHERE milestone_id = ${mid}`)) as unknown as {
        file_id: string;
      }[];
      const [j] = (await tx.execute(sql`
        SELECT home_project_id FROM projects WHERE id = ${row.id}`)) as unknown as {
        home_project_id: string | null;
      }[];
      await this.approvals.record(tx, {
        homeProjectId: j?.home_project_id ?? null,
        subjectKind: 'milestone',
        subjectId: mid,
        subjectVersion: Number(row.accepted_estimate_version ?? m.estimate_version),
        scope: 'execution',
        decision: 'approved',
        snapshot: milestoneSnapshot({
          milestone_id: mid,
          job_id: row.id,
          estimate_version: m.estimate_version,
          title: m.title,
          agreed_condition: m.agreed_condition,
          agreed_amount_paise: m.agreed_amount_paise,
          due_date: m.due_date,
          evidence_file_ids: files.map((f) => f.file_id),
        }),
        approverUserId: me,
        approverRole: 'homeowner',
        wordingVersion: MILESTONE_CONFIRM_WORDING_VERSION,
        wording: milestoneConfirmWording(m.title),
        same: 'skip',
      });
      await tx.execute(sql`
        UPDATE project_milestones SET status = 'confirmed', confirmed_at = now() WHERE id = ${mid}`);
      const eventId = await this.records.card(
        tx,
        row,
        'homeowner',
        me,
        'milestone_confirmed',
        { milestone_id: mid, milestone_title: m.title },
        { milestone_id: mid },
      );
      await this.records.notify(
        tx,
        row,
        'professional',
        me,
        NTF.milestoneConfirmed(homeownerNameOf(row).name, m.title, row.id, mid),
        `ntf94:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'homeowner' }, 'milestone_confirmed', {
        project_id: row.id,
        milestone_id: mid,
      });
      await this.records.touch(tx, row.id);
      return this.detail(tx, row.id, mid, row, me);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Either side: photo evidence

  /**
   * Links the caller's own `project_evidence` photo to a milestone of this job or a line of the
   * accepted estimate (33/04 PR2.2). Any other file is VALIDATION_FAILED and writes nothing. A
   * confirmed or withdrawn milestone takes no more photos (its confirm hash names its photos).
   */
  async addEvidence(actor: UserActor, id: string, body: AddEvidenceBody): Promise<ProjectEvidence> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, { lock: true });
      this.assertMoving(row);
      screen(body.caption);
      const [file] = (await tx.execute(sql`
        SELECT 1 AS ok FROM files
         WHERE id = ${body.file_id} AND owner_user_id = ${me} AND purpose::text = 'project_evidence'
           AND deleted_at IS NULL`)) as unknown as { ok: number }[];
      if (!file) throw invalid([{ path: '$.file_id', rule: 'file_not_allowed' }]);
      const [used] = (await tx.execute(sql`
        SELECT 1 AS ok FROM project_evidence WHERE file_id = ${body.file_id}`)) as unknown as {
        ok: number;
      }[];
      if (used) throw invalid([{ path: '$.file_id', rule: 'file_in_use' }]);
      if (body.milestone_id) {
        const [m] = (await tx.execute(sql`
          SELECT status FROM project_milestones
           WHERE id = ${body.milestone_id} AND project_id = ${row.id} FOR UPDATE`)) as unknown as {
          status: string;
        }[];
        if (!m) throw invalid([{ path: '$.milestone_id', rule: 'not_in_job' }]);
        if (m.status === 'confirmed' || m.status === 'withdrawn') throw state(m.status);
      } else {
        const [l] = (await tx.execute(sql`
          SELECT 1 AS ok FROM project_estimate_lines
           WHERE project_id = ${row.id} AND version = ${row.accepted_estimate_version}
             AND line_key = ${body.line_key!}`)) as unknown as { ok: number }[];
        if (!l) throw invalid([{ path: '$.line_key', rule: 'not_in_job' }]);
      }
      const [ev] = (await tx.execute(sql`
        INSERT INTO project_evidence (project_id, milestone_id, line_key, file_id, uploaded_by_user_id,
                                      caption)
        VALUES (${row.id}, ${body.milestone_id ?? null}, ${body.line_key ?? null}, ${body.file_id}, ${me},
                ${body.caption ?? null})
        RETURNING id, file_id, milestone_id, line_key, caption,
                  ${sql.raw(isoSql('created_at'))} AS created_at`)) as unknown as ProjectEvidence[];
      await this.records.history(tx, row.id, 'evidence_added', me, {
        evidence_id: ev!.id,
        ...(body.milestone_id ? { milestone_id: body.milestone_id } : {}),
      });
      await this.records.touch(tx, row.id);
      return ev!;
    });
  }

  // -------------------------------------------------------------------------------------------
  // The professional: a reminder of a submitted milestone

  /** `POST /projects/{id}/nudge` with a milestone: a notice, no card; once per milestone a day. */
  async nudge(actor: UserActor, id: string, mid: string): Promise<void> {
    await this.records.assertOn();
    const me = actor.userId;
    await this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.assertMoving(row);
      const m = await this.milestone(tx, row.id, mid, true);
      if (m.status !== 'submitted') throw state('nothing_waiting');
      const limit = await this.records.limit('milestone_nudge_per_day');
      const prefix = `ntf93n:${mid}:%`;
      const [done] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw(isoSql('min(created_at)'))} AS oldest
          FROM notifications
         WHERE event_code = 'NTF-93' AND user_id = ${row.homeowner_user_id}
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
        NTF.milestoneSubmitted(proNameOf(row), m.title, row.id, mid, true),
        `ntf93n:${mid}:${randomUUID()}`,
      );
    });
  }
}
