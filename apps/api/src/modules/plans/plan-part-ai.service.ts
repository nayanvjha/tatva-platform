import { Inject, Injectable } from '@nestjs/common';
import { PartProposalResult, UUID_PATTERN, type PartProposalRequest } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import {
  IdempotencyService,
  type IdempotentResult,
} from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess, roleCan } from './plan-access';
import { PlanAiService } from './plan-ai.service';
import {
  PART_PROPOSAL_UNAVAILABLE,
  partModelSaid,
  partModelUserText,
  partProposalResult,
} from './plan-part-ai';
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
 * runs again. No preview job yet: it attaches after AHS-P02.4.
 */
@Injectable()
export class PlanPartAiService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
    private readonly planAi: PlanAiService,
    private readonly idempotency: IdempotencyService,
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
    const result = await partProposalResult({
      runId: res.run_id,
      planId,
      baseVersion: body.base_version,
      objectId: body.object_id,
      step: res.ok ? res.output : null,
      plan: scene,
      said,
      now,
    });

    // A refused or failed run does not record the key, so a retry with the same key runs again
    // (a failed run is never replayed by dedupe either); its run still answers the question on read.
    if (!res.ok) return { status: 201, body: result, replayed: false };

    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: SCOPE, key, body: { planId, ...body } },
        async () => {
          await tx.execute(sql`
              UPDATE ai_runs
                 SET output = COALESCE(output, '{}'::jsonb)
                              || jsonb_build_object('part_proposal', ${JSON.stringify(result)}::jsonb),
                     updated_at = now()
               WHERE id = ${res.run_id} AND user_id = ${actor.userId}`);
          return { status: 201, resourceType: RESOURCE, resourceId: res.run_id, body: result };
        },
        (resourceType, resourceId) =>
          resourceType === RESOURCE
            ? this.stored(actor.userId, planId, resourceId)
            : Promise.reject(new ApiError('IDEMPOTENCY_IN_PROGRESS')),
      ),
    );
  }

  /** `GET /plans/{id}/parts/proposals/{pid}`: the caller's own stored answer for this plan. */
  async get(actor: UserActor, planId: string, proposalId: string): Promise<PartProposalResult> {
    await this.on();
    await planAccess(this.db, actor.userId, planId, 'read');
    return this.stored(actor.userId, planId, proposalId);
  }

  /**
   * The stored answer of one `part_model` run: the caller's own, for this plan, not deleted.
   * Anything else is 404 (another member's run, another plan's, another capability's). A run that
   * was refused or failed answers the fixed question. An expired proposal is returned as stored:
   * `expires_at` tells the reader; approving (AHS-P02.6) refuses it.
   */
  private async stored(userId: string, planId: string, runId: string): Promise<PartProposalResult> {
    const [row] = (await this.db.execute(sql`
      SELECT status::text AS status, output FROM ai_runs
       WHERE id = ${runId} AND user_id = ${userId} AND capability = 'part_model'
         AND params->>'plan_id' = ${planId} AND deleted_at IS NULL`)) as unknown as {
      status: string;
      output: Record<string, unknown> | null;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    const parsed = PartProposalResult.safeParse(row.output?.part_proposal);
    if (parsed.success) return parsed.data;
    if (row.status === 'done') throw new ApiError('NOT_FOUND');
    return {
      kind: 'question',
      run_id: runId,
      reason: 'unavailable',
      question: PART_PROPOSAL_UNAVAILABLE,
      rule: null,
    };
  }
}
