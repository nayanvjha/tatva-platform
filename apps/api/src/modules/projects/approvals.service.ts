import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type Approval,
  type ApprovalCreate,
  type ApprovalList,
  type DesignApprovalScope,
} from '@tatva/contracts';
import {
  canonicalJson,
  DESIGN_APPROVAL_WORDING_VERSION,
  DESIGN_SCOPE_APPROVAL_WORDING_VERSION,
  designApprovalWording,
  designScopeApprovalWording,
  SAMPLE_APPROVAL_WORDING_VERSION,
  sampleApprovalWording,
  sampleSnapshot,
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
import { DB, EXPORT_JOBS } from '../../infra/infra.module';
import { DRAWING_ISSUE_JOB, type DrawingIssueData } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { reviewerRecord } from '../plan-reviews/eligibility';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SettingsService } from '../settings/settings.service';
import { SETTING } from '../settings/keys';
import { projectAccess } from './project-access';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { lineFacts, lineHash } from '../plans/spec-line-hash';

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
  /**
   * Who acted, when not the approver: an execution withdrawal voids the other party's approval too,
   * so that party's chain gets a row in their own name, audited as the person who withdrew.
   */
  actorUserId?: string;
  wordingVersion: string;
  wording?: string;
  pins?: Record<string, unknown>;
  /** AI3-10: a professional's design approval scope, the credential read, the records read. */
  designScope?: DesignApprovalScope | null;
  credentialRef?: string | null;
  validationRecordIds?: readonly string[];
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
  design_scope: DesignApprovalScope | null;
  credential_ref: string | null;
  validation_record_ids: string[] | null;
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
    @Inject(EXPORT_JOBS) private readonly exportJobs: Queue,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * The chain's newest rows, newest first (the chain is linear: each row supersedes the previous
   * one). `head` is the newest; `standing` is the approval still in force: the newest `approved`
   * row with only rejections after it (a withdrawal or a supersession ends it).
   */
  private async chain(
    tx: Runner,
    kind: ApprovalSubjectKind,
    subjectId: string,
    scope: ApprovalScope,
    role: ApproverRole,
  ): Promise<{ head: ChainRow | null; standing: ChainRow | null }> {
    const rows = (
      (await tx.execute(sql`
        SELECT a.id, a.decision, a.subject_version, a.subject_ref_id, a.content_hash, a.wording_version,
               a.approver_user_id, a.design_scope, a.credential_ref, a.validation_record_ids
          FROM approvals a
         WHERE a.subject_kind = ${kind} AND a.subject_id = ${subjectId} AND a.scope = ${scope}
           AND a.approver_role = ${role}
         ORDER BY a.decided_at DESC, a.id DESC
         LIMIT 100`)) as unknown as ChainRow[]
    ).map((r) => ({ ...r, subject_version: Number(r.subject_version) }));
    let standing: ChainRow | null = null;
    for (const r of rows) {
      if (r.decision === 'rejected') continue;
      if (r.decision === 'approved') standing = r;
      break;
    }
    return { head: rows[0] ?? null, standing };
  }

  /** The approval of a chain still in force, or null. */
  async live(
    tx: Runner,
    kind: ApprovalSubjectKind,
    subjectId: string,
    scope: ApprovalScope,
    role: ApproverRole,
  ): Promise<ChainRow | null> {
    return (await this.chain(tx, kind, subjectId, scope, role)).standing;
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
      designScope?: DesignApprovalScope | null;
      credentialRef?: string | null;
      validationRecordIds?: readonly string[] | null;
    },
  ): Promise<string> {
    try {
      const [row] = (await tx.execute(sql`
        INSERT INTO approvals (home_project_id, subject_kind, subject_id, subject_version, subject_ref_id,
                               scope, decision, approver_user_id, approver_role, approver_name_snapshot,
                               wording_version, wording, content_hash, pins, supersedes_id, decided_at,
                               design_scope, credential_ref, validation_record_ids)
        VALUES (${r.homeProjectId}, ${r.kind}, ${r.subjectId}, ${r.version}, ${r.refId}, ${r.scope},
                ${r.decision}, ${r.approver}, ${r.role}, ${r.name}, ${r.wordingVersion},
                ${r.wording.slice(0, 600)}, ${r.hash}, ${JSON.stringify(r.pins)}::jsonb, ${r.supersedes},
                clock_timestamp(), ${r.designScope ?? null}, ${r.credentialRef ?? null},
                ${`{${(r.validationRecordIds ?? []).join(',')}}`}::uuid[])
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
    const { head, standing } = await this.chain(
      tx,
      input.subjectKind,
      input.subjectId,
      input.scope,
      input.approverRole,
    );
    // AI3-10: approving the same version again with another scope is a new decision.
    const nothing =
      input.decision === 'approved'
        ? standing !== null &&
          standing.subject_version === input.subjectVersion &&
          (standing.design_scope ?? null) === (input.designScope ?? null)
        : input.decision === 'withdrawn' && standing === null;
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
    if (input.decision === 'approved' && standing) {
      // The approval it replaces stays, marked superseded by this one (after any rejections).
      supersedes = await this.insert(tx, {
        ...base,
        version: standing.subject_version,
        refId: standing.subject_ref_id,
        decision: 'superseded',
        wordingVersion: standing.wording_version,
        wording: '',
        hash: standing.content_hash,
        pins: {},
        supersedes,
        designScope: standing.design_scope,
        credentialRef: standing.credential_ref,
        validationRecordIds: standing.validation_record_ids,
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
      designScope: input.designScope ?? null,
      credentialRef: input.credentialRef ?? null,
      validationRecordIds: input.validationRecordIds ?? [],
    });
    await this.audit.write(tx as Tx, {
      actor: { actorType: 'user', actorId: input.actorUserId ?? input.approverUserId },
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
        ...(input.designScope ? { design_scope: input.designScope } : {}),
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
   * AI3-10: the body of a scoped professional approval, before any read. 404 while
   * `features.validation_records` is off; 400 for a scope on anything but a studio design version,
   * for record ids without a scope, and for any wording version but `design-scope-approve-v1`.
   */
  private async assertScopedBody(body: ApprovalCreate) {
    await this.features.assertOn('validation_records');
    const bad = (field: string, rule: string) =>
      new ApiError('VALIDATION_FAILED', { fields: [{ field, rule }] });
    if (body.design_scope === undefined) throw bad('design_scope', 'required');
    if (body.subject_kind !== 'design_version') throw bad('subject_kind', 'design_version_only');
    if (body.wording_version !== DESIGN_SCOPE_APPROVAL_WORDING_VERSION)
      throw bad('wording_version', 'unknown');
  }

  /**
   * AI3-10: who may make a scoped approval and what it carries. Only the project's professional,
   * verified, not suspended and active (403 otherwise; a homeowner's scope is 400). `structural` and
   * `construction` also need `validation.production_approvers` (403 while `nobody`, the seed) and
   * at least one validation record. Every record id must be a check of this room design at this
   * version (400 otherwise). The credential is read from the staff-checked profile, never typed.
   */
  private async scopedApproval(
    tx: Runner,
    userId: string,
    role: ApproverRole,
    subjectId: string,
    body: ApprovalCreate,
  ): Promise<{
    designScope: DesignApprovalScope;
    credentialRef: string;
    validationRecordIds: string[];
  }> {
    const designScope = body.design_scope!;
    if (role !== 'professional')
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'design_scope', rule: 'professional_only' }],
      });
    const pro = await reviewerRecord(tx, { userId });
    const verified =
      pro !== null &&
      pro.verification_status === 'verified' &&
      pro.verification_suspended_at === null &&
      pro.user_status === 'active';
    if (!verified) throw new ApiError('FORBIDDEN');
    const checked = pro.coa_checked_at !== null && !!pro.coa_registration_no;
    const ids = [...new Set((body.validation_record_ids ?? []).map((x) => x.toLowerCase()))];
    if (designScope === 'structural' || designScope === 'construction') {
      const setting = await this.settings
        .getOptional(SETTING.productionApprovers.key, SETTING.productionApprovers.schema)
        .catch(() => undefined);
      const policy = setting?.policy ?? 'nobody';
      if (policy === 'nobody' || !checked) throw new ApiError('FORBIDDEN');
      if (ids.length === 0)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ field: 'validation_record_ids', rule: 'required' }],
        });
    }
    if (ids.length > 0) {
      const [found] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM validation_records
         WHERE id = ANY(${`{${ids.join(',')}}`}::uuid[]) AND subject_id = ${subjectId}
           AND subject_version = ${body.version} AND subject_kind IN ('room', 'room_piece')`)) as unknown as {
        n: number;
      }[];
      if (Number(found?.n ?? 0) !== ids.length)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ field: 'validation_record_ids', rule: 'unknown' }],
        });
    }
    // A reference to the staff-checked profile, never the registration number itself: the row is
    // frozen, so a number written here could never be cleared on erasure.
    const credentialRef = checked
      ? `coa-checked:${pro.professional_id}`
      : `verified-professional:${pro.professional_id}`;
    return { designScope, credentialRef, validationRecordIds: ids };
  }

  /**
   * `POST /home-projects/:id/approvals`: the owner (as homeowner) or the project's professional
   * approves or rejects a plan or studio design version filed under the project. Anyone else, and a
   * subject outside the project, is 404. The version must be the current one (409 APPROVAL_STALE);
   * a second live approval by the same role is 409 APPROVAL_CONFLICT.
   */
  async create(actor: UserActor, projectId: string, body: ApprovalCreate): Promise<Approval> {
    await this.assertOn();
    const scoped = body.design_scope !== undefined || body.validation_record_ids !== undefined;
    if (body.subject_kind === 'sample') return this.decideSample(actor, projectId, body);
    if (scoped) await this.assertScopedBody(body);
    else if (body.wording_version !== DESIGN_APPROVAL_WORDING_VERSION)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: 'wording_version', rule: 'unknown' }],
      });
    const me = actor.userId;
    const made = await this.handle.db.transaction(async (tx) => {
      const head = await projectAccess(tx, me, projectId, 'view', { lock: true });
      const role: ApproverRole | null =
        head.role === 'owner' ? 'homeowner' : head.role === 'professional' ? 'professional' : null;
      if (!role) throw new ApiError('PROJECT_NOT_FOUND');
      // W1.09: only the homeowner approves a drawing issue; its version is fixed at issue.
      if (body.subject_kind === 'drawing_issue' && role !== 'homeowner')
        throw new ApiError('NOT_FOUND');
      const [subject] = (await tx.execute(
        body.subject_kind === 'drawing_issue'
          ? sql`
            SELECT i.id, 'Drawings revision ' || i.revision AS title, i.version AS current_version
              FROM drawing_issues i JOIN home_plans p ON p.id = i.plan_id AND p.deleted_at IS NULL
             WHERE i.id = ${body.subject_id} AND p.project_id = ${projectId} AND i.render_status = 'ready'
             FOR UPDATE OF i`
          : body.subject_kind === 'plan_version'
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
      const scope = scoped ? await this.scopedApproval(tx, me, role, subject.id, body) : null;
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
        wording: scope
          ? designScopeApprovalWording(subject.title, body.version, scope.designScope)
          : designApprovalWording(subject.title, body.version),
        ...(scope ?? {}),
        same: 'conflict',
      });
      const [row] = (await tx.execute(sql`
        SELECT id, home_project_id, subject_kind, subject_id, subject_version, scope, decision,
               approver_name_snapshot, approver_role, wording_version, content_hash, supersedes_id,
               backfilled, decided_at
          FROM approvals WHERE id = ${id}`)) as unknown as ApprovalRow[];
      return this.toApproval(row!);
    });
    // W1.09 (AC-04): an approved issue gets a stamped copy; the issued file is never touched.
    if (made.subject_kind === 'drawing_issue' && made.decision === 'approved') {
      const data: DrawingIssueData = { issue_id: made.subject_id, approval_id: made.id };
      await this.exportJobs.add(DRAWING_ISSUE_JOB, data, {
        jobId: `drawing-issue-${made.subject_id}-${made.id}`,
      });
    }
    return made;
  }

  /**
   * Scenario 2 W3.02: the homeowner's decision on a physical sample of a specification line
   * (subject `sample`, scope `material`, version 1). Only the home project's owner decides: the
   * project's professional or another member is 403 FORBIDDEN, and nothing is written. The sample
   * must carry its photo (SAMPLE_PHOTO_REQUIRED) and the line must still name exactly what was
   * photographed (SAMPLE_STALE); the line row is locked while this is checked. Each sample is decided
   * once (SAMPLE_DECIDED). Approval locks the line; a rejection keeps its reason on the sample (free
   * text never goes into the frozen approvals row). Tells the recorder (NTF-92).
   */
  private async decideSample(
    actor: UserActor,
    projectId: string,
    body: ApprovalCreate,
  ): Promise<Approval> {
    await this.features.assertOn('plan_specification', () => new ApiError('NOT_FOUND'));
    const bad = (field: string, rule: string) =>
      new ApiError('VALIDATION_FAILED', { fields: [{ field, rule }] });
    if (body.wording_version !== SAMPLE_APPROVAL_WORDING_VERSION)
      throw bad('wording_version', 'unknown');
    if (body.version !== 1) throw bad('version', 'sample_version_is_1');
    if (body.design_scope !== undefined || body.validation_record_ids !== undefined)
      throw bad('design_scope', 'not_for_sample');
    const me = actor.userId;
    return this.handle.db.transaction(async (tx) => {
      const head = await projectAccess(tx, me, projectId, 'view', { lock: true });
      if (head.role !== 'owner') throw new ApiError('FORBIDDEN');
      const [sample] = (await tx.execute(sql`
        SELECT ss.id, ss.line_id, ss.file_id, ss.recorded_by, ss.recorded_at, ss.content_hash,
               p.id AS plan_id, p.title AS plan_title
          FROM spec_samples ss JOIN home_plans p ON p.id = ss.plan_id AND p.deleted_at IS NULL
         WHERE ss.id = ${body.subject_id} AND p.project_id = ${projectId}
           FOR UPDATE OF ss`)) as unknown as {
        id: string;
        line_id: string;
        file_id: string | null;
        recorded_by: string | null;
        recorded_at: string | null;
        content_hash: string | null;
        plan_id: string;
        plan_title: string;
      }[];
      if (!sample) throw new ApiError('NOT_FOUND');
      const line = await lineFacts(tx, sample.line_id, true);
      if (!line) throw new ApiError('NOT_FOUND');
      if (!sample.recorded_at || !sample.file_id || !sample.content_hash)
        throw new ApiError('SAMPLE_PHOTO_REQUIRED');
      const [decided] = (await tx.execute(sql`
        SELECT 1 AS ok FROM approvals
         WHERE subject_kind = 'sample' AND subject_id = ${sample.id} AND scope = 'material'
           AND decision IN ('approved', 'rejected') LIMIT 1`)) as unknown as { ok: number }[];
      if (decided) throw new ApiError('SAMPLE_DECIDED');
      if (line.state === 'locked') throw new ApiError('SPEC_LOCKED');
      if (lineHash(line) !== sample.content_hash) throw new ApiError('SAMPLE_STALE');
      const approve = body.decision === 'approved';
      const id = await this.record(tx, {
        homeProjectId: projectId,
        subjectKind: 'sample',
        subjectId: sample.id,
        subjectVersion: 1,
        subjectRefId: sample.line_id,
        scope: 'material',
        decision: body.decision,
        snapshot: sampleSnapshot({
          sample_id: sample.id,
          line_id: sample.line_id,
          file_id: sample.file_id,
          line_hash: sample.content_hash,
        }),
        approverUserId: me,
        approverRole: 'homeowner',
        wordingVersion: SAMPLE_APPROVAL_WORDING_VERSION,
        wording: sampleApprovalWording(line.product, approve),
        pins: { plan_id: sample.plan_id, line_id: sample.line_id },
        same: 'conflict',
      });
      if (approve) {
        await tx.execute(sql`
          UPDATE spec_items
             SET state = 'locked',
                 locked_at_version = (SELECT greatest(current_version, 1) FROM home_plans
                                       WHERE id = ${sample.plan_id}),
                 updated_at = clock_timestamp()
           WHERE id = ${sample.line_id}`);
      } else {
        await tx.execute(sql`
          UPDATE spec_samples SET reject_reason = ${body.reason ?? null} WHERE id = ${sample.id}`);
      }
      await this.audit.write(tx as Tx, {
        actor: { actorType: 'user', actorId: me },
        action: approve ? 'plan.sample_approve' : 'plan.sample_reject',
        entityType: 'home_plan',
        entityId: sample.plan_id,
        after: { line_id: sample.line_id, sample_id: sample.id, approval_id: id },
      });
      if (sample.recorded_by && sample.recorded_by !== me)
        await this.notifications.emit(tx as Tx, {
          userId: sample.recorded_by,
          copy: NTF.sampleDecided(sample.plan_title, sample.plan_id, approve),
          entity: { type: 'home_plan', id: sample.plan_id },
          dedupeKey: `sample:${sample.id}:decided`,
          actorUserId: me,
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
