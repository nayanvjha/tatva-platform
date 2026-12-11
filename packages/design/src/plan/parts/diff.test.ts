import {
  ApplyPartCommandsResult,
  PartApplyCommandInput,
  PartDiffRow,
  PartSpec,
  type PartSpecPart,
  PlanScene,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { furnitureFootprint } from '../furniture/clearance';
import { FurnitureCommandError } from '../furniture/commands';
import { applyPlanCommands } from '../index';
import { planWithTable } from './__fixtures__/plan-with-table';
import {
  assertPartApplyCommandType,
  diffPartSpecs,
  type PartApplyCommand,
  pieceChange,
  planPartCommandsWithDiff,
  planPartDiff,
} from './diff';
import { PartSpecError } from './errors';
import { partDiff } from './proposal';
import { specHash } from './spec-hash';

// AHS-P03.2: the part-by-part diff, the apply wrapper and the piece transforms.

const STEP1 = { overall_width: 1200, overall_depth: 600, table_height: 450 };
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };
const LEGS = ['leg_bl', 'leg_br', 'leg_fl', 'leg_fr'];

/** nl-trial step 3: the table with a drawer and rounded corners (the plan before step 4). */
function step3(): PlanScene {
  return applyPlanCommands(planWithTable(), [
    { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params: STEP1 },
    { type: 'edit_part_params', furniture_id: 'table_1', params: DRAWER },
    { type: 'edit_part_params', furniture_id: 'table_1', params: { corner_radius: 30 } },
  ]);
}
const run = (p: PlanScene, ...commands: PartApplyCommand[]) =>
  planPartCommandsWithDiff(p, 'table_1', commands);
const edit = (params: Record<string, number>): PartApplyCommand => ({
  type: 'edit_part_params',
  furniture_id: 'table_1',
  params,
});
const specOf = (p: PlanScene, id = 'table_1') => p.furniture.find((f) => f.id === id)!.part_spec!;
const refused = (fn: () => unknown, rule: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    expect((e as PartSpecError).rule).toBe(rule);
    return;
  }
  throw new Error(`expected ${rule}`);
};
const sub = (a: readonly number[], b: readonly number[]) => a.map((v, i) => v - b[i]!);

describe('diffPartSpecs: nl-trial steps 4 and 5', () => {
  it('step 4 (height +50 mm): top and drawer a pure +50 mm z move, legs +50 mm in size z, nothing else', () => {
    const before = step3();
    const out = run(before, edit({ table_height: 500 }));
    expect(out.diff.map((r) => r.part_id).sort()).toEqual(['drawer', 'top', ...LEGS].sort());
    for (const r of out.diff) {
      expect(r.change).toBe('changed');
      expect(r.params_changed).toEqual(['table_height']);
      expect(r.finish_before).toBeNull();
      expect(r.finish_after).toBeNull();
      const dMin = sub(r.bbox_after!.min, r.bbox_before!.min);
      const dMax = sub(r.bbox_after!.max, r.bbox_before!.max);
      if (r.part_id === 'top' || r.part_id === 'drawer') {
        expect(dMin, r.part_id).toEqual([0, 0, 50]);
        expect(dMax, r.part_id).toEqual([0, 0, 50]);
        expect(r.fields).toEqual(['frame']);
      } else {
        expect(dMin, r.part_id).toEqual([0, 0, 0]);
        expect(dMax, r.part_id).toEqual([0, 0, 50]);
        expect(r.fields).toEqual(['ops']);
      }
    }
    expect(out.piece).toMatchObject({
      object_id: 'table_1',
      envelope_before: [1200, 600, 450],
      envelope_after: [1200, 600, 500],
      spec_changed: true,
      footprint_changed: false,
      clearance_shortfall: null,
    });
    for (const r of out.diff) PartDiffRow.parse(r);
  });

  it('step 5 (thinner legs, top unchanged): the diff lists the legs only', () => {
    const before = run(step3(), edit({ table_height: 500 })).plan;
    const out = run(before, edit({ leg_section: 35 }));
    expect(out.diff.map((r) => r.part_id)).toEqual(LEGS);
    for (const r of out.diff) {
      expect(r.params_changed).toEqual(['leg_section']);
      const b = r.bbox_after!;
      expect([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]).toEqual([
        35, 35, 475,
      ]);
    }
    // The same edit said as a part size gives the same rows.
    const viaDim = run(before, {
      type: 'set_part_dimension',
      furniture_id: 'table_1',
      part_id: 'leg_fl',
      axis: 'x',
      value_mm: 35,
    });
    expect(viaDim.diff).toEqual(out.diff);
    expect(viaDim.plan).toEqual(out.plan);
  });

  it('an added drawer, a finish and a cleared spec give added, changed and removed rows', () => {
    const one = applyPlanCommands(planWithTable(), [
      { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params: STEP1 },
    ]);
    const added = run(one, edit(DRAWER));
    expect(added.diff).toEqual([
      {
        part_id: 'drawer',
        change: 'added',
        fields: [],
        bbox_before: null,
        bbox_after: { min: [350, 50, 325], max: [850, 550, 425] },
        params_changed: ['drawer_width', 'drawer_depth', 'drawer_height'],
        finish_before: null,
        finish_after: null,
      },
    ]);
    const fin = run(added.plan, {
      type: 'set_part_finish',
      furniture_id: 'table_1',
      part_id: 'top',
      finish_id: 'oak-natural',
    });
    expect(fin.diff).toEqual([
      expect.objectContaining({
        part_id: 'top',
        change: 'changed',
        fields: ['finish_id'],
        params_changed: [],
        finish_before: null,
        finish_after: 'oak-natural',
      }),
    ]);
    expect(fin.diff[0]!.bbox_before).toEqual(fin.diff[0]!.bbox_after);
    const cleared = run(fin.plan, { type: 'clear_part_spec', furniture_id: 'table_1' });
    expect(cleared.diff.map((r) => [r.part_id, r.change])).toEqual(
      ['top', ...LEGS, 'drawer'].map((id) => [id, 'removed']),
    );
    expect(cleared.diff[0]).toMatchObject({ finish_before: 'oak-natural', bbox_after: null });
    expect(cleared.piece).toMatchObject({ envelope_after: null, spec_changed: true });
  });

  it('partDiff (proposals) is the same function; an unchanged spec has no rows', () => {
    const p = step3();
    const next = run(p, edit({ table_height: 500 })).plan;
    expect(partDiff(specOf(p), specOf(next))).toEqual(diffPartSpecs(specOf(p), specOf(next)));
    expect(diffPartSpecs(specOf(p), specOf(p))).toEqual([]);
  });

  it('nothing changed: the same plan, no rows, no piece change; the result shape parses', () => {
    const p = step3();
    const out = run(p, edit({ table_height: 500 }));
    expect(out.plan).not.toBe(p);
    const same = run(p, {
      type: 'set_part_dimension',
      furniture_id: 'table_1',
      part_id: 'top',
      axis: 'x',
      value_mm: 1200,
    });
    expect(same.plan).toBe(p);
    expect(same.diff).toEqual([]);
    expect(same.piece).toBeNull();
    ApplyPartCommandsResult.parse({
      version: 2,
      validation_record_ids: [],
      diff: out.diff,
      piece: out.piece,
    });
  });
});

