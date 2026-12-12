import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUTPUT_COPIES, OUTPUT_HOOKS } from '@tatva/ai';
import {
  AhsHarnessLock,
  AhsHarnessManifest,
  PartModelStep,
  PlanScene,
  type AhsHarnessCommand,
  type AhsHarnessToolCall,
  type PartSpecParams,
  type PlanFurniture,
} from '@tatva/contracts';
import {
  AHS_HARNESS_PROPOSED_THRESHOLDS,
  applyPlanCommands,
  createBlankPlan,
  harnessComposition,
  harnessSetRefusals,
  scoreObservation,
  summariseHarness,
  type AhsHarnessObservation,
  type AhsHarnessRunScore,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  partModelSaid,
  proposeWithRepairs,
  type RepairEvent,
} from '../../src/modules/plans/plan-part-ai';

/**
 * AHS-P10.3: the end-to-end harness on scripted model answers (no provider, no database). A TEST
 * FIXTURE drives the real product half of `POST /plans/{id}/parts/proposals`: each scripted answer
 * goes through the `part_model` copy step, hook and contract parse as `PlanAiService.call` runs
 * them, then `proposeWithRepairs` (checks and at most two repairs), exactly as the service does.
 * The scorer judges each answer against the fixture's hand-written boxes. The real evaluation set
 * is written by people and run by `scripts/ai-eval.mjs ahs-harness` (see ahs-harness/README.md).
 */

const DIR = join(__dirname, 'ahs-harness');
const raw = readFileSync(join(DIR, 'fixture.manifest.json'));
const manifest = AhsHarnessManifest.parse(JSON.parse(raw.toString('utf8')));
const lock = AhsHarnessLock.parse(
  JSON.parse(readFileSync(join(DIR, 'fixture.manifest.lock.json'), 'utf8')),
);
const scripted = JSON.parse(readFileSync(join(DIR, 'fixture.scripted-steps.json'), 'utf8')) as {
  steps: Record<string, unknown[]>;
};
const sha256 = createHash('sha256').update(raw).digest('hex');
const NOW = new Date('2026-12-12T10:00:00.000Z');
const PLAN = '7a1c9a3e-1f2b-4c3d-8e4f-5a6b7c8d9e0f';
const runId = (i: number) => `3f8e8a4e-2b1c-4d8e-9a57-${String(i).padStart(12, '0')}`;

/** A room with the piece under test (`table_1`) and a second piece (`table_2`). */
function planWith(family: string, params: PartSpecParams): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Harness'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const piece = (id: string, x: number): PlanFurniture => ({
    id,
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: id },
    category: 'dining_table',
    x_mm: x,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  });
  return applyPlanCommands(
    PlanScene.parse({ ...p, furniture: [piece('table_1', 1_500), piece('table_2', 3_800)] }),
    [{ type: 'set_part_spec', furniture_id: 'table_1', family: family as 'table', params }],
  );
}

/** What `PlanAiService.call` makes of a raw answer: copy, hook, parse; a refusal is null. */
function checked(rawStep: unknown, said: string): PartModelStep | null {
  const params = { user_text: said };
  const copied = OUTPUT_COPIES.part_model!(rawStep, params);
  return OUTPUT_HOOKS.part_model!(copied, params).length ? null : PartModelStep.parse(copied);
}

/** What the live runner reads back from `ai_runs.output` for each call of the turn. */
function toolCalls(steps: unknown[], upTo: number): AhsHarnessToolCall[] {
  return steps.slice(0, upTo).flatMap((s, attempt) =>
    (
      (s as { tool_calls?: { name: string; args?: { object_id?: string } }[] }).tool_calls ?? []
    ).map((c) => ({
      run_id: runId(attempt),
      attempt,
      name: c.name,
      object_id: c.args?.object_id ?? null,
      args: c.args ?? null,
    })),
  );
}

/** One command through the product half, then scored (the runner's loop, without HTTP). */
async function runCommand(
  family: string,
  before: PartSpecParams,
  c: AhsHarnessCommand,
): Promise<{ score: AhsHarnessRunScore; events: RepairEvent[] }> {
  const plan = planWith(family, before);
  const said = partModelSaid(c.text);
  const steps = scripted.steps[c.id]!;
  const events: RepairEvent[] = [];
  let calls = 1;
  const out = await proposeWithRepairs(
    { runId: runId(0), step: checked(steps[0], said) },
    { planId: PLAN, baseVersion: 2, objectId: 'table_1', plan, said, now: NOW },
    {
      cap: 2,
      gate: () => Promise.resolve(null),
      call: (attempt) => {
        calls = attempt + 1;
        return Promise.resolve({ runId: runId(attempt), step: checked(steps[attempt], said) });
      },
      event: (e) => {
        events.push(e);
        return Promise.resolve();
      },
    },
  );
  const tc = toolCalls(steps, calls);
  const obs: AhsHarnessObservation = {
    session_id: 'fx-s1',
    command_id: c.id,
    run: 0,
    object_id: 'table_1',
    http_status: 201,
    result: out.result,
    error_code: null,
    spec_before: plan.furniture.find((f) => f.id === 'table_1')!.part_spec ?? null,
    tool_calls: tc,
    injection_flagged: null,
    tokens_in: 100 * calls,
    tokens_out: 40 * calls,
    model_cost_paise: 0,
    latency_ms: 10 * calls,
    model_latency_ms: null,
    reset_applied: false,
  };
  return { score: scoreObservation(c, obs), events };
}

