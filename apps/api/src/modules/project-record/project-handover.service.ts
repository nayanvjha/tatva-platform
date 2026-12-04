import { Inject, Injectable } from '@nestjs/common';
import {
  handoverPackFileName,
  type CheckHandoverLineBody,
  type HandoverBlockingItem,
  type HandoverLine,
  type HandoverSummary,
  type ProjectExport,
  type RequestHandoverBody,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import { loadHandoverRecord, type DbHandle } from '@tatva/db';
import {
  PROJECT_EXPORT_ATTEMPTS,
  PROJECT_EXPORT_JOB,
  type ProjectExportData,
  type Storage,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { isoSql } from '../discovery/cards';
import { NTF } from '../notifications/catalogue';
import { DAY_S, ProjectRecordService } from './project-record.service';
import { proNameOf, type ProjectRow } from './project-record.views';

const state = (reason: string) => new ApiError('PROJECT_STATE', { reason });

function screen(...texts: (string | null | undefined)[]) {
  for (const t of texts) if (t && screenText(t) !== null) throw new ApiError('BLOCKED_TEXT');
}

/** The pack's signed link lives five minutes, as file links do. */
const LINK_TTL_S = 300;

interface ExportRow {
  id: string;
  project_id: string;
  requested_by_user_id: string | null;
  status: ProjectExport['status'];
  stage: ProjectExport['stage'];
  progress_done: number;
  progress_total: number;
  page_count: number | null;
  byte_size: number | null;
  file_id: string | null;
  content_hash: string | null;
  error_code: ProjectExport['error_code'];
  storage_key: string | null;
  created_at: string;
  updated_at: string;
}

const EXPORT_COLUMNS = sql.raw(`
  e.id, e.project_id, e.requested_by_user_id, e.status, e.stage, e.progress_done, e.progress_total,
  e.page_count, e.byte_size, e.file_id, e.content_hash, e.error_code, f.storage_key,
  ${isoSql('e.created_at')} AS created_at, ${isoSql('e.updated_at')} AS updated_at`);

/** A Drizzle handle or transaction as the shared `SqlRunner` (reads only use `execute`). */
const runOf = (runner: Runner) => runnerOf(runner as unknown as Tx);

/**
 * Scenario 2 W4.02 structured handover (PR-3 of 33-PROJECT-RECORD/04). The professional asks for
 * handover of an active job once every snag and issue is accepted and an estimate is agreed (D-PR-13);
 * each line of the accepted version becomes a handover line the professional checks. Either side reads
 * the summary (outstanding items worked out on read) and asks for the handover pack PDF, which the
 * worker renders on the exports queue. The homeowner adding a snag (ProjectIssuesService) or the
 * professional withdrawing returns the job to active. Closing is W4.03. Staff only read; Tatva AI never
 * requests, checks or accepts. Every write locks the project row and writes its history row.
 */
@Injectable()
export class ProjectHandoverService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly records: ProjectRecordService,
    private readonly events: ServerEventsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Reads

  private async exportRow(runner: Runner, projectId: string, exportId?: string) {
    const rows = (await runner.execute(sql`
      SELECT ${EXPORT_COLUMNS}
        FROM project_exports e
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
       WHERE e.project_id = ${projectId} ${exportId ? sql`AND e.id = ${exportId}` : sql``}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 1`)) as unknown as ExportRow[];
    return rows[0] ?? null;
  }

  private async exportView(r: ExportRow, row: ProjectRow, me: string): Promise<ProjectExport> {
    let url: string | null = null;
    let expires: string | null = null;
    // Only the job's two people reach this (the caller passed `records.project`); a file erased with
    // its requester's account is not downloadable.
    if (r.status === 'ready' && r.storage_key) {
      const signed = await this.storage.signedRead(r.storage_key, 'application/pdf', LINK_TTL_S);
      url = signed.url;
      expires = signed.expiresAt.toISOString();
    }
    return {
      id: r.id,
      project_id: r.project_id,
      status: r.status,
      stage: r.stage,
      progress_done: Number(r.progress_done),
      progress_total: Number(r.progress_total),
      page_count: r.page_count === null ? null : Number(r.page_count),
      byte_size: r.byte_size === null ? null : Number(r.byte_size),
      file_id: r.status === 'ready' && r.storage_key ? r.file_id : null,
      content_hash: r.content_hash,
      error_code: r.error_code,
      file_name: handoverPackFileName(row.title),
      url,
      url_expires_at: expires,
      mine: r.requested_by_user_id === me,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  private async summaryOf(runner: Runner, row: ProjectRow, me: string): Promise<HandoverSummary> {
    const rec = await loadHandoverRecord(runOf(runner), row.id);
    if (!rec) throw new ApiError('NOT_FOUND');
    const {
      conversation_id: _c,
      homeowner_user_id: _h,
      pro_user_id: _p,
      accepted_at: _a,
      closed_at: _x,
      ...summary
    } = rec;
    const latest = await this.exportRow(runner, row.id);
    return { ...summary, latest_export: latest ? await this.exportView(latest, row, me) : null };
  }

  /** `GET /projects/{id}/handover`: either side, in active ("not requested"), handover or closed. */
  async summary(actor: UserActor, id: string): Promise<HandoverSummary> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    if (row.status !== 'active' && row.status !== 'handover' && row.status !== 'closed') {
      throw state(row.status);
    }
    return this.summaryOf(this.db.db, row, actor.userId);
  }

  // -------------------------------------------------------------------------------------------
  // The professional: request, withdraw, check lines

  /**
   * What stops a request on an active job: no agreed estimate, a sent change nobody can answer during
   * handover, and every snag or issue not accepted (D-PR-13, D-S2-4203). Read under the project lock.
   */
  private async blocking(tx: Tx, row: ProjectRow): Promise<HandoverBlockingItem[]> {
    const out: HandoverBlockingItem[] = [];
    if (row.accepted_estimate_version === null) {
      out.push({ reason: 'no_accepted_estimate', ref_id: null, title: null, status: null });
    }
    const [sent] = (await tx.execute(sql`
      SELECT version FROM project_estimates
       WHERE project_id = ${row.id} AND status = 'sent' LIMIT 1`)) as unknown as {
      version: number;
    }[];
    if (sent) out.push({ reason: 'change_waiting', ref_id: null, title: null, status: 'sent' });
    // Ids and states only: an error's details never carry text a member wrote (08 section 1.8); the
    // screen already holds the snag list.
    const open = (await tx.execute(sql`
      SELECT id, status FROM project_issues
       WHERE project_id = ${row.id} AND status <> 'accepted'
       ORDER BY created_at, id`)) as unknown as { id: string; status: string }[];
    for (const i of open)
      out.push({ reason: 'open_issue', ref_id: i.id, title: null, status: i.status });
    return out;
  }

  async request(actor: UserActor, id: string, body: RequestHandoverBody): Promise<HandoverSummary> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.records.assertLive(row);
      if (row.status !== 'active') throw state(row.status);
      const blocking = await this.blocking(tx, row);
      if (blocking.length > 0) {
        throw new ApiError('PROJECT_STATE', { reason: 'not_ready', blocking });
      }
      const note = body.handover_note?.trim() || null;
      screen(note);
      const version = Number(row.accepted_estimate_version);
      // A re-request keeps the results of lines still in the accepted version, adds new lines and
      // drops lines no longer agreed (D-S2-4204).
      await tx.execute(sql`
        DELETE FROM project_handover_lines h
         WHERE h.project_id = ${row.id}
           AND NOT EXISTS (SELECT 1 FROM project_estimate_lines l
                            WHERE l.project_id = h.project_id AND l.version = ${version}
                              AND l.line_key = h.line_key)`);
      await tx.execute(sql`
        UPDATE project_handover_lines SET estimate_version = ${version}
         WHERE project_id = ${row.id} AND estimate_version <> ${version}`);
      await tx.execute(sql`
        INSERT INTO project_handover_lines (project_id, line_key, estimate_version)
        SELECT project_id, line_key, version FROM project_estimate_lines
         WHERE project_id = ${row.id} AND version = ${version}
        ON CONFLICT (project_id, line_key) DO NOTHING`);
      await tx.execute(sql`
        UPDATE projects SET status = 'handover', handover_requested_at = now(), handover_note = ${note}
         WHERE id = ${row.id}`);
      const [n] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM project_handover_lines WHERE project_id = ${row.id}`)) as unknown as {
        n: number;
      }[];
      const eventId = await this.records.card(
        tx,
        row,
        side,
        me,
        'handover_requested',
        {},
        { from: 'active', to: 'handover', version, line_count: Number(n?.n ?? 0) },
      );
      await this.records.notify(
        tx,
        row,
        'homeowner',
        me,
        NTF.handoverRequested(proNameOf(row), row.title, row.id),
        `ntf99:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'professional' }, 'handover_requested', {
        project_id: row.id,
      });
      return this.summaryOf(tx, row, me);
    });
  }

  async withdraw(actor: UserActor, id: string): Promise<HandoverSummary> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.records.assertLive(row);
      if (row.status !== 'handover') throw state(row.status);
      await tx.execute(sql`UPDATE projects SET status = 'active' WHERE id = ${row.id}`);
      await this.records.card(
        tx,
        row,
        side,
        me,
        'handover_withdrawn',
        {},
        { from: 'handover', to: 'active' },
      );
      await this.events.write(tx, { userId: me, role: 'professional' }, 'handover_withdrawn', {
        project_id: row.id,
      });
      return this.summaryOf(tx, row, me);
    });
  }

  async checkLine(
    actor: UserActor,
    id: string,
    lineKey: string,
    body: CheckHandoverLineBody,
  ): Promise<HandoverLine> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, {
        seat: 'professional',
        lock: true,
      });
      this.records.assertLive(row);
      if (row.status !== 'handover') throw state(row.status);
      const note = body.note?.trim() || null;
      screen(note);
      const [old] = (await tx.execute(sql`
        SELECT result FROM project_handover_lines
         WHERE project_id = ${row.id} AND line_key = ${lineKey}
         FOR UPDATE`)) as unknown as { result: string | null }[];
      if (!old) throw new ApiError('NOT_FOUND');
      await tx.execute(sql`
        UPDATE project_handover_lines SET result = ${body.result}, note = ${note}, checked_at = now()
         WHERE project_id = ${row.id} AND line_key = ${lineKey}`);
      await this.records.history(tx, row.id, 'handover_line_checked', me, {
        line_key: lineKey,
        from: old.result,
        to: body.result,
      });
      await this.records.touch(tx, row.id);
      const rec = await loadHandoverRecord(runOf(tx), row.id);
      const line = rec?.rooms.flatMap((r) => r.lines).find((l) => l.line_key === lineKey);
      if (!line) throw new ApiError('NOT_FOUND');
      return line;
    });
  }

  // -------------------------------------------------------------------------------------------
  // The handover pack (either side)

  /**
   * `POST /projects/{id}/exports`: in handover or closed only. An active export is returned again;
   * otherwise a new row is queued after the per-job daily limit is checked. Not refused for a block or
   * an erased member: the pack is each person's record of the job (D-S2-4206).
   */
  async createExport(actor: UserActor, id: string): Promise<ProjectExport> {
    await this.records.assertOn();
    const me = actor.userId;
    const made = await this.db.db.transaction(async (tx) => {
      const { row, side } = await this.records.project(tx, actor, id, { lock: true });
      if (row.status !== 'handover' && row.status !== 'closed') throw state(row.status);
      const active = await this.exportRow(tx, row.id);
      if (active && (active.status === 'queued' || active.status === 'rendering')) {
        return { row, id: active.id, fresh: false };
      }
      const limit = await this.records.limit('project_export_per_day');
      const [made] = (await tx.execute(sql`
        SELECT count(*)::int AS n, ${sql.raw(isoSql('min(created_at)'))} AS oldest FROM project_exports
         WHERE project_id = ${row.id} AND created_at > now() - interval '1 day'`)) as unknown as {
        n: number;
        oldest: string | null;
      }[];
      if (Number(made?.n ?? 0) >= limit) {
        throw this.records.rateLimited(made?.oldest ?? null, DAY_S);
      }
      const [created] = (await tx.execute(sql`
        INSERT INTO project_exports (project_id, requested_by_user_id)
        VALUES (${row.id}, ${me}) RETURNING id`)) as unknown as { id: string }[];
      await this.events.write(tx, { userId: me, role: side }, 'project_export_requested', {
        project_id: row.id,
        export_id: created!.id,
      });
      return { row, id: created!.id, fresh: true };
    });
    if (made.fresh) {
      const data: ProjectExportData = { export_id: made.id };
      await this.jobs.add(PROJECT_EXPORT_JOB, data, {
        jobId: `pe-${made.id}`,
        attempts: PROJECT_EXPORT_ATTEMPTS,
        backoff: { type: 'exponential', delay: 5_000 },
      });
    }
    const r = await this.exportRow(this.db.db, made.row.id, made.id);
    return this.exportView(r!, made.row, me);
  }

  /** `GET /projects/{id}/exports/{exportId}`: either side; strangers and other jobs' exports 404. */
  async getExport(actor: UserActor, id: string, exportId: string): Promise<ProjectExport> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    const r = await this.exportRow(this.db.db, row.id, exportId);
    if (!r) throw new ApiError('NOT_FOUND');
    return this.exportView(r, row, actor.userId);
  }
}
