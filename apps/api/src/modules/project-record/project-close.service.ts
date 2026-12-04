import { Inject, Injectable } from '@nestjs/common';
import {
  projectClosureItems,
  type CloseBlockedItem,
  type CloseProjectBody,
  type ProjectClosure,
} from '@tatva/contracts';
import {
  HANDOVER_ACCEPT_WORDING_VERSION,
  handoverAcceptWording,
  handoverSnapshot,
} from '@tatva/core';
import { loadHandoverRecord, type DbHandle, type HandoverRecord } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { isoSql } from '../discovery/cards';
import { NTF } from '../notifications/catalogue';
import { ApprovalsService } from '../projects/approvals.service';
import { ProjectRecordService } from './project-record.service';
import { homeownerNameOf, type ProjectRow } from './project-record.views';
import { invalid } from './project-milestones.store';

const state = (reason: string) => new ApiError('PROJECT_STATE', { reason });

/** A Drizzle handle or transaction as the shared `SqlRunner` (reads only use `execute`). */
const runOf = (runner: Runner) => runnerOf(runner as unknown as Tx);

interface ApprovalRow {
  id: string;
  approver_name_snapshot: string;
  decided_at: string;
  wording_version: string;
}

/**
 * Scenario 2 W4.03 controlled job closure (PR-3 of 33-PROJECT-RECORD/04). The homeowner accepts
 * handover, which closes the job: only from handover, only when the closure list is complete (every
 * line checked, every snag and issue accepted, every milestone confirmed or withdrawn), and only against
 * the accepted version on her screen. The acceptance is an approvals row (subject_kind handover, scope
 * execution); the job becomes closed with closed_at, a project_closed card and NTF-41 go to the
 * professional, and the conversation is free for a new job. Closed is final. Either side reads the
 * closure list. Staff only read (D-PR-18); Tatva AI never closes or approves.
 */
