import {
  PartSpecProposal,
  type PartCheckFinding,
  type PartCheckReport,
  type PartSpec,
  type PlanScene,
} from '@tatva/contracts';
import {
  applyPartCommand,
  COMPILER_VERSION,
  compilePart,
  specHash,
  validatePlan,
  type PartCommand,
} from '@tatva/design';
import type { EngineHandlers, EngineStepResult, WorkflowStepEvent } from '@tatva/ai';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors/api-error';

/**
 * AHS-P02.6: the API side of the engine-step executor (`runEngineSteps` in `@tatva/ai`) for part
 * models, and the pure core of approving a stored Tatva AI part proposal.
 *
 * The proposal is the one AHS-P02.7 part B stores on its `part_model` run (`ai_runs.output`, key
 * `part_proposal`, kind `proposal`). It is read here with a private schema around the existing
 * `PartSpecProposal`, so this code does not depend on part B's own types.
 */

/** The stored answer of a `part_model` run, only its proposal kind (questions are not approved). */
const StoredProposal = z.object({ kind: z.literal('proposal'), proposal: PartSpecProposal });

/** The proposal stored on a run's output, or null when the run holds none (or a question). */
export function storedProposal(output: unknown): PartSpecProposal | null {
  const raw =
    output && typeof output === 'object'
      ? (output as Record<string, unknown>).part_proposal
      : undefined;
  const parsed = StoredProposal.safeParse(raw);
  return parsed.success ? parsed.data.proposal : null;
}

/**
 * The command that makes a proposal's spec on the piece as it is now: `set_part_spec` for a piece
 * with no parts, `edit_part_params` (absolute values) for a piece with parts. Ids come from the
 * plan, never from the proposal alone: the piece must exist on the current version.
 */
export function proposalCommand(scene: PlanScene, p: PartSpecProposal): PartCommand {
  const piece = scene.furniture.find((f) => f.id === p.object_id);
  if (!piece) throw new ApiError('NOT_FOUND');
  if (!piece.part_spec)
    return {
      type: 'set_part_spec',
      furniture_id: piece.id,
      family: p.spec.family,
      params: p.spec.params,
      family_version: p.spec.family_version,
    };
  if (piece.part_spec.family !== p.spec.family) throw new ApiError('PART_PROPOSAL_EXPIRED');
  return { type: 'edit_part_params', furniture_id: piece.id, params: p.spec.params };
}

/**
 * Applies a stored proposal to the current scene on a copy, or refuses it. Refused with 409
 * `PART_PROPOSAL_EXPIRED` when it expired, was made on another version than the current one, or
 * no longer builds to the spec it showed (its spec hash differs). A part-spec refusal from the
 * command is thrown as it is, for the caller to map. Pure apart from hashing.
 */
export async function applyStoredProposal(
  scene: PlanScene,
  p: PartSpecProposal,
  currentVersion: number,
  now: Date,
): Promise<{ scene: PlanScene; command: PartCommand; spec: PartSpec }> {
  if (Date.parse(p.expires_at) <= now.getTime()) throw new ApiError('PART_PROPOSAL_EXPIRED');
  if (p.base_version !== currentVersion) throw new ApiError('PART_PROPOSAL_EXPIRED');
  // The stored spec must still be the spec the hash names (a run output is data, checked again).
  if ((await specHash(p.spec)) !== p.spec_hash) throw new ApiError('PART_PROPOSAL_EXPIRED');
  const command = proposalCommand(scene, p);
  const next = applyPartCommand(scene, command);
  const spec = next.furniture.find((f) => f.id === p.object_id)?.part_spec;
  if (!spec || (await specHash(spec)) !== p.spec_hash) throw new ApiError('PART_PROPOSAL_EXPIRED');
  return { scene: next, command, spec };
}

/** What the geom_eval step does for one piece: enqueue (or reuse) the AHS-P02.4 job. */
export type PreviewStep = (specHash: string) => Promise<EngineStepResult>;

/**
 * The three engine tools for one piece's spec. `compile_part_spec` runs the AHS-P02.3 compiler
 * (Manifold back end; the program stays in memory, never in an event). `geom_eval` is injected
 * (the AHS-P02.4 job). `part_checks` is a placeholder until AHS-P02.8: `validatePlan` on the scene
 * with the spec applied, plus the compiler's part-spec findings (layer 1). A refusal of the compiler
 * is the step's `refused` outcome with its rule ids, never its values.
 */
export function partEngineHandlers(input: {
  spec: PartSpec;
  /** The plan with the spec applied (the proposal on a copy, or the stored version). */
  scene: PlanScene;
  objectId: string;
  preview: PreviewStep;
}): EngineHandlers {
  let hash: string | null = null;
  const hashOf = async () => (hash ??= await specHash(input.spec));
  let layer1: PartCheckFinding[] = [];
  return {
    compile_part_spec: async () => {
      const h = await hashOf();
      const r = compilePart({ kind: 'spec', spec: input.spec }, 'manifold');
      layer1 = r.findings;
      const facts = { compiler_version: COMPILER_VERSION, spec_hash: h };
      if (!r.job)
        return {
          outcome: 'refused',
          reason: 'compile_refused',
          facts: { ...facts, rules: r.findings.map((f) => f.rule).slice(0, 20) },
        };
      return {
        outcome: 'ok',
        output: { expected: r.job.expected, findings: r.findings },
        facts,
      };
    },
    geom_eval: async () => input.preview(await hashOf()),
    part_checks: async () => {
      const h = await hashOf();
      const plan = validatePlan(input.scene).filter((f) => f.element_ids.includes(input.objectId));
      const report: PartCheckReport & { plan_findings: number; plan_errors: number } = {
        spec_hash: h,
        findings: layer1.slice(0, 200),
        plan_findings: plan.length,
        plan_errors: plan.filter((f) => f.severity === 'error').length,
      };
      return { outcome: 'ok', output: report, facts: { spec_hash: h, checks: 'layer1' } };
    },
  };
}

/** A runner the sink writes through (a transaction or the pool). */
interface Exec {
  execute: (q: ReturnType<typeof sql>) => Promise<unknown>;
}

/**
 * Writes each step event as one `ai_run_events` row under the parent run. A preview of a person's
 * own stored piece has no run (`ai_run_events.run_id` is required): its audit is the
 * `geometry_jobs` row, so the sink keeps nothing.
 */
export function aiRunEventSink(db: Exec, runId: string | null) {
  return async (e: WorkflowStepEvent): Promise<void> => {
    if (!runId) return;
    await db.execute(sql`
      INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
      VALUES (${runId}, ${e.step}, ${e.started_at.toISOString()}::timestamptz,
              ${e.finished_at.toISOString()}::timestamptz, ${e.outcome}, ${e.latency_ms},
              ${JSON.stringify(e.detail)}::jsonb)`);
  };
}
