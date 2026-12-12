import { Inject, Injectable } from '@nestjs/common';
import {
  PartApplyCommandInput,
  type ApplyPartCommands,
  type ApplyPartCommandsResult,
  type ApprovePartProposal,
  type GeometryJobRequest,
  type InspectionReport,
  type PartCheckReport,
  type PartChecksRequest,
  type PartSpecProposal,
  type PartsView,
  type PlanScene,
  type RejectPartProposal,
} from '@tatva/contracts';
import { planWorkflowById, runEngineSteps, type RunStepsResult } from '@tatva/ai';
import {
  assertPartApplyCommandType,
  commandObjectId,
  FurnitureCommandError,
  MANIFOLD_EXECUTOR_VERSION,
  ASSEMBLY_RULE_RE,
  partChecks,
  PartSpecError,
  type PartApplyCommand,
  planPartCommandsWithDiff,
  planPartDiff,
  pieceChange,
  pieceInspectionViews,
  specHash,
  TS_BOX_VERSION,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import {
  IdempotencyService,
  type IdempotentResult,
} from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess, roleCan } from './plan-access';
import {
  PlanGeometryService,
  PREVIEW_EXECUTOR,
  SIMPLIFIED_EXECUTOR,
} from './plan-geometry.service';
import {
  aiRunEventSink,
  applyStoredProposal,
  partEngineHandlers,
  type PreviewStep,
} from './plan-part-steps';
import { storedPartProposal } from './plan-part-proposal-store';
import {
  builtInspection,
  builtInspections,
  insertPartCheckRecords,
  partCheckRecords,
  recordIdsFor,
} from './plan-part-records';
import { readStoredPlan } from './plan-store';
import { PlanVersionsService } from './plan-versions.service';
import { PlansService } from './plans.service';

const SCOPE = 'POST /plans/:id/parts/apply';
const APPROVE_SCOPE = 'POST /plans/:id/parts/proposals/:pid/approve';
/** The idempotency row names the version it made (version rows have no id of their own). */
const RESOURCE = /^home_plan_version\.(\d+)$/;

/**
 * AHS-P02.5 part B: a person's own part edits (`/plans/{id}/parts`). The read lists the pieces of a
 * version that carry a part spec (any reader; an older version needs history, as every version
 * read). The apply takes up to 20 of the four part commands for one piece, runs them through the
 * same pure commands the editor uses (`@tatva/design`), and saves one new version through the plan
 * store in the same transaction as its `Idempotency-Key` (locks and server checks kept). AHS-P03.2:
 * `set_part_dimension` and the piece transforms `move_furniture` and `rotate_furniture` are
 * allowed too, and the answer carries the code-computed part diff and piece change. A viewer
 * gets 403, a stranger 404, an old base version 409 DESIGN_VERSION_CONFLICT (the plan-wide stale
 * code), a refused command 422 PART_SPEC_INVALID with `{ rule, param }` and never the value sent.
 * Behind `features.part_model` (404 while off) and the plan studio switch.
 */
