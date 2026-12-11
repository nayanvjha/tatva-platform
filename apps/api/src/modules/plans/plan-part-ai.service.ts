import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PartProposalResult,
  UUID_PATTERN,
  type PartProposalRequest,
  type PartSpecProposal,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import {
  IdempotencyService,
  type IdempotentResult,
} from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { planAccess, roleCan } from './plan-access';
import { PlanAiService } from './plan-ai.service';
import { PlanGeometryService } from './plan-geometry.service';
import {
  partModelSaid,
  partModelUserText,
  partProposalResult,
  proposeWithRepairs,
  repairCap,
  type RepairCall,
  type RepairEvent,
  type RepairStop,
} from './plan-part-ai';
import { storedPartProposal } from './plan-part-proposal-store';
import { readStoredPlan } from './plan-store';
import { PlansService } from './plans.service';

const SCOPE = 'POST /plans/:id/parts/proposals';
/** The idempotency row names the `ai_runs` row that holds the answer. */
const RESOURCE = 'ai_run.part_model';

/**
 * AHS-P02.7 part B: Tatva AI part proposals (`/plans/{id}/parts/proposals`). One piece, the
 * person's words, one `part_model` run through `PlanAiService.call` (the gateway preflight, PII
 * strip, injection flag, dedupe replay, quota and envelope, one retry and failover, the hook, one
 * `ai_runs` row with tokens and `cost_paise`). Code builds the spec on a copy, the diff and the
 * summary (`partProposalResult`); the answer is stored in the run's `output.part_proposal` and the
 * proposal id is the run id. Nothing is applied: AHS-P02.6 applies a proposal after a person
 * approves. Behind `features.part_model` (404 while off); `ai.capabilities.part_model` off answers
 * `AI_DISABLED` with no provider call. A viewer gets 403, a stranger 404, an old base version 409.
 *
 * Idempotency without a long transaction: the key is checked first, the model is called outside
 * any transaction, then one short transaction records the key with the stored answer. A retry with
 * the same key replays the stored answer; a retry after the first finished also replays the model
 * step (dedupe) with no second provider call. A refused or failed run records no key, so a retry
 * runs again.
 *
 * AHS-P02.7: a newly stored proposal also asks for its 3D preview through the AHS-P02.4 service
 * (`PlanGeometryService.enqueue` with the proposal id), best effort: a preview that cannot be
 * queued is logged and never fails the 201, and the client can ask again on the geometry route
 * (the same row answers). A replay queues nothing.
 */
@Injectable()
export class PlanPartAiService {
  private readonly log = new Logger(PlanPartAiService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
    private readonly planAi: PlanAiService,
    private readonly idempotency: IdempotencyService,
    private readonly geometry: PlanGeometryService,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('part_model', () => new ApiError('NOT_FOUND'));
  }

