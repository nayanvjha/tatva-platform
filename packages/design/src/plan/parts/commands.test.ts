import { partBoxMm, type PlanFurniture, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands, createBlankPlan, type PlanCommand } from '../index';
import { runDesign, startDesignHistory, undoDesign } from '../design-history';
import { NL_TRIAL_L } from './__fixtures__/nl-trial';
import { assertPartCommandType } from './commands';
import { PartSpecError } from './errors';

// AHS-P02.5: part commands on a plan, the resize refusal, preserve and undo.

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
  return PlanScene.parse({ ...p, furniture: [table] });
}

const STEP1 = { overall_width: 1200, overall_depth: 600, table_height: 450 };
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };
const set = (params: Record<string, number>): PlanCommand => ({
  type: 'set_part_spec',
  furniture_id: 'table_1',
  family: 'table',
  params,
});
const edit = (params: Record<string, number>, preserve?: string[]): PlanCommand => ({
  type: 'edit_part_params',
  furniture_id: 'table_1',
  params,
  ...(preserve ? { preserve } : {}),
});
const boxes = (p: PlanScene) =>
  Object.fromEntries(
    p.furniture[0]!.part_spec!.parts.map((x) => {
      const b = partBoxMm(x)!;
      return [x.id, [b.min, b.max]];
    }),
  );
const refused = (fn: () => unknown, rule: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    expect((e as PartSpecError).rule).toBe(rule);
    return e as PartSpecError;
  }
  throw new Error(`expected ${rule}`);
};

