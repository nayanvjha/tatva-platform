import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Approval, ApprovalCreate, ApprovalList } from '@tatva/contracts';
import {
  canonicalJson,
  DESIGN_APPROVAL_WORDING_VERSION,
  designApprovalWording,
  versionSnapshot,
  type ApprovalDecision,
  type ApprovalScope,
  type ApprovalSubjectKind,
  type ApproverRole,
} from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { projectAccess } from './project-access';

type Runner = Pick<Tx, 'execute'>;

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/** SHA-256 of the canonical JSON of what was approved (`@tatva/core` builds the snapshot). */
export const approvalHash = (snapshot: unknown) =>
  createHash('sha256').update(canonicalJson(snapshot)).digest('hex');

export interface RecordApproval {
  homeProjectId: string | null;
  subjectKind: ApprovalSubjectKind;
  subjectId: string;
  subjectVersion: number;
  subjectRefId?: string | null;
  scope: ApprovalScope;
  /** A new decision; `superseded` rows are written by `record` itself. */
  decision: Exclude<ApprovalDecision, 'superseded'>;
  snapshot: unknown;
  approverUserId: string;
  approverRole: ApproverRole;
  wordingVersion: string;
  wording?: string;
  pins?: Record<string, unknown>;
  /**
   * What a decision that changes nothing does: `skip` (the four flows, whose own write is already a
   * no-op: approving the version that is approved, withdrawing nothing) or `conflict` (the generic
   * route: 409 APPROVAL_CONFLICT).
   */
  same: 'skip' | 'conflict';
}

interface ChainRow {
  id: string;
  decision: ApprovalDecision;
  subject_version: number;
  subject_ref_id: string | null;
  content_hash: string;
  wording_version: string;
  approver_user_id: string;
}

interface ApprovalRow {
  id: string;
  home_project_id: string | null;
  subject_kind: ApprovalSubjectKind;
  subject_id: string;
  subject_version: number;
  scope: ApprovalScope;
  decision: ApprovalDecision;
  approver_name_snapshot: string;
  approver_role: ApproverRole;
  wording_version: string;
  content_hash: string;
  supersedes_id: string | null;
  backfilled: boolean;
  decided_at: string | Date;
}