/** RT-2, the chiral desk (AHS-P02.3 compile test): a return on the left, in front of the top. */
function deskPlan(): PlanScene {
  const part = (id: string, at: [number, number, number], size: [number, number, number]) =>
    ({
      id,
      role: id === 'leg' ? 'leg' : 'top',
      frame: { at, rot_z_deg: 0 },
      ops: [{ op: 'box', size }],
      finish_id: null,
      board_mm: id === 'leg' ? null : 25,
      grain: 'length',
    }) as PartSpecPart;
  const spec = PartSpec.parse({
    schema: 'part-spec-1',
    family: 'desk',
    family_version: 'desk@1',
    params: {},
    parts: [
      part('top', [0, 0, 725], [1600, 700, 25]),
      part('return', [0, 700, 725], [500, 600, 25]),
      part('leg', [0, 1250, 0], [50, 50, 725]),
    ],
    envelope: [1600, 1300, 750],
  });
  const p = planWithTable();
  const f = p.furniture[0]!;
  return PlanScene.parse({
    ...p,
    furniture: [
      {
        ...f,
        id: 'desk_1',
        category: 'desk',
        size: { ...f.size, width_mm: 1600, depth_mm: 1300, height_mm: 750, source: 'user' },
        part_spec: spec,
      },
    ],
  });
}

const bounds = (poly: readonly { x: number; y: number }[]) => ({
  minX: Math.min(...poly.map((q) => q.x)),
  maxX: Math.max(...poly.map((q) => q.x)),
  minY: Math.min(...poly.map((q) => q.y)),
  maxY: Math.max(...poly.map((q) => q.y)),
});

