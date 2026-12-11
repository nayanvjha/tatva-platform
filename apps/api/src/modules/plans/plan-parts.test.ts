import { planWorkflowById, runEngineSteps, type WorkflowStepEvent } from '@tatva/ai';
import {
  ApplyPartCommandsResult,
  PartSpecProposal,
  PartsView,
  PlanScene,
  type ApplyPartCommands,
  type PartCheckReport,
  type PartSpec,
  type PartSpecParams,
  type PlanFurniture,
} from '@tatva/contracts';
import {
  applyPartCommand,
  applyPlanCommands,
  compilePart,
  createBlankPlan,
  inspectBoxes,
  PART_CHECKS_VERSION,
  partDiff,
  planPartCommandsWithDiff,
  specHash,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';
import {
  aiRunEventSink,
  applyStoredProposal,
  partEngineHandlers,
  proposalCommand,
} from './plan-part-steps';
import { builtInspections } from './plan-part-records';
import { PlanPartsService } from './plan-parts.service';

// AHS-P03.2: the `/parts/apply` allow-list, the refusals and the diff in the answer, without a
// database (the route end to end is `test/plan-parts.e2e.test.ts`).

function plan(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Parts'), [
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
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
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
  };
  return applyPlanCommands(PlanScene.parse({ ...p, furniture: [table] }), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
    },
  ]);
}

const body = (commands: Record<string, unknown>[], object_id = 'table_1'): ApplyPartCommands => ({
  base_version: 1,
  object_id,
  commands: commands as ApplyPartCommands['commands'],
});
const DIM = {
  type: 'set_part_dimension',
  furniture_id: 'table_1',
  part_id: 'top',
  axis: 'x',
  value_mm: 1400,
};
const apiError = (fn: () => unknown): ApiError => {
  try {
    fn();
  } catch (e) {
    const err = e instanceof ApiError ? e : (PlanPartsService.refusal(e) as ApiError);
    expect(err).toBeInstanceOf(ApiError);
    return err;
  }
  throw new Error('expected a refusal');
};
const details = (e: ApiError) => ({ code: e.code, details: e.details });

describe('/parts/apply allow-list (AHS-P03.2)', () => {
  it('takes set_part_dimension, move_furniture and rotate_furniture', () => {
    const cs = PlanPartsService.commands(
      body([
        DIM,
        { type: 'move_furniture', id: 'table_1', by: { dx_mm: 100, dy_mm: 0 } },
        { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 },
      ]),
    );
    expect(cs.map((c) => c.type)).toEqual([
      'set_part_dimension',
      'move_furniture',
      'rotate_furniture',
    ]);
  });

  it('points adding, resizing and removing a piece at the plan commands; refuses unknown types', () => {
    for (const type of ['add_furniture', 'resize_furniture', 'remove_furniture']) {
      const e = details(apiError(() => PlanPartsService.commands(body([{ type, id: 'table_1' }]))));
      expect(e.code).toBe('PART_SPEC_INVALID');
      expect(e.details).toEqual({ rule: 'part.route_placement', param: null });
    }
    const odd = details(apiError(() => PlanPartsService.commands(body([{ type: 'delete_plan' }]))));
    expect(odd.details).toMatchObject({ rule: 'part.unknown_command' });
  });

  it('a transform or dimension on another piece is part.object_mismatch; a bad value is VALIDATION_FAILED', () => {
    const move = details(
      apiError(() =>
        PlanPartsService.commands(
          body([{ type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 90 }]),
        ),
      ),
    );
    expect(move.details).toEqual({ rule: 'part.object_mismatch', param: 'id' });
    const dim = details(
      apiError(() => PlanPartsService.commands(body([{ ...DIM, furniture_id: 'sofa_1' }]))),
    );
    expect(dim.details).toEqual({ rule: 'part.object_mismatch', param: 'furniture_id' });
    const big = details(
      apiError(() => PlanPartsService.commands(body([{ ...DIM, value_mm: 6001 }]))),
    );
    expect(big.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(big.details)).not.toContain('6001');
  });

  it('a leg height has two driving params: PART_SPEC_INVALID part.no_driving_param, value not echoed', () => {
    const cs = PlanPartsService.commands(
      body([{ ...DIM, part_id: 'leg_fl', axis: 'z', value_mm: 777 }]),
    );
    const e = details(apiError(() => planPartCommandsWithDiff(plan(), 'table_1', cs)));
    expect(e.code).toBe('PART_SPEC_INVALID');
    expect(e.details).toEqual({ rule: 'part.no_driving_param', param: 'axis' });
    expect(JSON.stringify(e)).not.toContain('777');
  });
});

