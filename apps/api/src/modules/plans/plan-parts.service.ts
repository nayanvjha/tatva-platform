import { Inject, Injectable } from '@nestjs/common';
import {
  PartApplyCommandInput,
  type ApplyPartCommands,
  type ApplyPartCommandsResult,
  type PartsView,
  type PlanScene,
} from '@tatva/contracts';
import {
  assertPartApplyCommandType,
  commandObjectId,
  FurnitureCommandError,
  PartSpecError,
  type PartApplyCommand,
  planPartCommandsWithDiff,
  planPartDiff,
  pieceChange,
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
import { readStoredPlan } from './plan-store';
import { PlanVersionsService } from './plan-versions.service';
import { PlansService } from './plans.service';

const SCOPE = 'POST /plans/:id/parts/apply';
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
    return PlanPartsService.view(planId, at, scene);
  }

  private static view(planId: string, version: number, scene: PlanScene): PartsView {
    return {
      plan_id: planId,
      version,
      pieces: scene.furniture.flatMap((f) =>
        f.part_spec ? [{ object_id: f.id, part_spec: f.part_spec }] : [],
      ),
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
}
