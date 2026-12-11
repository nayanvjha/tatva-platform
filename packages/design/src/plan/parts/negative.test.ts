import { describe, expect, it } from 'vitest';
import type { PlanCabinetRun, PlanScene } from '@tatva/contracts';
import { blank, rect, wallAt } from '../fixtures/wet-plans';
import { IR_NEGATIVE_TABLE, N10, N6, N7 } from './__fixtures__/ir-negative';
import { compilePart, type CompileInput } from './compile';

/**
 * AHS-P02.3 acceptance 2: the research prototype refused 11 of 11 bad edits; the 8 that are not
 * edit-level are ported here. Each is refused with a readable finding and no job.
 */
function refused(input: CompileInput, rule: string, text?: RegExp) {
  const r = compilePart(input, 'manifold');
  expect(r.job).toBeNull();
  const hit = r.findings.find((f) => f.rule === rule && f.severity === 'error');
  expect(hit, JSON.stringify(r.findings)).toBeTruthy();
  if (text) expect(hit!.message).toMatch(text);
  return r;
}

/** A bedroom whose top wall (y = 0) is `wall` mm long, with a wardrobe run on it. */
function wardrobeScene(wall: number, run: Partial<PlanCabinetRun>, modules: unknown[]): PlanScene {
  const plan = rect(blank(), 0, 0, wall, 3_000, 'Bedroom', 'bedroom');
  const w = wallAt(plan, wall / 2, 0);
  return {
    ...plan,
    cabinet_runs: [
      {
        id: 'wardrobe_1',
        level_id: plan.levels[0]!.id,
        wall_id: w.id,
        side: 'right',
        tier: 'base',
        start_mm: 0,
        length_mm: N6.run_mm,
        modules,
        carcass: 'bwp_ply',
        board_mm: N6.board_mm,
        shutter_finish: null,
        hardware: 'standard',
        family: 'wardrobe',
        shutter: 'hinged',
        ...run,
      } as PlanCabinetRun,
    ],
  };
}
const sections = (n: number, width: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, kind: 'wardrobe', width_mm: width }));
const table = (k: string): CompileInput => ({
  kind: 'family',
  family: 'table',
  params: IR_NEGATIVE_TABLE[k]!.params,
});

describe('AHS-P02.3 negative cases ported from the research prototype', () => {
  it('n1_missing_unit_field: an unknown key and a missing size are refused (PS-01)', () => {
    const r = refused(table('n1_missing_unit_field'), 'PS-01', /length is not a table@1 parameter/);
    expect(r.findings.some((f) => /overall_width is required/.test(f.message))).toBe(true);
  });

  it('n2_length_as_string: "120cm" is not a whole number of millimetres (PS-01)', () => {
    refused(table('n2_length_as_string'), 'PS-01', /whole number of millimetres/);
  });

  it('n3_cm_values_out_of_range: 120, 60, 45 are refused with the range shown (PS-03)', () => {
    const r = refused(
      table('n3_cm_values_out_of_range'),
      'PS-03',
      /overall_width 120 mm is outside 300 to 3000 mm/,
    );
    expect(r.findings.filter((f) => f.rule === 'PS-03')).toHaveLength(3);
  });

  it('n5_drawer_too_wide: 1150 mm does not fit between the legs (max 1050) (G-12)', () => {
    refused(table('n5_drawer_too_wide'), 'G-12', /does not fit between the legs \(max 1050\)/);
  });

  it('n9_radius_exposes_leg: a 200 mm corner radius would expose a leg (G-12)', () => {
    refused(table('n9_radius_exposes_leg'), 'G-12', /expose a leg/);
  });

  it('n6_wardrobe_wider_than_wall: a 3000 mm run on a 2400 mm wall is refused by checkCabinets (CAB-06)', () => {
    const scene = wardrobeScene(N6.wall_mm, {}, sections(N6.modules, N6.run_mm / N6.modules));
    refused(
      { kind: 'cabinet', scene, run_id: 'wardrobe_1', module_id: 'm1' },
      'CAB-06',
      /past the end of its wall/,
    );
  });

  it('n7_unknown_module: module 4 of a 3-module run is refused', () => {
    const scene = wardrobeScene(3_600, { length_mm: 2_400 }, sections(N7.modules, 800));
    refused(
      { kind: 'cabinet', scene, run_id: 'wardrobe_1', module_id: `m${N7.asked}` },
      'PS-01',
      /not in this run \(it has 3 modules\)/,
    );
  });

  it('n10_too_many_drawers: a drawer count is not part of a W3.04 section, so the strict schema refuses it', () => {
    // Recorded gap closed by the contract: a W3.04 drawers section always has three inner drawers,
    // and `PlanCabinetModule` is strict, so "12 drawers" cannot be expressed at all.
    const mods = sections(3, 800).map((m, i) =>
      i + 1 === N10.section ? { ...m, inside: 'drawers', drawer_count: N10.count } : m,
    );
    refused(
      {
        kind: 'cabinet',
        scene: wardrobeScene(3_600, { length_mm: 2_400 }, mods),
        run_id: 'wardrobe_1',
        module_id: 'm2',
      },
      'PS-01',
      /drawer_count/,
    );
  });

  it.todo('n4_unknown_object: tested in commands.test.ts (AHS-P02.5, edit level)');
  it.todo('n8_preserve_violated: tested in commands.test.ts (AHS-P02.5, edit level)');
  it.todo('n11_bad_route_target: tested in commands.test.ts (AHS-P02.5, edit level)');
});