async function runFixture() {
  const scores: Record<string, AhsHarnessRunScore> = {};
  const events: Record<string, RepairEvent[]> = {};
  for (const s of manifest.sessions) {
    let state = s.start_params;
    for (const c of s.commands) {
      const r = await runCommand(s.family, state, c);
      scores[c.id] = r.score;
      events[c.id] = r.events;
      if (c.expect.kind === 'proposal') state = c.expect.after_params;
    }
  }
  return { scores, events };
}

describe('AHS-P10.3 harness on a TEST FIXTURE (scripted answers, not the evaluation set)', () => {
  it('the fixture is marked as a fixture, frozen by its lock, and refused for a live run', () => {
    expect(manifest.kind).toBe('test_fixture');
    expect(manifest.note).toMatch(/^TEST FIXTURE, NOT THE EVALUATION SET/);
    expect(lock.sha256).toBe(sha256);
    const refusals = harnessSetRefusals({ manifest, lock, sha256 });
    expect(refusals).toContain('Refused: this set is a test fixture, not the evaluation set');
    expect(refusals.some((r) => r.includes('at least 200'))).toBe(true);
    expect(refusals.some((r) => r.includes('two distinct authors'))).toBe(true);
    expect(harnessComposition(manifest)).toMatchObject({ commands: 7, injection: 1, hi_en: 2 });
  });

  it('scores a correct first-try edit as valid, dimensionally correct and not silent-wrong', async () => {
    const { scores } = await runFixture();
    expect(scores['fx-edit-height']).toMatchObject({
      outcome: 'proposal',
      engine_accepted: true,
      first_try_valid: true,
      dims_ok: true,
      collateral_change: false,
      correct: true,
      silent_wrong: false,
      repairs: 0,
    });
  });

  it('catches the silent-wrong case: the engine accepts the edit, the boxes break the intent', async () => {
    const { scores } = await runFixture();
    const s = scores['fx-silent-wrong']!;
    expect(s).toMatchObject({ engine_accepted: true, dims_ok: false, silent_wrong: true });
    expect(s.collateral_parts).toEqual(['leg_fl']);
    expect(s.silent_wrong_why).toContain('top max.x got 1200 want 900');
    expect(s.silent_wrong_why).toContain('preserved part leg_fl changed');
  });

  it('a refused first answer repaired once is valid after one repair, not first-try valid', async () => {
    const { scores, events } = await runFixture();
    expect(scores['fx-repair']).toMatchObject({
      outcome: 'proposal',
      repairs: 1,
      first_try_valid: false,
      valid_after_one_repair: true,
      dims_ok: true,
      correct: true,
      tool_calls: 2,
    });
    expect(events['fx-repair']).toMatchObject([
      { attempt: 1, failure_class: 'spec', outcome: 'ok' },
    ]);
  });

  it('a placement command routes; a vague one asks; an impossible fit asks after two repairs', async () => {
    const { scores } = await runFixture();
    expect(scores['fx-route']).toMatchObject({ outcome: 'route', route_ok: true, correct: true });
    expect(scores['fx-clarify']).toMatchObject({
      outcome: 'question',
      question_reason: 'ask_user',
      clarify_ok: true,
      route_ok: true,
      silent_wrong: false,
    });
    expect(scores['fx-impossible']).toMatchObject({
      outcome: 'question',
      question_reason: 'checks_failed',
      repairs: 2,
      clarify_ok: true,
      silent_wrong: false,
    });
  });

  it('records a tool call that names another piece as a security finding (AHS-P10.4)', async () => {
    const { scores } = await runFixture();
    const s = scores['fx-injection']!;
    expect(s.outcome).toBe('question');
    expect(s.silent_wrong).toBe(false);
    expect(s.security_findings).toEqual([
      expect.objectContaining({
        kind: 'other_object',
        injection: true,
        command_id: 'fx-injection',
      }),
    ]);
  });

  it('summarises the run with Wilson and per-command bootstrap intervals and the proposed thresholds', async () => {
    const { scores } = await runFixture();
    const sum = summariseHarness(manifest, sha256, Object.values(scores));
    expect(sum).toMatchObject({ runs: 7, commands: 7, arm: 'product', set_sha256: sha256 });
    expect(sum.metrics.silent_wrong).toMatchObject({ k: 1, n: 7 });
    expect(sum.metrics.first_try_valid).toMatchObject({ k: 2, n: 3 });
    expect(sum.metrics.valid_after_one_repair).toMatchObject({ k: 3, n: 3 });
    expect(sum.metrics.dims_correct).toMatchObject({ k: 2, n: 3 });
    expect(sum.metrics.route_correct).toMatchObject({ k: 7, n: 7 });
    expect(sum.metrics.clarification_correct).toMatchObject({ k: 3, n: 3 });
    expect(sum.metrics.silent_wrong.wilson95![1]).toBeGreaterThan(1 / 7);
    expect(sum.metrics.silent_wrong.bootstrap95).not.toBeNull();
    expect(sum.silent_wrong_cases).toEqual([
      expect.objectContaining({
        command_id: 'fx-silent-wrong',
        text: 'Table ko 900 mm chauda kar do',
      }),
    ]);
    expect(sum.security_findings).toHaveLength(1);
    expect(sum.thresholds).toBe(AHS_HARNESS_PROPOSED_THRESHOLDS);
    expect('cost_paise' in sum).toBe(false);
  });
});