describe('the answer carries the diff (AHS-P03.2)', () => {
  it('the apply result with the diff parses, and a replay recomputes the same rows from the two versions', async () => {
    const before = plan();
    const b = body([DIM]);
    const out = planPartCommandsWithDiff(before, 'table_1', PlanPartsService.commands(b));
    const first = ApplyPartCommandsResult.parse({
      version: 2,
      validation_record_ids: [],
      diff: out.diff,
      piece: out.piece,
    });
    expect(first.diff.map((r) => r.part_id)).toEqual(['top', 'leg_br', 'leg_fr']);
    expect(first.diff[0]).toMatchObject({
      change: 'changed',
      params_changed: ['overall_width'],
      bbox_before: { min: [0, 0, 425], max: [1200, 600, 450] },
      bbox_after: { min: [0, 0, 425], max: [1400, 600, 450] },
    });
    expect(first.piece).toMatchObject({ envelope_after: [1400, 600, 450], spec_changed: true });

    // The replay path reads versions 1 and 2 (a stub stands in for the database here). The
    // stored scenes are fresh copies, as a database read gives, never the same objects.
    const PLAN_ID = '00000000-0000-4000-8000-000000000001';
    const stub = (a: PlanScene, z: PlanScene) =>
      ({
        execute: () =>
          Promise.resolve([
            { version: 1, scene: structuredClone(a) },
            { version: 2, scene: structuredClone(z) },
          ]),
      }) as unknown as Runner;
    expect(await PlanPartsService.replayed(stub(before, out.plan), PLAN_ID, b, 2)).toEqual(first);

    // A move alone: no part rows, spec unchanged, and the replay says the same.
    const mb = body([{ type: 'move_furniture', id: 'table_1', by: { dx_mm: 300, dy_mm: 0 } }]);
    const moved = planPartCommandsWithDiff(before, 'table_1', PlanPartsService.commands(mb));
    const moveFirst = ApplyPartCommandsResult.parse({
      version: 2,
      validation_record_ids: [],
      diff: moved.diff,
      piece: moved.piece,
    });
    expect(moveFirst.diff).toEqual([]);
    expect(moveFirst.piece).toMatchObject({ spec_changed: false, footprint_changed: true });
    expect(await PlanPartsService.replayed(stub(before, moved.plan), PLAN_ID, mb, 2)).toEqual(
      moveFirst,
    );

    // A no-change answer (version = base) replays as an empty diff without reading.
    const none = await PlanPartsService.replayed(stub(before, before), PLAN_ID, b, 1);
    expect(none).toEqual({ version: 1, validation_record_ids: [], diff: [], piece: null });
  });
});

/* eslint-disable @typescript-eslint/require-await -- stub handlers keep the async handler shape */
/**
 * AHS-P02.6, no database: the approve core (a stored proposal re-built on the current version and
 * refused when stale), the part engine handlers, and the two benchmark walks of the prompt
 * (section 21). The approve and reject routes against the real database are in
 * `test/plan-part-approve.e2e.test.ts` (CI).
 */