@Injectable()
export class ProjectCloseService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly records: ProjectRecordService,
    private readonly approvals: ApprovalsService,
    private readonly events: ServerEventsService,
  ) {}

  private async latestPackHash(runner: Runner, projectId: string): Promise<string | null> {
    const [r] = (await runner.execute(sql`
      SELECT content_hash FROM project_exports
       WHERE project_id = ${projectId} AND status = 'ready'
       ORDER BY created_at DESC, id DESC LIMIT 1`)) as unknown as { content_hash: string }[];
    return r?.content_hash ?? null;
  }

  private itemsOf(rec: HandoverRecord) {
    return projectClosureItems({
      status: rec.status,
      accepted_estimate_version: rec.accepted_estimate_version,
      lines: rec.rooms.flatMap((r) => r.lines),
      issues: rec.issues,
      milestones: rec.milestones,
    });
  }

  private async closureOf(runner: Runner, row: ProjectRow): Promise<ProjectClosure> {
    const rec = await loadHandoverRecord(runOf(runner), row.id);
    if (!rec) throw new ApiError('NOT_FOUND');
    const items = this.itemsOf(rec);
    const missing = items.filter((i) => !i.done).length;
    const notDone = rec.rooms.flatMap((r) => r.lines).filter((l) => l.result === 'not_done').length;
    const [a] = (await runner.execute(sql`
      SELECT id, approver_name_snapshot, ${sql.raw(isoSql('decided_at'))} AS decided_at, wording_version
        FROM approvals
       WHERE subject_kind = 'handover' AND subject_id = ${row.id} AND decision = 'approved'
       ORDER BY decided_at DESC, id DESC LIMIT 1`)) as unknown as ApprovalRow[];
    return {
      project_id: row.id,
      status: rec.status,
      ready: rec.status === 'handover' && missing === 0,
      items,
      missing_count: missing,
      not_done_count: notDone,
      accepted_estimate_version: rec.accepted_estimate_version,
      latest_pack_hash: await this.latestPackHash(runner, row.id),
      closed_at: rec.closed_at,
      approval: a
        ? {
            id: a.id,
            approver_name: a.approver_name_snapshot,
            decided_at: a.decided_at,
            wording_version: a.wording_version,
          }
        : null,
      wording_version: HANDOVER_ACCEPT_WORDING_VERSION,
      wording: handoverAcceptWording(rec.title, rec.professional_name, notDone),
      no_money_line: rec.no_money_line,
    };
  }

  /** `GET /projects/{id}/closure`: either side, in any state. */
  async closure(actor: UserActor, id: string): Promise<ProjectClosure> {
    await this.records.assertOn();
    const { row } = await this.records.project(this.db.db, actor, id);
    return this.closureOf(this.db.db, row);
  }

  /**
   * `POST /projects/{id}/close`: the homeowner only (the professional reads NOT_FOUND, as on her other
   * seat routes). Locks the job row and reads the closure list inside the transaction, so a snag added
   * or reopened in parallel (which also locks the row) makes this answer close_blocked. A repeat on a
   * closed job answers the closure and writes nothing (a retry after a lost answer).
   */
  async close(actor: UserActor, id: string, body: CloseProjectBody): Promise<ProjectClosure> {
    await this.records.assertOn();
    const me = actor.userId;
    return this.db.db.transaction(async (tx) => {
      const { row } = await this.records.project(tx, actor, id, { seat: 'homeowner', lock: true });
      if (row.status === 'closed') return this.closureOf(tx, row);
      this.records.assertLive(row);
      // An active job is answered with its closure list (handover not requested yet); proposed and
      // cancelled jobs are a plain state error.
      if (row.status !== 'active' && row.status !== 'handover') throw state(row.status);
      if (body.wording_version !== HANDOVER_ACCEPT_WORDING_VERSION) {
        throw invalid([{ path: '$.wording_version', rule: 'wording_changed' }]);
      }
      const rec = await loadHandoverRecord(runOf(tx), row.id);
      if (!rec) throw new ApiError('NOT_FOUND');
      if (
        rec.accepted_estimate_version !== null &&
        body.accepted_estimate_version !== rec.accepted_estimate_version
      ) {
        throw new ApiError('ESTIMATE_STALE', { reason: 'newer_version' });
      }
      const items = this.itemsOf(rec);
      const missing: CloseBlockedItem[] = items
        .filter((i) => !i.done)
        .map((i) => ({ kind: i.kind, id: i.id, status: i.status }));
      if (missing.length > 0) {
        throw new ApiError('PROJECT_STATE', { reason: 'close_blocked', items: missing });
      }
      this.records.assertStatus(row, 'close');
      const pack = await this.latestPackHash(tx, row.id);
      if (body.pack_content_hash !== undefined && body.pack_content_hash !== pack) {
        throw new ApiError('ESTIMATE_STALE', { reason: 'pack_changed' });
      }
      const lines = rec.rooms.flatMap((r) => r.lines);
      const notDone = lines.filter((l) => l.result === 'not_done').length;
      const version = Number(rec.accepted_estimate_version);
      const [j] = (await tx.execute(sql`
        SELECT home_project_id FROM projects WHERE id = ${row.id}`)) as unknown as {
        home_project_id: string | null;
      }[];
      const approvalId = await this.approvals.record(tx, {
        homeProjectId: j?.home_project_id ?? null,
        subjectKind: 'handover',
        subjectId: row.id,
        subjectVersion: version,
        scope: 'execution',
        decision: 'approved',
        snapshot: handoverSnapshot({
          job_id: row.id,
          estimate_version: version,
          lines,
          issues: rec.issues,
          milestones: rec.milestones,
          pack_content_hash: body.pack_content_hash ?? null,
        }),
        approverUserId: me,
        approverRole: 'homeowner',
        wordingVersion: HANDOVER_ACCEPT_WORDING_VERSION,
        wording: handoverAcceptWording(rec.title, rec.professional_name, notDone),
        pins: body.pack_content_hash ? { pack_content_hash: body.pack_content_hash } : {},
        same: 'conflict',
      });
      if (!approvalId) throw new ApiError('APPROVAL_CONFLICT');
      // Every child write is done; the status flips last (0123 freezes the job's records from here).
      await tx.execute(sql`
        UPDATE projects SET status = 'closed', closed_at = now(), updated_at = now() WHERE id = ${row.id}`);
      const eventId = await this.records.card(
        tx,
        row,
        'homeowner',
        me,
        'project_closed',
        { version },
        { approval_id: approvalId, from: 'handover', to: 'closed', version, not_done: notDone },
      );
      await this.records.notify(
        tx,
        row,
        'professional',
        me,
        NTF.projectClosed(homeownerNameOf(row).name, row.title, row.id),
        `ntf41:${eventId}`,
      );
      await this.events.write(tx, { userId: me, role: 'homeowner' }, 'project_closed', {
        project_id: row.id,
        approval_id: approvalId,
      });
      return this.closureOf(tx, row);
    });
  }
}