  async propose(
    actor: UserActor,
    planId: string,
    body: PartProposalRequest,
    key: string | undefined,
    now = new Date(),
  ): Promise<IdempotentResult<PartProposalResult>> {
    await this.on();
    if (!key || !UUID_PATTERN.test(key.trim())) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    const { plan, role } = await planAccess(this.db, actor.userId, planId, 'read');
    if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
    if (plan.current_version !== body.base_version)
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: plan.current_version });
    const scene = readStoredPlan(planId, plan.scene);
    const piece = scene.furniture.find((f) => f.id === body.object_id);
    if (!piece) throw new ApiError('NOT_FOUND');
    const said = partModelSaid(body.message);
    if (!said)
      throw new ApiError(
        'VALIDATION_FAILED',
        { field: 'message' },
        'Say the change in a few words. Phone numbers and email addresses are removed before reading.',
      );

    // Outside any transaction: the gateway refusals (AI_DISABLED, AI_LIMIT_REACHED,
    // AI_CONSENT_REQUIRED) are thrown as they are; a refused or failed answer is a question.
    const res = await this.planAi.call(
      actor,
      'part_model',
      {
        userText: partModelUserText(piece, said),
        said,
        params: { plan_id: planId, base_version: body.base_version, object_id: body.object_id },
      },
      now,
    );
    const ctx = {
      planId,
      baseVersion: body.base_version,
      objectId: body.object_id,
      plan: scene,
      said,
      now,
    };
    // A refused or failed run does not record the key, so a retry with the same key runs again
    // (a failed run is never replayed by dedupe either); its run still answers the question on read.
    if (!res.ok)
      return {
        status: 201,
        body: await partProposalResult({ ...ctx, runId: res.run_id, step: null }),
        replayed: false,
      };

    // AHS-P02.8: the part checks and at most two automatic repairs (doc 20 section 7). The answer
    // is stored on the last run that was checked; each attempt is an event on the first run.
    const repaired = await proposeWithRepairs(
      { runId: res.run_id, step: res.output },
      ctx,
      await this.repairDeps(actor, planId, res.run_id, piece, said, body),
    );
    if (repaired.geometry.length)
      this.log.warn(
        `part checks: geometry-class errors on a proposal (run ${repaired.runId}, ${repaired.geometry
          .map((f) => f.rule_id)
          .join(' ')})`,
      );
    const result = repaired.result;
    const finalRun = repaired.runId;

    const out = await this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: SCOPE, key, body: { planId, ...body } },
        async () => {
          await tx.execute(sql`
              UPDATE ai_runs
                 SET output = COALESCE(output, '{}'::jsonb)
                              || jsonb_build_object('part_proposal', ${JSON.stringify(result)}::jsonb),
                     updated_at = now()
               WHERE id = ${finalRun} AND user_id = ${actor.userId}`);
          return { status: 201, resourceType: RESOURCE, resourceId: finalRun, body: result };
        },
        (resourceType, resourceId) =>
          resourceType === RESOURCE
            ? this.stored(actor.userId, planId, resourceId)
            : Promise.reject(new ApiError('IDEMPOTENCY_IN_PROGRESS')),
      ),
    );
    if (!out.replayed && out.body.kind === 'proposal') await this.preview(actor, out.body.proposal);
    return out;
  }

  /**
   * AHS-P02.8: what the repair loop may do in this turn. The cap is `ai.limits.part_model.repairs`
   * (absent 2, never above 2). Before each repair call: the kill switch, the pause list, the
   * member's quota and whether the month's envelope still covers a call like the last one. A
   * repair is one more `PlanAiService.call` (its own preflight, reserve and run), with the attempt
   * and the first run in its params, so dedupe never replays an earlier attempt. Each attempt and
   * the stop are `repair` events on the first run.
   */
  private async repairDeps(
    actor: UserActor,
    planId: string,
    firstRunId: string,
    piece: Parameters<typeof partModelUserText>[0],
    said: string,
    body: PartProposalRequest,
  ) {
    const limits = await this.settings
      .getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema)
      .catch(() => undefined);
    let lastRun = firstRunId;
    const gate = async (): Promise<RepairStop | null> => {
      const [kill, paused] = await Promise.all([
        this.settings.get(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema),
        this.settings.get(SETTING.aiPaused.key, SETTING.aiPaused.schema),
      ]);
      if (kill) return 'kill_switch';
      if (paused.includes('part_model')) return 'paused';
      try {
        await this.gateway.assertWithinLimits(actor.userId, 'part_model');
      } catch (err) {
        if (err instanceof ApiError) return 'budget';
        throw err;
      }
      const envelope = await this.settings.getOptional(
        SETTING.aiEnvelope.key,
        SETTING.aiEnvelope.schema,
      );
      if (envelope !== undefined) {
        const [row] = (await this.db.execute(sql`
          SELECT cost_paise FROM ai_runs WHERE id = ${lastRun}`)) as unknown as {
          cost_paise: number | null;
        }[];
        const spend = await this.gateway.monthSpend();
        if (spend + Math.max(1, Number(row?.cost_paise ?? 0)) > envelope) return 'budget';
      }
      return null;
    };
    const call = async (attempt: number, hint: string): Promise<RepairCall | RepairStop> => {
      try {
        const r = await this.planAi.call(actor, 'part_model', {
          userText: `${partModelUserText(piece, said)}\n${hint}`,
          said,
          params: {
            plan_id: planId,
            base_version: body.base_version,
            object_id: body.object_id,
            repair_of: firstRunId,
            repair_attempt: attempt,
          },
        });
        lastRun = r.run_id;
        return { runId: r.run_id, step: r.ok ? r.output : null };
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        if (err.code === 'AI_LIMIT_REACHED') return 'budget';
        if (err.code !== 'AI_DISABLED') return 'unavailable';
        const reason = err.details.reason;
        if (reason === 'capability_paused' || reason === 'capability_off') return 'paused';
        // `paused` is the kill switch or the month's envelope (CapabilityRun's reserve).
        const kill = await this.settings.get(SETTING.aiKillSwitch.key, SETTING.aiKillSwitch.schema);
        return kill ? 'kill_switch' : 'budget';
      }
    };
    const event = async (e: RepairEvent): Promise<void> => {
      await this.db.execute(sql`
        INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
        VALUES (${firstRunId}, 'repair', now(), now(), ${e.outcome}, 0, ${JSON.stringify(e)}::jsonb)`);
    };
    return { cap: repairCap(limits?.part_model?.repairs), gate, call, event };
  }

  /** Queues the proposal's preview (best effort, after the proposal is stored and committed). */
  private async preview(actor: UserActor, p: PartSpecProposal): Promise<void> {
    try {
      await this.geometry.enqueue(actor, p.plan_id, {
        version: p.base_version,
        object_id: p.object_id,
        proposal_id: p.proposal_id,
      });
    } catch (err) {
      this.log.warn(`proposal preview not queued (run ${p.proposal_id}, ${(err as Error).name})`);
    }
  }

  /** `GET /plans/{id}/parts/proposals/{pid}`: the caller's own stored answer for this plan. */
  async get(actor: UserActor, planId: string, proposalId: string): Promise<PartProposalResult> {
    await this.on();
    await planAccess(this.db, actor.userId, planId, 'read');
    return this.stored(actor.userId, planId, proposalId);
  }

  /** The stored answer of one `part_model` run (`storedPartProposal`): the caller's own, this plan. */
  private stored(userId: string, planId: string, runId: string): Promise<PartProposalResult> {
    return storedPartProposal(this.db, userId, planId, runId);
  }
}