const STEP1 = {
  overall_width: 1200,
  overall_depth: 600,
  table_height: 450,
  top_thickness: 25,
  leg_section: 50,
  leg_centre_offset: 50,
};
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };
// The AHS-P02.3 table goldens (packages/design/src/plan/parts/compile.test.ts).
const GOLDENS: Record<string, PartSpecParams> = {
  table_1200x600x750: { ...STEP1, table_height: 750 },
  nl_trial_step1: STEP1,
  nl_trial_step2: { ...STEP1, ...DRAWER },
  nl_trial_step3: { ...STEP1, ...DRAWER, corner_radius: 30 },
  nl_trial_step4: { ...STEP1, ...DRAWER, corner_radius: 30, table_height: 500 },
  nl_trial_step5: { ...STEP1, ...DRAWER, corner_radius: 30, table_height: 500, leg_section: 35 },
};
// nl-trial step 2 per-part boxes, frame L, mm (packages/design/src/plan/parts/__fixtures__/nl-trial.ts).
const NL_STEP2: Record<string, [number[], number[]]> = {
  top: [
    [0, 0, 425],
    [1200, 600, 450],
  ],
  leg_br: [
    [1125, 25, 0],
    [1175, 75, 425],
  ],
  leg_bl: [
    [25, 25, 0],
    [75, 75, 425],
  ],
  leg_fr: [
    [1125, 525, 0],
    [1175, 575, 425],
  ],
  leg_fl: [
    [25, 525, 0],
    [75, 575, 425],
  ],
  drawer: [
    [350, 50, 325],
    [850, 550, 425],
  ],
};

const PLAN_ID = '0b7c8f0e-6a55-4d39-9d4b-0f3a8d2a0c11';
const RUN_ID = '5d3e2b1a-9c8f-4e7d-8a6b-1c2d3e4f5a6b';
const NOW = new Date('2026-12-11T10:00:00.000Z');

function scene(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Dining flat'), [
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
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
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
  };
  return PlanScene.parse({ ...p, furniture: [table] });
}

/** The table with the nl-trial step 1 spec (what a first proposal made). */
const withStep1 = () =>
  applyPartCommand(scene(), {
    type: 'set_part_spec',
    furniture_id: 'table_1',
    family: 'table',
    params: STEP1,
  });

/** nl-trial step 2 "add a drawer", as the stored proposal of a `part_model` run. */
async function drawerProposal(over: Partial<PartSpecProposal> = {}): Promise<PartSpecProposal> {
  const after = applyPartCommand(withStep1(), {
    type: 'edit_part_params',
    furniture_id: 'table_1',
    params: DRAWER,
  });
  const spec = after.furniture[0]!.part_spec!;
  return PartSpecProposal.parse({
    proposal_id: RUN_ID,
    plan_id: PLAN_ID,
    base_version: 2,
    object_id: 'table_1',
    spec,
    spec_hash: await specHash(spec),
    diff: partDiff(withStep1().furniture[0]!.part_spec, spec),
    missing: [],
    expires_at: '2026-12-11T10:30:00.000Z',
    ...over,
  });
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err instanceof ApiError ? err.code : String(err);
  }
};

const boxesOf = (spec: PartSpec) => {
  const r = compilePart({ kind: 'spec', spec }, 'manifold');
  expect(r.job).not.toBeNull();
  return r.job!.expected;
};