describe('piece transforms on a spec piece', () => {
  it('chiral desk rotate 90 and 270: spec and hash unchanged, footprint is furnitureFootprint of the turned envelope', async () => {
    const p = deskPlan();
    const hash = await specHash(specOf(p, 'desk_1'));
    for (const rotation_deg of [90, 270] as const) {
      const out = planPartCommandsWithDiff(p, 'desk_1', [
        { type: 'rotate_furniture', id: 'desk_1', rotation_deg },
      ]);
      const f = out.plan.furniture[0]!;
      expect(f.rotation_deg).toBe(rotation_deg);
      expect(f.part_spec).toBe(specOf(p, 'desk_1'));
      expect(await specHash(f.part_spec!)).toBe(hash);
      expect(out.diff).toEqual([]);
      expect(out.piece).toMatchObject({
        spec_changed: false,
        footprint_changed: true,
        envelope_before: [1600, 1300, 750],
        envelope_after: [1600, 1300, 750],
        clearance_shortfall: false,
      });
      // A quarter turn about the centre: the envelope's width and depth swap on the plan.
      const b = bounds(furnitureFootprint(f));
      expect(Math.round(b.maxX - b.minX)).toBe(1300);
      expect(Math.round(b.maxY - b.minY)).toBe(1600);
      expect(Math.round((b.minX + b.maxX) / 2)).toBe(f.x_mm);
      expect(Math.round((b.minY + b.maxY) / 2)).toBe(f.y_mm);
      // Local geometry is untouched, so the return stays on the left (chirality kept, no mirror).
      expect(f.part_spec!.parts.find((x) => x.id === 'return')!.frame.at).toEqual([0, 700, 725]);
    }
  });

  it('a move changes the place only; the spec and its hash stay', async () => {
    const p = step3();
    const out = run(p, { type: 'move_furniture', id: 'table_1', by: { dx_mm: 300, dy_mm: 0 } });
    expect(out.diff).toEqual([]);
    expect(await specHash(specOf(out.plan))).toBe(await specHash(specOf(p)));
    expect(out.piece).toMatchObject({
      at_before: { x_mm: 2500, y_mm: 2000, rotation_deg: 0 },
      at_after: { x_mm: 2800, y_mm: 2000, rotation_deg: 0 },
      spec_changed: false,
      footprint_changed: true,
    });
  });

  it('pieceChange and planPartDiff compare specs by value (a replay reads fresh copies)', () => {
    const p = step3();
    const out = run(p, { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 });
    const again = pieceChange(structuredClone(p), structuredClone(out.plan), 'table_1');
    expect(again).toEqual(out.piece);
    expect(again).toMatchObject({ spec_changed: false });
    expect(planPartDiff(structuredClone(p), structuredClone(out.plan), 'table_1')).toEqual([]);
  });

  it('refuses a transform on a piece without parts, another piece, and a locked piece', () => {
    refused(
      () => run(planWithTable(), { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 }),
      'part.no_spec',
    );
    refused(
      () => run(step3(), { type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 90 }),
      'part.object_mismatch',
    );
    const locked = step3();
    locked.furniture[0] = { ...locked.furniture[0]!, locked: true };
    expect(() =>
      run(locked, { type: 'move_furniture', id: 'table_1', by: { dx_mm: 100, dy_mm: 0 } }),
    ).toThrow(FurnitureCommandError);
  });
});

describe('the /parts/apply allow-list', () => {
  it('lets the part commands and the two transforms through, and points other placement at the plan', () => {
    for (const t of [
      'set_part_dimension',
      'edit_part_params',
      'move_furniture',
      'rotate_furniture',
    ])
      expect(() => assertPartApplyCommandType(t)).not.toThrow();
    for (const t of ['add_furniture', 'resize_furniture', 'remove_furniture'])
      refused(() => assertPartApplyCommandType(t), 'part.route_placement');
    refused(() => assertPartApplyCommandType('delete_plan'), 'part.unknown_command');
  });

  it('the input schemas are strict: a move needs exactly one of to and by; turns are quarter turns', () => {
    const ok = (c: unknown) => PartApplyCommandInput.safeParse(c).success;
    expect(ok({ type: 'move_furniture', id: 'table_1', by: { dx_mm: 10, dy_mm: 0 } })).toBe(true);
    expect(ok({ type: 'move_furniture', id: 'table_1' })).toBe(false);
    expect(
      ok({
        type: 'move_furniture',
        id: 'table_1',
        to: { x_mm: 1, y_mm: 1 },
        by: { dx_mm: 1, dy_mm: 1 },
      }),
    ).toBe(false);
    expect(ok({ type: 'rotate_furniture', id: 'table_1', rotation_deg: 45 })).toBe(false);
    expect(ok({ type: 'rotate_furniture', id: 'table_1', rotation_deg: 270 })).toBe(true);
    expect(ok({ type: 'resize_furniture', id: 'table_1', width_mm: 900, depth_mm: 900 })).toBe(
      false,
    );
  });
});

describe('speed (proposed budget 5 ms, an estimate)', () => {
  it('a 30-part diff and a table command plus diff stay well inside the budget', () => {
    const many = (dz: number) =>
      PartSpec.parse({
        schema: 'part-spec-1',
        family: 'desk',
        family_version: 'desk@1',
        params: {},
        parts: Array.from({ length: 30 }, (_, i) => ({
          id: `p_${i}`,
          role: 'shelf',
          frame: { at: [i * 10, 0, 0], rot_z_deg: 0 },
          ops: [{ op: 'box', size: [10, 300, 18 + dz] }],
          finish_id: null,
          board_mm: 18,
          grain: 'length',
        })),
        envelope: [300, 300, 18 + dz],
      });
    const a = many(0);
    const b = many(50);
    const p = step3();
    const times: number[] = [];
    for (let i = 0; i < 40; i++) {
      const t = performance.now();
      expect(diffPartSpecs(a, b)).toHaveLength(30);
      run(p, edit({ table_height: 500 + (i % 2) * 10 }));
      times.push(performance.now() - t);
    }
    times.sort((x, y) => x - y);
    // The median, loosely bounded for a loaded CI machine; the 5 ms figure is checked in the report.
    expect(times[20]!).toBeLessThan(25);
  });
});