/**
 * Scenario 2 W0.04: the one writer and reader of `approvals` (migration 0093). Each approval flow
 * calls `record` inside its own transaction, after its own write: estimate accept and decline
 * (ProjectRecordService), plan quote accept and withdraw (PlanQuotesService), execution approve and
 * withdraw (SiteVisitsService), redesign approve and withdraw (RedesignApprovalService). Only a
 * person reaches it: no module under `modules/ai`, `modules/workspace` or the design orchestrator
 * imports this file (a guard test checks).
 *
 * Each subject, scope and approver role is one chain: every new decision points at the previous
 * one (`supersedes_id`). An advisory lock on the subject and scope serialises writers; the unique
 * indexes back it up, and a writer that loses answers 409 APPROVAL_CONFLICT. A new approval of a
 * different version first writes a `superseded` row for the approval it replaces, so both stay.
 * Every row is audited (`approval.record`) in the same transaction.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
    private readonly features: FeatureFlagsService,
  ) {}

  /** The newest row of the chain (one no other row supersedes), or null. */
  private async head(
    tx: Runner,
    kind: ApprovalSubjectKind,
    subjectId: string,
    scope: ApprovalScope,
    role: ApproverRole,
  ): Promise<ChainRow | null> {
    const [row] = (await tx.execute(sql`
      SELECT a.id, a.decision, a.subject_version, a.subject_ref_id, a.content_hash, a.wording_version,
             a.approver_user_id
        FROM approvals a
       WHERE a.subject_kind = ${kind} AND a.subject_id = ${subjectId} AND a.scope = ${scope}
         AND a.approver_role = ${role}
         AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
       ORDER BY a.decided_at DESC, a.id DESC
       LIMIT 1`)) as unknown as ChainRow[];
    return row ? { ...row, subject_version: Number(row.subject_version) } : null;
  }

  /** The live approval of a chain (its head, when that head approves), or null. */
  async live(
    tx: Runner,
    kind: ApprovalSubjectKind,
    subjectId: string,
    scope: ApprovalScope,
    role: ApproverRole,
  ): Promise<ChainRow | null> {
    const head = await this.head(tx, kind, subjectId, scope, role);
    return head?.decision === 'approved' ? head : null;
  }

  private async insert(
    tx: Runner,
    r: {
      homeProjectId: string | null;
      kind: ApprovalSubjectKind;
      subjectId: string;
      version: number;
      refId: string | null;
      scope: ApprovalScope;
      decision: ApprovalDecision;
      approver: string;
      role: ApproverRole;
      name: string;
      wordingVersion: string;
      wording: string;
      hash: string;
      pins: Record<string, unknown>;
      supersedes: string | null;
    },
  ): Promise<string> {
    try {
      const [row] = (await tx.execute(sql`
        INSERT INTO approvals (home_project_id, subject_kind, subject_id, subject_version, subject_ref_id,
                               scope, decision, approver_user_id, approver_role, approver_name_snapshot,
                               wording_version, wording, content_hash, pins, supersedes_id, decided_at)
        VALUES (${r.homeProjectId}, ${r.kind}, ${r.subjectId}, ${r.version}, ${r.refId}, ${r.scope},
                ${r.decision}, ${r.approver}, ${r.role}, ${r.name}, ${r.wordingVersion},
                ${r.wording.slice(0, 600)}, ${r.hash}, ${JSON.stringify(r.pins)}::jsonb, ${r.supersedes},
                clock_timestamp())
        RETURNING id`)) as unknown as { id: string }[];
      return row!.id;
    } catch (err) {
      // A second writer that read the same chain head (the advisory lock makes this rare).
      if (/approvals_(first|supersedes)_uq/.test(String((err as { message?: string }).message)))
        throw new ApiError('APPROVAL_CONFLICT');
      throw err;
    }
  }

  /**
   * Writes the decision (and, for a new version's approval, the `superseded` row of the one it
   * replaces). Returns the decision row's id, or null when `same: 'skip'` found nothing to change.
   */
  async record(tx: Runner, input: RecordApproval): Promise<string | null> {
    await tx.execute(sql`
      SELECT pg_advisory_xact_lock(hashtext(${`approval:${input.subjectKind}:${input.subjectId}:${input.scope}`}))`);
    const head = await this.head(
      tx,
      input.subjectKind,
      input.subjectId,
      input.scope,
      input.approverRole,
    );
    const nothing =
      input.decision === 'approved'
        ? head?.decision === 'approved' && head.subject_version === input.subjectVersion
        : head?.decision !== 'approved' && input.decision === 'withdrawn';
    if (nothing) {
      if (input.same === 'conflict') throw new ApiError('APPROVAL_CONFLICT');
      return null;
    }
    const [u] = (await tx.execute(sql`
      SELECT name FROM users WHERE id = ${input.approverUserId}`)) as unknown as {
      name: string | null;
    }[];
    const name = (u?.name?.trim() || 'Tatva member').slice(0, 120);
    const base = {
      homeProjectId: input.homeProjectId,
      kind: input.subjectKind,
      subjectId: input.subjectId,
      scope: input.scope,
      approver: input.approverUserId,
      role: input.approverRole,
      name,
    };
    let supersedes = head?.id ?? null;
    if (input.decision === 'approved' && head?.decision === 'approved') {
      // The approval it replaces stays, marked superseded by this one.
      supersedes = await this.insert(tx, {
        ...base,
        version: head.subject_version,
        refId: head.subject_ref_id,
        decision: 'superseded',
        wordingVersion: head.wording_version,
        wording: '',
        hash: head.content_hash,
        pins: {},
        supersedes: head.id,
      });
    }
    const id = await this.insert(tx, {
      ...base,
      version: input.subjectVersion,
      refId: input.subjectRefId ?? null,
      decision: input.decision,
      wordingVersion: input.wordingVersion,
      wording: input.wording ?? '',
      hash: approvalHash(input.snapshot),
      pins: input.pins ?? {},
      supersedes,
    });
    await this.audit.write(tx as Tx, {
      actor: { actorType: 'user', actorId: input.approverUserId },
      action: 'approval.record',
      entityType: 'approval',
      entityId: id,
      after: {
        subject_kind: input.subjectKind,
        subject_id: input.subjectId,
        version: input.subjectVersion,
        scope: input.scope,
        decision: input.decision,
        role: input.approverRole,
        superseded: supersedes !== (head?.id ?? null),
      },
    });
    return id;
  }

  private toApproval(r: ApprovalRow): Approval {
    return {
      id: r.id,
      home_project_id: r.home_project_id,
      subject_kind: r.subject_kind,
      subject_id: r.subject_id,
      subject_version: Number(r.subject_version),
      scope: r.scope,
      decision: r.decision,
      approver_name: r.approver_name_snapshot,
      approver_role: r.approver_role,
      wording_version: r.wording_version,
      content_hash: r.content_hash,
      supersedes_id: r.supersedes_id,
      backfilled: r.backfilled,
      decided_at: iso(r.decided_at),
    };
  }

  private async assertOn() {
    if (!(await this.features.isOn('project_spine'))) throw new ApiError('FEATURE_OFF');
  }

  /** `GET /home-projects/:id/approvals`: the project's history, newest first, for its members. */
  async list(actor: UserActor, projectId: string): Promise<ApprovalList> {
    await this.assertOn();
    await projectAccess(this.handle.db, actor.userId, projectId, 'view');
    const rows = (await this.handle.db.execute(sql`
      SELECT id, home_project_id, subject_kind, subject_id, subject_version, scope, decision,
             approver_name_snapshot, approver_role, wording_version, content_hash, supersedes_id,
             backfilled, decided_at
        FROM approvals
       WHERE home_project_id = ${projectId}
       ORDER BY decided_at DESC, id DESC
       LIMIT 200`)) as unknown as ApprovalRow[];
    return { data: rows.map((r) => this.toApproval(r)) };
  }

  /**
   * `POST /home-projects/:id/approvals`: the owner (as homeowner) or the project's professional
   * approves or rejects a plan or studio design version filed under the project. Anyone else, and a
   * subject outside the project, is 404. The version must be the current one (409 APPROVAL_STALE);
   * a second live approval by the same role is 409 APPROVAL_CONFLICT.
   */
  async create(actor: UserActor, projectId: string, body: ApprovalCreate): Promise<Approval> {
    await this.assertOn();
    if (body.wording_version !== DESIGN_APPROVAL_WORDING_VERSION)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'wording_version', rule: 'unknown' }],
      });
    const me = actor.userId;
    return this.handle.db.transaction(async (tx) => {
      const head = await projectAccess(tx, me, projectId, 'view', { lock: true });
      const role: ApproverRole | null =
        head.role === 'owner' ? 'homeowner' : head.role === 'professional' ? 'professional' : null;
      if (!role) throw new ApiError('PROJECT_NOT_FOUND');
      const [subject] = (await tx.execute(
        body.subject_kind === 'plan_version'
          ? sql`
            SELECT id, title, current_version FROM home_plans
             WHERE id = ${body.subject_id} AND project_id = ${projectId} AND deleted_at IS NULL
             FOR UPDATE`
          : sql`
            SELECT id, title, current_version FROM design_projects
             WHERE id = ${body.subject_id} AND home_project_id = ${projectId} AND deleted_at IS NULL
             FOR UPDATE`,
      )) as unknown as { id: string; title: string; current_version: number }[];
      if (!subject) throw new ApiError('NOT_FOUND');
      if (Number(subject.current_version) !== body.version)
        throw new ApiError('APPROVAL_STALE', { current_version: Number(subject.current_version) });
      const id = await this.record(tx, {
        homeProjectId: projectId,
        subjectKind: body.subject_kind,
        subjectId: subject.id,
        subjectVersion: body.version,
        scope: 'design',
        decision: body.decision,
        snapshot: versionSnapshot({
          kind: body.subject_kind,
          subject_id: subject.id,
          version: body.version,
        }),
        approverUserId: me,
        approverRole: role,
        wordingVersion: body.wording_version,
        wording: designApprovalWording(subject.title, body.version),
        same: 'conflict',
      });
      const [row] = (await tx.execute(sql`
        SELECT id, home_project_id, subject_kind, subject_id, subject_version, scope, decision,
               approver_name_snapshot, approver_role, wording_version, content_hash, supersedes_id,
               backfilled, decided_at
          FROM approvals WHERE id = ${id}`)) as unknown as ApprovalRow[];
      return this.toApproval(row!);
    });
  }
}