describe('AHS-P02.6 stored proposal', () => {
  it('re-resolves the piece on the current version: set_part_spec without parts, edit_part_params with', async () => {
    const p = await drawerProposal();
    expect(proposalCommand(scene(), p).type).toBe('set_part_spec');
    expect(proposalCommand(withStep1(), p)).toEqual({
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: p.spec.params,
    });
    const gone = PlanScene.parse({ ...withStep1(), furniture: [] });
    expect(await code(Promise.resolve().then(() => proposalCommand(gone, p)))).toBe('NOT_FOUND');
  });

  it('benchmark: approving the stored "add drawer" proposal yields the nl-trial step 2 part boxes', async () => {
    const p = await drawerProposal();
    const out = await applyStoredProposal(withStep1(), p, 2, NOW);
    expect(out.command.type).toBe('edit_part_params');
    expect(await specHash(out.spec)).toBe(p.spec_hash);
    const boxes = boxesOf(out.spec);
    expect(Object.keys(boxes).sort()).toEqual(Object.keys(NL_STEP2).sort());
    for (const [id, [min, max]] of Object.entries(NL_STEP2)) {
      boxes[id]![0].forEach((v, k) => expect(Math.abs(v - min[k]!)).toBeLessThanOrEqual(0.01));
      boxes[id]![1].forEach((v, k) => expect(Math.abs(v - max[k]!)).toBeLessThanOrEqual(0.01));
    }
    // Only the piece changed.
    expect(out.scene.rooms).toEqual(withStep1().rooms);
  });

  it('refuses an expired proposal, one made on another version, and one whose spec no longer matches its hash', async () => {
    const p = await drawerProposal();
    expect(
      await code(applyStoredProposal(withStep1(), { ...p, expires_at: NOW.toISOString() }, 2, NOW)),
    ).toBe('PART_PROPOSAL_EXPIRED');
    expect(await code(applyStoredProposal(withStep1(), p, 3, NOW))).toBe('PART_PROPOSAL_EXPIRED');
    expect(
      await code(applyStoredProposal(withStep1(), { ...p, spec_hash: 'f'.repeat(64) }, 2, NOW)),
    ).toBe('PART_PROPOSAL_EXPIRED');
  });

  it('refuses when the piece moved on so the same params no longer build the shown spec', async () => {
    const p = await drawerProposal();
    // Someone rounded the corners since: the edit keeps them, so the result is not the shown spec.
    const moved = applyPartCommand(withStep1(), {
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { corner_radius: 30 },
    });
    expect(await code(applyStoredProposal(moved, p, 2, NOW))).toBe('PART_PROPOSAL_EXPIRED');
  });

  it('a part-spec refusal of the command is thrown for the service to map (never applied)', async () => {
    const locked = PlanScene.parse({
      ...withStep1(),
      furniture: withStep1().furniture.map((f) => ({ ...f, locked: true })),
    });
    const err = await applyStoredProposal(locked, await drawerProposal(), 2, NOW).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe('AHS-P02.6 part engine steps', () => {
  const done = async (hash: string) => ({
    outcome: 'ok' as const,
    output: { job_id: RUN_ID, status: 'done', spec_hash: hash },
    facts: { executor_id: 'manifold', executor_version: 'test' },
  });

  it('benchmark: geometry_preview on every table golden gives one done job and a check report', async () => {
    for (const [name, params] of Object.entries(GOLDENS)) {
      const next = applyPartCommand(scene(), {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params,
      });
      const spec = next.furniture[0]!.part_spec!;
      const jobs: string[] = [];
      const events: WorkflowStepEvent[] = [];
      const r = await runEngineSteps(
        planWorkflowById('geometry_preview', { inputHash: name }),
        partEngineHandlers({
          spec,
          scene: next,
          objectId: 'table_1',
          preview: async (h) => {
            jobs.push(h);
            return done(h);
          },
        }),
        { sink: (e) => void events.push(e), facts: { plan_version: 2 } },
      );
      expect(r.status, name).toBe('done');
      expect(jobs).toEqual([await specHash(spec)]);
      expect(r.outputs.preview_artefacts).toMatchObject({ status: 'done' });
      // AHS-P02.8: the real checks; no inspection in the job yet, so layer 2 is incomplete.
      expect(r.outputs.check_report).toMatchObject({
        status: 'incomplete',
        checks_version: PART_CHECKS_VERSION,
        pieces: [{ object_id: 'table_1', layers: [1, 3] }],
      });
      expect(
        (r.outputs.check_report as PartCheckReport).findings.filter((f) => f.severity === 'error'),
      ).toEqual([]);
      expect(events.map((e) => [e.step, e.outcome])).toEqual([
        ['compile', 'ok'],
        ['preview', 'ok'],
        ['checks', 'ok'],
      ]);
      expect(events[0]!.detail).toMatchObject({
        tool: 'compile_part_spec',
        compiler_version: 'parts-compiler@1',
        spec_hash: jobs[0],
        plan_version: 2,
      });
      // The program text never reaches an event.
      expect(JSON.stringify(events)).not.toContain('"op"');
    }
  });

  it('AHS-P02.8: a built preview carries its inspection into part_checks (layer 2), which passes', async () => {
    const next = applyPartCommand(scene(), {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: Object.values(GOLDENS)[0]!,
    });
    const spec = next.furniture[0]!.part_spec!;
    const job = compilePart({ kind: 'spec', spec }, 'manifold').job!;
    const inspection = inspectBoxes(job.expected, { id: 'fake', version: 'test' });
    const run = (report: typeof inspection) =>
      runEngineSteps(
        planWorkflowById('geometry_preview', { inputHash: 'p028' }),
        partEngineHandlers({
          spec,
          scene: next,
          objectId: 'table_1',
          preview: async (h) => ({
            outcome: 'ok' as const,
            output: { job_id: RUN_ID, status: 'done', spec_hash: h, inspection: report },
          }),
        }),
        { sink: () => undefined },
      );
    const ok = await run(inspection);
    expect(ok.outputs.check_report).toMatchObject({
      status: 'pass',
      pieces: [{ layers: [1, 2, 3] }],
    });
    const broken = await run({
      ...inspection,
      parts: inspection.parts.map((p) => (p.part_id === 'top' ? { ...p, faces: 30_000 } : p)),
    });
    expect(broken.status).toBe('done');
    expect(broken.outputs.check_report).toMatchObject({
      status: 'fail',
      findings: [expect.objectContaining({ rule_id: 'G-09', part_id: 'top' })],
    });
  });

  it('AHS-P02.8: approve refuses a built preview that failed a layer 2 check; no preview passes as incomplete', async () => {
    const next = applyPartCommand(scene(), {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: Object.values(GOLDENS)[0]!,
    });
    const spec = next.furniture[0]!.part_spec!;
    const job = compilePart({ kind: 'spec', spec }, 'manifold').job!;
    const good = inspectBoxes(job.expected, { id: 'fake', version: 'test' });
    const tx = (inspection: unknown) =>
      ({
        execute: () => Promise.resolve(inspection === null ? [] : [{ inspection }]),
      }) as unknown as Parameters<typeof PlanPartsService.approveChecks>[0];
    const check = (inspection: unknown) =>
      PlanPartsService.approveChecks(tx(inspection), PLAN_ID, next, 'table_1', 'h');
    // No preview built: approve proceeds; the inspection is incomplete.
    const none = await check(null);
    expect(none.status).toBe('incomplete');
    expect(none.pieces[0]!.layers).toEqual([1, 3]);
    // A built preview that passes: approve proceeds.
    expect((await check(good)).status).toBe('pass');
    // A built preview that failed a layer 2 check: 409 PART_CHECKS_FAILED with the finding ids.
    const bad = {
      ...good,
      parts: good.parts.map((p) => (p.part_id === 'top' ? { ...p, faces: 30_000 } : p)),
    };
    const err = await check(bad).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('PART_CHECKS_FAILED');
    expect((err as ApiError).details).toEqual({ finding_ids: ['G-09:table_1:top'] });
  });

  it('benchmark: furniture_model_edit with the stored "add drawer" proposal reaches awaiting_approval', async () => {
    const p = await drawerProposal();
    const applied = await applyStoredProposal(withStep1(), p, 2, NOW);
    const events: WorkflowStepEvent[] = [];
    const r = await runEngineSteps(
      planWorkflowById('furniture_model_edit', { inputHash: p.spec_hash }),
      partEngineHandlers({
        spec: p.spec,
        scene: applied.scene,
        objectId: 'table_1',
        preview: done,
      }),
      {
        sink: (e) => void events.push(e),
        provided: { proposal: p },
        facts: { spec_hash: p.spec_hash, plan_version: 2 },
      },
    );
    expect(r).toMatchObject({ status: 'awaiting_approval', stopped_at: 'approve' });
    expect(events.map((e) => [e.step, e.outcome])).toEqual([
      ['proposal', 'reused'],
      ['compile', 'ok'],
      ['preview', 'ok'],
      ['checks', 'ok'],
    ]);
  });

  it('a compiler refusal is the compile step refused with rule ids only', async () => {
    const p = await drawerProposal();
    const broken = { ...p.spec, parts: [] } as unknown as PartSpec;
    const events: WorkflowStepEvent[] = [];
    const r = await runEngineSteps(
      planWorkflowById('geometry_preview', { inputHash: 'x' }),
      partEngineHandlers({ spec: broken, scene: scene(), objectId: 'table_1', preview: done }),
      { sink: (e) => void events.push(e) },
    );
    expect(r).toMatchObject({ status: 'refused', stopped_at: 'compile' });
    expect(events[0]!.detail.reason).toBe('compile_refused');
  });

  it('the event sink writes nothing without a parent run, and one row per event with one', async () => {
    const calls: unknown[] = [];
    const db = { execute: async (q: unknown) => void calls.push(q) };
    const e: WorkflowStepEvent = {
      step: 'compile',
      started_at: NOW,
      finished_at: NOW,
      outcome: 'ok',
      latency_ms: 0,
      detail: {
        executor: 'engine',
        tool: 'compile_part_spec',
        spec_hash: null,
        plan_version: null,
        executor_id: null,
        executor_version: null,
        compiler_version: null,
      },
    };
    await aiRunEventSink(db, null)(e);
    expect(calls).toHaveLength(0);
    await aiRunEventSink(db, RUN_ID)(e);
    expect(calls).toHaveLength(1);
  });
});

describe('AHS-P03.3 GET /plans/{id}/parts carries the checks', () => {
  const modelled = () =>
    applyPartCommand(scene(), {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: Object.values(GOLDENS)[0]!,
    });

  it('could not check without a preview, measured from a built preview, and parses', () => {
    const next = modelled();
    const none = PartsView.parse(PlanPartsService.view(PLAN_ID, 2, next));
    expect(none.pieces[0]!.checks).toMatchObject({
      object_id: 'table_1',
      summary: 'could_not_check',
      measured_from: 'spec',
      label: 'Geometry preview, not manufacturing-ready',
    });
    const spec = next.furniture[0]!.part_spec!;
    const job = compilePart({ kind: 'spec', spec }, 'manifold').job!;
    const inspection = inspectBoxes(job.expected, { id: 'fake', version: 'test' });
    const built = PartsView.parse(PlanPartsService.view(PLAN_ID, 2, next, { table_1: inspection }));
    expect(built.pieces[0]!.checks).toMatchObject({ measured_from: 'preview' });
    expect(built.pieces[0]!.checks!.layers).toEqual([1, 2, 3]);
    // A plan with no modelled piece lists nothing.
    expect(PlanPartsService.view(PLAN_ID, 1, scene()).pieces).toEqual([]);
  });

  it("reads each piece's newest preview of its own spec in one query, never another spec's", async () => {
    const next = modelled();
    const spec = next.furniture[0]!.part_spec!;
    const hash = await specHash(spec);
    const job = compilePart({ kind: 'spec', spec }, 'manifold').job!;
    const inspection = inspectBoxes(job.expected, { id: 'fake', version: 'test' });
    const queries: unknown[] = [];
    const db = {
      execute: async (q: unknown) => {
        queries.push(q);
        return [
          { object_id: 'table_1', spec_hash: 'f'.repeat(64), inspection },
          { object_id: 'table_1', spec_hash: hash, inspection: JSON.stringify(inspection) },
          { object_id: 'sofa_1', spec_hash: hash, inspection: { not: 'a report' } },
        ];
      },
    };
    const got = await builtInspections(db, PLAN_ID, [
      { objectId: 'table_1', specHash: hash },
      { objectId: 'sofa_1', specHash: hash },
    ]);
    expect(queries).toHaveLength(1);
    expect([...got.keys()]).toEqual(['table_1']);
    expect(got.get('table_1')).toEqual(inspection);
    expect((await builtInspections(db, PLAN_ID, [])).size).toBe(0);
    expect(queries).toHaveLength(1);
  });
});