@Injectable()
export class PlanPartsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly versions: PlanVersionsService,
    private readonly flags: FeatureFlagsService,
    private readonly idempotency: IdempotencyService,
    private readonly geometry: PlanGeometryService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('part_model', () => new ApiError('NOT_FOUND'));
  }

  async get(actor: UserActor, planId: string, version?: number): Promise<PartsView> {
    await this.on();
    let scene: PlanScene;
    let at: number;
    if (version !== undefined) {
      const v = await this.versions.get(actor, planId, version);
      scene = v.scene;
      at = v.version;
    } else {
      const { plan } = await planAccess(this.db, actor.userId, planId, 'read');
      scene = readStoredPlan(planId, plan.scene);
      at = plan.current_version;
    }
    const modelled = scene.furniture.flatMap((f) => (f.part_spec ? [f] : []));
    const hashes = await Promise.all(
      modelled.map(async (f) => ({ objectId: f.id, specHash: await specHash(f.part_spec!) })),
    );
    const inspections = Object.fromEntries(await builtInspections(this.db, planId, hashes));
    return PlanPartsService.view(planId, at, scene, inspections);
  }

  /**
   * AHS-P03.3: each piece carries its checks (`pieceInspectionViews`: AHS-P02.8's `partChecks` on
   * this version, layer 2 from the newest built preview of the same spec, else `could_not_check`).
   * Engine only; nothing is written and no Tatva AI call is made.
   */
  static view(
    planId: string,
    version: number,
    scene: PlanScene,
    inspections: Readonly<Record<string, InspectionReport>> = {},
  ): PartsView {
    const modelled = scene.furniture.flatMap((f) => (f.part_spec ? [f] : []));
    const checks = pieceInspectionViews(
      scene,
      modelled.map((f) => f.id),
      inspections,
    );
    return {
      plan_id: planId,
      version,
      pieces: modelled.map((f) => ({
        object_id: f.id,
        part_spec: f.part_spec!,
        checks: checks.get(f.id) ?? null,
      })),
    };
  }

  /**
   * The allow-list first (the part commands and, AHS-P03.2, `move_furniture` and
   * `rotate_furniture`; any other placement intent is pointed at the plan commands), then the shape.
   */
  static commands(body: ApplyPartCommands): PartApplyCommand[] {
    return body.commands.map((raw) => {
      try {
        assertPartApplyCommandType(raw.type);
      } catch (err) {
        throw PlanPartsService.refusal(err);
      }
      const parsed = PartApplyCommandInput.safeParse(raw);
      if (!parsed.success)
        throw new ApiError('VALIDATION_FAILED', {
          fields: parsed.error.issues.map((i) => ({
            path: ['commands', ...i.path].map(String).join('.'),
            rule: i.code,
          })),
        });
      const c: PartApplyCommand = parsed.data;
      if (commandObjectId(c) !== body.object_id)
        throw new ApiError('PART_SPEC_INVALID', {
          rule: 'part.object_mismatch',
          param: 'furniture_id' in c ? 'furniture_id' : 'id',
        });
      return c;
    });
  }

  /** A refused command in API terms; the submitted values are never echoed. */
  static refusal(err: unknown): unknown {
    if (err instanceof PartSpecError)
      return new ApiError('PART_SPEC_INVALID', { rule: err.rule, param: err.param });
    if (err instanceof FurnitureCommandError) {
      if (err.reason === 'unknown') return new ApiError('NOT_FOUND');
      if (err.reason === 'locked') return new ApiError('PLAN_LOCKED', { breaches: [] });
      return new ApiError('PART_SPEC_INVALID', { rule: `furniture.${err.reason}`, param: null });
    }
    return err;
  }

  async apply(
    actor: UserActor,
    planId: string,
    body: ApplyPartCommands,
    key: string | undefined,
  ): Promise<IdempotentResult<ApplyPartCommandsResult>> {
    await this.on();
    const commands = PlanPartsService.commands(body);
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: SCOPE, key, body: { planId, ...body } },
        async () => {
          const { plan, role } = await planAccess(tx, actor.userId, planId, 'read', true);
          if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
          if (plan.current_version !== body.base_version)
            throw new ApiError('DESIGN_VERSION_CONFLICT', {
              current_version: plan.current_version,
            });
          const stored = readStoredPlan(planId, plan.scene);
          if (!stored.furniture.some((f) => f.id === body.object_id))
            throw new ApiError('NOT_FOUND');
          let out: ReturnType<typeof planPartCommandsWithDiff>;
          try {
            out = planPartCommandsWithDiff(stored, body.object_id, commands);
          } catch (err) {
            throw PlanPartsService.refusal(err);
          }
          const next = out.plan;
          // Nothing changed (for example clearing a piece with no parts): no new version.
          if (next === stored)
            return {
              status: 200,
              resourceType: `home_plan_version.${plan.current_version}`,
              resourceId: planId,
              body: {
                version: plan.current_version,
                validation_record_ids: [],
                diff: [],
                piece: null,
              },
            };
          const saved = await this.plans.saveIn(
            tx,
            actor,
            planId,
            { base_version: body.base_version, scene: next, note: 'Furniture parts changed' },
            { partSpecs: 'as_given' },
          );
          return {
            status: 200,
            resourceType: `home_plan_version.${saved.current_version}`,
            resourceId: planId,
            body: {
              version: saved.current_version,
              validation_record_ids: [],
              diff: out.diff,
              piece: out.piece,
            },
          };
        },
        (resourceType) => {
          const m = RESOURCE.exec(resourceType);
          if (!m) return Promise.reject(new ApiError('IDEMPOTENCY_IN_PROGRESS'));
          return PlanPartsService.replayed(tx, planId, body, Number(m[1]));
        },
      ),
    );
  }

  /**
   * AHS-P03.2: a replay answers the same diff. No response body is stored, so the difference is
   * computed again, by the same pure function, from the two stored versions it was made between,
   * read in the idempotency transaction.
   */
  static async replayed(
    runner: Runner,
    planId: string,
    body: ApplyPartCommands,
    version: number,
  ): Promise<ApplyPartCommandsResult> {
    const same = { version, validation_record_ids: [], diff: [], piece: null };
    if (version === body.base_version) return same;
    const rows = (await runner.execute(sql`
      SELECT version, scene FROM home_plan_versions
       WHERE plan_id = ${planId} AND version IN (${body.base_version}, ${version})`)) as unknown as {
      version: number;
      scene: unknown;
    }[];
    const at = (n: number) => rows.find((r) => r.version === n);
    const a = at(body.base_version);
    const b = at(version);
    if (!a || !b) return same;
    const before = readStoredPlan(planId, a.scene);
    const after = readStoredPlan(planId, b.scene);
    return {
      version,
      validation_record_ids: [],
      diff: planPartDiff(before, after, body.object_id),
      piece: pieceChange(before, after, body.object_id),
    };
  }

  // -------------------------------------------------------------------------------------------
  // AHS-P02.6: accepting or turning down a stored Tatva AI part proposal, and the engine steps.

  /**
   * The caller's own `part_model` run for this plan, row-locked when asked (the run AHS-P02.7
   * part B stores the proposal on). Anyone else's run, another plan's, or a run that holds no
   * proposal is 404.
   */
  private static async proposalRun(
    tx: Parameters<typeof planAccess>[0],
    userId: string,
    planId: string,
    runId: string,
    lock: boolean,
  ): Promise<{ proposal: PartSpecProposal; reviewed: boolean }> {
    // The row lock and the review mark; the proposal itself through the one shared reader.
    const [row] = (await tx.execute(sql`
      SELECT reviewed_at FROM ai_runs
       WHERE id = ${runId} AND user_id = ${userId} AND capability = 'part_model'
         AND params->>'plan_id' = ${planId} AND deleted_at IS NULL
       ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as { reviewed_at: unknown }[];
    if (!row) throw new ApiError('NOT_FOUND');
    const stored = await storedPartProposal(tx, userId, planId, runId);
    if (stored.kind !== 'proposal' || stored.proposal.plan_id !== planId)
      throw new ApiError('NOT_FOUND');
    return { proposal: stored.proposal, reviewed: row.reviewed_at !== null };
  }

  /** The approve or reject record: on the run and its events, never in `approvals` (D-AHS-13). */
  private static async review(
    tx: Parameters<typeof planAccess>[0],
    runId: string,
    review: Record<string, unknown>,
    detail: Record<string, unknown>,
  ) {
    await tx.execute(sql`
      UPDATE ai_runs
         SET reviewed_at = now(),
             output = COALESCE(output, '{}'::jsonb)
                      || jsonb_build_object('part_review', ${JSON.stringify(review)}::jsonb)
       WHERE id = ${runId}`);
    await tx.execute(sql`
      INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
      VALUES (${runId}, 'approve', now(), now(), 'ok', 0, ${JSON.stringify(detail)}::jsonb)`);
  }

  /**
   * `POST /plans/{id}/parts/proposals/{pid}/approve` (doc 25 section 8). One transaction with its
   * `Idempotency-Key`: lock the plan, check the base version (409 DESIGN_VERSION_CONFLICT), load the
   * caller's own proposal from its run, refuse it when expired, already reviewed, made on another
   * version or no longer the spec it showed (409 PART_PROPOSAL_EXPIRED), apply `set_part_spec` or
   * `edit_part_params` on a copy, save one new version through the plan store, then set
   * `ai_runs.reviewed_at` and write an `approve` event. The approver is the session user.
   */
  async approve(
    actor: UserActor,
    planId: string,
    proposalId: string,
    body: ApprovePartProposal,
    key: string | undefined,
  ): Promise<IdempotentResult<ApplyPartCommandsResult>> {
    await this.on();
    const me = actor.userId;
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: APPROVE_SCOPE, key, body: { planId, proposalId, ...body } },
        async () => {
          const { plan, role } = await planAccess(tx, me, planId, 'read', true);
          if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
          if (plan.current_version !== body.base_version)
            throw new ApiError('DESIGN_VERSION_CONFLICT', {
              current_version: plan.current_version,
            });
          const { proposal, reviewed } = await PlanPartsService.proposalRun(
            tx,
            me,
            planId,
            proposalId,
            true,
          );
          if (reviewed) throw new ApiError('PART_PROPOSAL_EXPIRED');
          const stored = readStoredPlan(planId, plan.scene);
          let next: PlanScene;
          try {
            next = (await applyStoredProposal(stored, proposal, plan.current_version, new Date()))
              .scene;
          } catch (err) {
            throw PlanPartsService.refusal(err);
          }
          // AHS-P02.8: the part checks of the approved piece, before anything is saved. A built
          // preview of the same spec that failed a layer 2 check refuses the approve (nothing
          // applied, no record written); no preview yet records the inspection as incomplete.
          const checks = await PlanPartsService.approveChecks(
            tx,
            planId,
            next,
            proposal.object_id,
            proposal.spec_hash,
          );
          const saved = await this.plans.saveIn(
            tx,
            actor,
            planId,
            {
              base_version: body.base_version,
              scene: next,
              note: 'Tatva AI suggestion accepted',
            },
            { partSpecs: 'as_given' },
          );
          const version = saved.current_version;
          // AHS-P02.8: the part checks of the new version, recorded in this transaction (one
          // record per method). Layer 2 reads a built preview of the same spec, if there is one.
          const recordIds = await PlanPartsService.recordChecks(tx, checks, {
            ownerId: me,
            planId,
            runId: proposalId,
            scene: next,
            objectId: proposal.object_id,
            version,
            specHash: proposal.spec_hash,
          });
          await PlanPartsService.review(
            tx,
            proposalId,
            { decision: 'approved', version },
            {
              decision: 'approved',
              approver_user_id: me,
              spec_hash: proposal.spec_hash,
              new_version: version,
              validation_records: recordIds.length,
            },
          );
          return {
            status: 200,
            resourceType: `home_plan_version.${version}`,
            resourceId: planId,
            body: {
              version,
              validation_record_ids: recordIds,
              diff: planPartDiff(stored, next, proposal.object_id),
              piece: pieceChange(stored, next, proposal.object_id),
            },
          };
        },
        async (resourceType) => {
          const m = RESOURCE.exec(resourceType);
          if (!m) throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
          // The same answer again, worked out from the two stored versions (as `/parts/apply`).
          const { proposal } = await PlanPartsService.proposalRun(
            tx,
            me,
            planId,
            proposalId,
            false,
          );
          const version = Number(m[1]);
          const same = await PlanPartsService.replayed(
            tx,
            planId,
            { base_version: body.base_version, object_id: proposal.object_id, commands: [] },
            version,
          );
          // AHS-P02.8: the same record ids again, read back by plan, run and version.
          return {
            ...same,
            validation_record_ids: await recordIdsFor(tx, planId, proposalId, version),
          };
        },
      ),
    );
  }

  /**
   * AHS-P02.8: runs `partChecks` on the approved version's piece (layer 2 from a built preview of
   * the same spec, when there is one) and writes its records in the caller's transaction.
   */
  /**
   * AHS-P02.8 (coordinator decision, 12 Dec 2026): the checks approve runs before saving. A layer 2
   * error on a built preview of the proposal's spec refuses with 409 PART_CHECKS_FAILED and the
   * finding ids; no preview yet passes, and its inspection record says `incomplete`.
   */
  static async approveChecks(
    tx: Parameters<typeof planAccess>[0],
    planId: string,
    scene: PlanScene,
    objectId: string,
    specHash: string,
  ): Promise<PartCheckReport> {
    const inspection = await builtInspection(tx, planId, objectId, specHash);
    const report = partChecks({
      scene,
      objectIds: [objectId],
      inspections: { [objectId]: inspection },
    });
    // AHS-P04.6: with a built preview, an assembly error found on the spec's own boxes (AS-01 to
    // AS-07) refuses too: the preview's G-06 to G-08 no longer repeat what AS already reported, so
    // this keeps every refusal the gate gave before.
    const failed = report.findings.filter(
      (f) =>
        f.severity === 'error' &&
        f.object_id === objectId &&
        (f.layer === 2 || (inspection !== null && ASSEMBLY_RULE_RE.test(f.rule_id))),
    );
    if (failed.length)
      throw new ApiError('PART_CHECKS_FAILED', {
        finding_ids: failed.slice(0, 20).map((f) => f.id),
      });
    return report;
  }

  private static async recordChecks(
    tx: Parameters<typeof planAccess>[0],
    report: PartCheckReport,
    input: {
      ownerId: string;
      planId: string;
      runId: string;
      scene: PlanScene;
      objectId: string;
      version: number;
      specHash: string;
    },
  ): Promise<string[]> {
    const [plan] = (await tx.execute(sql`
      SELECT project_id FROM home_plans WHERE id = ${input.planId}`)) as unknown as {
      project_id: string | null;
    }[];
    const piece = input.scene.furniture.find((f) => f.id === input.objectId);
    return insertPartCheckRecords(
      tx,
      {
        ownerId: input.ownerId,
        planId: input.planId,
        homeProjectId: plan?.project_id ?? null,
        runId: input.runId,
        runKind: 'ai_run',
        objectId: input.objectId,
        label: piece?.item.label ?? '',
        version: input.version,
        specHash: input.specHash,
      },
      partCheckRecords(report, input.objectId, input.specHash),
    );
  }

  /**
   * AHS-P02.8: `POST /plans/{id}/parts/checks`, synchronous and engine only (no Tatva AI call, no
   * record written). Any reader of the version (an older version needs history, as every version
   * read). Each named piece must be on the version (404 otherwise). Layer 2 reads the inspection
   * of a built preview of the piece's spec from `geometry_jobs`, never from the request.
   */
  async checks(
    actor: UserActor,
    planId: string,
    body: PartChecksRequest,
  ): Promise<PartCheckReport> {
    await this.on();
    const v = await this.versions.get(actor, planId, body.version);
    const ids = [...new Set(body.object_ids)];
    const inspections: Record<string, InspectionReport | null> = {};
    for (const id of ids) {
      const piece = v.scene.furniture.find((f) => f.id === id);
      if (!piece) throw new ApiError('NOT_FOUND');
      inspections[id] = piece.part_spec
        ? await builtInspection(this.db, planId, id, await specHash(piece.part_spec))
        : null;
    }
    return partChecks({ scene: v.scene, objectIds: ids, inspections });
  }

  /**
   * `POST /plans/{id}/parts/proposals/{pid}/reject` (204): the caller's own proposal is turned
   * down with an optional reason kept on the run for evaluation (AHS-P10.3). No plan change. A
   * proposal already reviewed answers 409 PART_PROPOSAL_EXPIRED.
   */
  async reject(
    actor: UserActor,
    planId: string,
    proposalId: string,
    body: RejectPartProposal,
  ): Promise<void> {
    await this.on();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const { role } = await planAccess(tx, me, planId, 'read');
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      const { proposal, reviewed } = await PlanPartsService.proposalRun(
        tx,
        me,
        planId,
        proposalId,
        true,
      );
      if (reviewed) throw new ApiError('PART_PROPOSAL_EXPIRED');
      const reason = body.reason?.trim() || null;
      await PlanPartsService.review(
        tx,
        proposalId,
        { decision: 'rejected', reason },
        {
          decision: 'rejected',
          approver_user_id: me,
          spec_hash: proposal.spec_hash,
          new_version: null,
          reason_given: reason !== null,
        },
      );
    });
  }

  /**
   * The geom_eval step: the AHS-P02.4 job through `PlanGeometryService.enqueue` (its access,
   * expiry and reuse rules hold), for a stored piece or, with `proposal_id`, a stored proposal.
   * A refusal of the request is the step's `failed` outcome with a fixed reason, never thrown.
   */
  private previewJob(actor: UserActor, planId: string, body: GeometryJobRequest): PreviewStep {
    return async () => {
      let job: Awaited<ReturnType<PlanGeometryService['enqueue']>>;
      try {
        job = await this.geometry.enqueue(actor, planId, body);
      } catch (err) {
        return {
          outcome: 'failed',
          reason: err instanceof ApiError ? `preview_${err.code.toLowerCase()}` : 'preview_error',
        };
      }
      const status = job.body.status;
      return {
        outcome: status === 'failed' ? 'failed' : status === 'cancelled' ? 'cancelled' : 'ok',
        output: job.body,
        facts: {
          // AHS-P02.9: `ts-box` while `geometry.executor_enabled` is off.
          executor_id: job.body.simplified ? SIMPLIFIED_EXECUTOR : PREVIEW_EXECUTOR,
          executor_version: job.body.simplified ? TS_BOX_VERSION : MANIFOLD_EXECUTOR_VERSION,
          geometry_job_id: job.body.job_id,
          job_status: status,
        },
      };
    };
  }

  /**
   * AHS-P02.6: the engine steps of `furniture_model_edit` for the caller's own stored proposal,
   * up to the approve step. Events go under the proposal's run. The proposal step is the stored
   * output (no model call here); the preview step queues (or reuses) the AHS-P02.4 job for the
   * proposal (`proposal_id`, AHS-P02.7 part C). Approval does not depend on this run: approve
   * re-checks the proposal itself. No route of its own.
   */
  async runProposalSteps(
    actor: UserActor,
    planId: string,
    proposalId: string,
    preview?: PreviewStep,
  ): Promise<RunStepsResult> {
    await this.on();
    const { plan } = await planAccess(this.db, actor.userId, planId, 'read');
    const { proposal } = await PlanPartsService.proposalRun(
      this.db,
      actor.userId,
      planId,
      proposalId,
      false,
    );
    const stored = readStoredPlan(planId, plan.scene);
    let scene: PlanScene;
    try {
      scene = (await applyStoredProposal(stored, proposal, plan.current_version, new Date())).scene;
    } catch (err) {
      throw PlanPartsService.refusal(err);
    }
    const handlers = partEngineHandlers({
      spec: proposal.spec,
      scene,
      objectId: proposal.object_id,
      preview:
        preview ??
        this.previewJob(actor, planId, {
          version: proposal.base_version,
          object_id: proposal.object_id,
          proposal_id: proposalId,
        }),
    });
    return runEngineSteps(
      planWorkflowById('furniture_model_edit', { inputHash: proposal.spec_hash }),
      handlers,
      {
        sink: aiRunEventSink(this.db, proposalId),
        provided: { proposal },
        facts: { spec_hash: proposal.spec_hash, plan_version: proposal.base_version },
      },
    );
  }

  /**
   * AHS-P02.6: `geometry_preview` for one stored piece: compile, the AHS-P02.4 job (enqueued or
   * reused through `PlanGeometryService`, so its access rules hold), and the placeholder checks.
   * With a parent run the steps are written as its events; without one the `geometry_jobs` row is
   * the audit.
   */
  async runPreviewSteps(
    actor: UserActor,
    planId: string,
    body: GeometryJobRequest,
    parentRunId: string | null = null,
  ): Promise<RunStepsResult> {
    await this.on();
    const v = await this.versions.get(actor, planId, body.version);
    const piece = v.scene.furniture.find((f) => f.id === body.object_id);
    if (!piece?.part_spec) throw new ApiError('NOT_FOUND');
    const handlers = partEngineHandlers({
      spec: piece.part_spec,
      scene: v.scene,
      objectId: piece.id,
      preview: this.previewJob(actor, planId, body),
    });
    return runEngineSteps(
      planWorkflowById('geometry_preview', { inputHash: body.object_id }),
      handlers,
      {
        sink: aiRunEventSink(this.db, parentRunId),
        facts: { plan_version: body.version },
      },
    );
  }
}