describe('part commands', () => {
  it('nl-trial steps 1 to 4 give the frozen per-part boxes exactly; step 5 within 0.5 mm', () => {
    let p = applyPlanCommands(plan(), [set(STEP1)]);
    expect(boxes(p)).toEqual(NL_TRIAL_L['1']);
    p = applyPlanCommands(p, [edit(DRAWER)]);
    expect(boxes(p)).toEqual(NL_TRIAL_L['2']);
    p = applyPlanCommands(p, [edit({ corner_radius: 30 })]);
    expect(boxes(p)).toEqual(NL_TRIAL_L['3']);
    p = applyPlanCommands(p, [edit({ table_height: 500 })]);
    expect(boxes(p)).toEqual(NL_TRIAL_L['4']);
    // Step 5: legs 35 mm with the centre offset kept at 50 put the faces at 32.5 mm; integer
    // mm (PS-01) rounds them to 33 on both sides, so legs sit within 0.5 mm of the research box.
    p = applyPlanCommands(p, [edit({ leg_section: 35 })]);
    const got = boxes(p);
    for (const [id, [min, max]] of Object.entries(NL_TRIAL_L['5']!)) {
      const [gmin, gmax] = got[id] as unknown as [number[], number[]];
      min.forEach((v, k) => expect(Math.abs((gmin[k] ?? NaN) - v)).toBeLessThanOrEqual(0.5));
      max.forEach((v, k) => expect(Math.abs((gmax[k] ?? NaN) - v)).toBeLessThanOrEqual(0.5));
    }
    expect(p.furniture[0]!.size).toMatchObject({ width_mm: 1200, depth_mm: 600, height_mm: 500 });
  });

  it('size follows the envelope and the spec parses as a plan', () => {
    const p = applyPlanCommands(plan(), [set({ ...STEP1, table_height: 760 })]);
    const f = p.furniture[0]!;
    expect([f.size.width_mm, f.size.depth_mm, f.size.height_mm]).toEqual(f.part_spec!.envelope);
    expect(f.size.source).toBe('user');
    expect(PlanScene.safeParse(p).success).toBe(true);
  });

  it('a set finish survives a params edit (carried by part id)', () => {
    let p = applyPlanCommands(plan(), [
      set(STEP1),
      {
        type: 'set_part_finish',
        furniture_id: 'table_1',
        part_id: 'top',
        finish_id: 'oak-natural',
      },
    ]);
    p = applyPlanCommands(p, [edit({ table_height: 500 })]);
    expect(p.furniture[0]!.part_spec!.parts.find((x) => x.id === 'top')!.finish_id).toBe(
      'oak-natural',
    );
  });

  it('set_part_finish refuses an unknown finish (PS-09) and an unknown part (PS-02)', () => {
    const p = applyPlanCommands(plan(), [set(STEP1)]);
    const fin = (part_id: string, finish_id: string): PlanCommand => ({
      type: 'set_part_finish',
      furniture_id: 'table_1',
      part_id,
      finish_id,
    });
    refused(() => applyPlanCommands(p, [fin('top', 'purple-glitter')]), 'PS-09');
    refused(() => applyPlanCommands(p, [fin('shelf', 'oak-natural')]), 'PS-02');
  });

  it('n4: edit_part_params on an unknown piece is refused and the plan is unchanged', () => {
    const p = applyPlanCommands(plan(), [set(STEP1)]);
    const before = JSON.stringify(p);
    expect(() =>
      applyPlanCommands(p, [
        { type: 'edit_part_params', furniture_id: 'sofa_9', params: { table_height: 500 } },
      ]),
    ).toThrow(/No piece sofa_9/);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('n8: a preserve list refuses a change to preserved parts, naming both', () => {
    const p = applyPlanCommands(plan(), [set({ ...STEP1, ...DRAWER })]);
    const e = refused(
      () => applyPlanCommands(p, [edit({ table_height: 500 }, ['top', 'drawer'])]),
      'part.preserve',
    );
    expect(e.message).toContain('top');
    expect(e.message).toContain('drawer');
    // Preserving what does not change is fine.
    expect(() =>
      applyPlanCommands(p, [edit({ leg_section: 40 }, ['top', 'drawer'])]),
    ).not.toThrow();
  });

  it('n11: a placement intent sent as a part command points at the plan commands', () => {
    const e = refused(() => assertPartCommandType('move_furniture'), 'part.route_placement');
    expect(e.message).toContain('move_furniture');
    refused(() => assertPartCommandType('delete_everything'), 'part.unknown_command');
    expect(() => assertPartCommandType('edit_part_params')).not.toThrow();
  });

  it('family rules: ranges (PS-03), fit (G-12) and unknown or non-integer params (PS-01)', () => {
    const p = plan();
    expect(
      refused(() => applyPlanCommands(p, [set({ ...STEP1, overall_width: 120 })]), 'PS-03').message,
    ).toContain('300 to 3000');
    expect(
      refused(
        () => applyPlanCommands(p, [set({ ...STEP1, ...DRAWER, drawer_width: 1150 })]),
        'G-12',
      ).message,
    ).toContain('max 1050');
    refused(() => applyPlanCommands(p, [set({ ...STEP1, corner_radius: 290 })]), 'G-12');
    refused(() => applyPlanCommands(p, [set({ ...STEP1, length_mm: 1200 })]), 'PS-01');
    refused(() => applyPlanCommands(p, [set({ ...STEP1, overall_width: 1200.5 })]), 'PS-01');
  });

  it('resize_furniture is refused on a piece with parts and unchanged on a plain piece', () => {
    const plain = plan();
    const resized = applyPlanCommands(plain, [
      { type: 'resize_furniture', id: 'table_1', width_mm: 1400, depth_mm: 700 },
    ]);
    expect(resized.furniture[0]!.size.width_mm).toBe(1400);
    const withParts = applyPlanCommands(plain, [set(STEP1)]);
    refused(
      () =>
        applyPlanCommands(withParts, [
          { type: 'resize_furniture', id: 'table_1', width_mm: 1400, depth_mm: 700 },
        ]),
      'part.use_edit_params',
    );
  });

  it('clear_part_spec returns a true-size box', () => {
    const p = applyPlanCommands(plan(), [
      set(STEP1),
      { type: 'clear_part_spec', furniture_id: 'table_1' },
    ]);
    expect(p.furniture[0]!.part_spec).toBeUndefined();
    expect(p.furniture[0]!.size.height_mm).toBe(450);
  });

  it('a locked piece refuses part commands', () => {
    const p = plan();
    const locked = { ...p, furniture: [{ ...p.furniture[0]!, locked: true }] };
    expect(() => applyPlanCommands(locked, [set(STEP1)])).toThrow(/locked/);
  });

  it('undo through the design history returns the byte-identical previous plan', () => {
    const start = applyPlanCommands(plan(), [set(STEP1)]);
    const before = JSON.stringify(start);
    const h = startDesignHistory(start);
    const run = runDesign(h, { commands: [edit({ table_height: 500 })], lock_changes: [] });
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.history.present.plan.furniture[0]!.size.height_mm).toBe(500);
    expect(JSON.stringify(undoDesign(run.history).present.plan)).toBe(before);
  });

  it('one edit on a 30-part table stays within the budget (estimate 5 ms median)', () => {
    const p = applyPlanCommands(plan(), [set({ ...STEP1, ...DRAWER })]);
    const times: number[] = [];
    for (let i = 0; i < 21; i++) {
      const t0 = performance.now();
      applyPlanCommands(p, [edit({ table_height: 450 + (i % 2) * 10 })]);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[10]!).toBeLessThan(5);
  });
});
