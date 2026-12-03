import { describe, expect, it } from 'vitest';
import { PlanScene, type PlanCabinetRun } from '@tatva/contracts';
import { analysePlan } from '../plan/analyse';
import { BENCHMARK_HOME } from '../plan/benchmark-home';
import { planBoq } from '../plan/boq';
import { applyPlanCommand } from '../plan/commands';
import { blank, opening, rect, wallAt } from '../plan/fixtures/wet-plans';
import { kitchenLayoutCandidates } from '../plan/kitchen';
import { cabinetsView } from './index';
import { checkCabinets } from './checks';
import { runsFromCandidate } from './from-candidate';
import { widthAllowed } from './library';

const room = () => rect(blank(), 0, 0, 3_600, 2_400, 'Kitchen', 'kitchen');

/** The side of the wall facing the point (left or right of its a to b direction). */
function sideToward(p: PlanScene, wallId: string, x: number, y: number): 'left' | 'right' {
  const w = p.walls.find((v) => v.id === wallId)!;
  const a = p.nodes.find((n) => n.id === w.a)!;
  const b = p.nodes.find((n) => n.id === w.b)!;
  const cross = (b.x_mm - a.x_mm) * (y - a.y_mm) - (b.y_mm - a.y_mm) * (x - a.x_mm);
  return cross > 0 ? 'left' : 'right';
}

function runOn(
  p: PlanScene,
  x: number,
  y: number,
  tier: PlanCabinetRun['tier'],
  modules: PlanCabinetRun['modules'],
  id = 'r1',
): PlanCabinetRun {
  const w = wallAt(p, x, y);
  const length = modules.reduce((s, m) => s + m.width_mm, 0);
  return {
    id,
    level_id: p.levels[0]!.id,
    wall_id: w.id,
    side: sideToward(p, w.id, 1_800, 1_200),
    tier,
    start_mm: Math.round(w.offset - length / 2),
    length_mm: length,
    modules,
    carcass: 'bwp_ply',
    board_mm: 18,
    shutter_finish: null,
    hardware: 'standard',
  };
}

const withRuns = (p: PlanScene, runs: PlanCabinetRun[]) =>
  PlanScene.parse({ ...p, cabinet_runs: runs });

describe('W3.03 cabinet checks', () => {
  it('AC-01: an L-shaped candidate fills every run with library modules and fillers, and saves', () => {
    const p = room();
    const an = analysePlan(p);
    const l = kitchenLayoutCandidates(p, an, p.rooms[0]!.id).candidates.find(
      (c) => c.kind === 'l_shape' && c.fits,
    )!;
    expect(l).toBeDefined();
    const made = runsFromCandidate(l, an, p.levels[0]!.id, 'k');
    expect(made.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(made.runs.length).toBe(4); // two walls, a floor run and a wall run on each
    for (const r of made.runs) {
      expect(r.modules.reduce((s, m) => s + m.width_mm, 0)).toBe(r.length_mm);
      for (const m of r.modules) expect(widthAllowed(m.kind, m.width_mm)).toBe(true);
    }
    const scene = withRuns(p, made.runs);
    const view = cabinetsView('00000000-0000-4000-8000-000000000001', 2, scene);
    expect(view.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(view.runs.every((r) => r.state === 'checked' && r.closed)).toBe(true);
    expect(view.schedule.length).toBe(made.runs.flatMap((r) => r.modules).length);
    expect(view.parts.length).toBeGreaterThan(0);
    expect(view.sheets.length).toBeGreaterThan(0);
  });

  it('AC-03: a wall unit across a window is blocking, names the window, and the run stays draft', () => {
    let p = room();
    p = opening(p, 1_800, 0, 'window', 1_200, 900);
    const win = p.openings[0]!;
    const run = runOn(p, 1_800, 0, 'wall', [
      { id: 'u1', kind: 'wall', width_mm: 900 },
      { id: 'u2', kind: 'wall', width_mm: 900 },
    ]);
    const check = checkCabinets(withRuns(p, [run]));
    const hit = check.findings.filter((f) => f.rule_id === 'CAB-07');
    expect(hit.length).toBeGreaterThan(0);
    expect(hit[0]!.severity).toBe('error');
    expect(hit[0]!.element_ids).toContain(win.id);
    expect(hit[0]!.message).toMatch(/window/);
    expect(check.runs[0]!.state).toBe('draft');
  });

  it('a floor unit under a window sill at counter height does not clash', () => {
    let p = room();
    p = opening(p, 1_800, 0, 'window', 1_200, 1_050);
    const run = runOn(p, 1_800, 0, 'base', [
      { id: 'b1', kind: 'base', width_mm: 900 },
      { id: 'b2', kind: 'sink_base', width_mm: 900 },
    ]);
    const check = checkCabinets(withRuns(p, [run]));
    expect(check.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(check.runs[0]!.state).toBe('checked');
  });

  it('a floor unit across a door, or in its swing, is blocking', () => {
    let p = room();
    p = opening(p, 1_800, 0, 'door', 900);
    const run = runOn(p, 1_800, 0, 'base', [{ id: 'b1', kind: 'base', width_mm: 900 }]);
    const rules = checkCabinets(withRuns(p, [run])).findings.map((f) => f.rule_id);
    expect(rules).toContain('CAB-08');
    // A door on the side wall swings into a run along the front wall's corner.
    let q = room();
    q = opening(q, 0, 700, 'door', 900);
    const corner = runOn(q, 600, 0, 'base', [
      { id: 'c1', kind: 'base', width_mm: 600 },
      { id: 'c2', kind: 'base', width_mm: 600 },
    ]);
    const swing = checkCabinets(withRuns(q, [{ ...corner, start_mm: 0 }])).findings;
    expect(swing.map((f) => f.rule_id)).toContain('CAB-09');
  });

  it('AC-06: a run whose wall is gone is an orphan finding and is kept', () => {
    const p = room();
    const run = {
      ...runOn(p, 1_800, 0, 'base', [{ id: 'b1', kind: 'base', width_mm: 900 }]),
      wall_id: 'gone',
    };
    const scene = withRuns(p, [run]);
    const view = cabinetsView('00000000-0000-4000-8000-000000000001', 3, scene);
    expect(view.runs).toHaveLength(1);
    expect(view.runs[0]!.orphan).toBe(true);
    expect(view.runs[0]!.state).toBe('draft');
    expect(view.findings.find((f) => f.rule_id === 'CAB-01')?.element_ids).toEqual(['r1']);
  });

  it('a run that does not close, a width outside the library and a narrow aisle are found', () => {
    const p = rect(blank(), 0, 0, 3_000, 1_900, 'Kitchen', 'kitchen');
    const a = runOn(p, 1_500, 0, 'base', [
      { id: 'a1', kind: 'base', width_mm: 900 },
      { id: 'a2', kind: 'base', width_mm: 650 },
    ]);
    const b = runOn(p, 1_500, 1_900, 'base', [{ id: 'b1', kind: 'base', width_mm: 900 }], 'r2');
    const scene = withRuns(p, [{ ...a, length_mm: a.length_mm + 100 }, b]);
    const rules = checkCabinets(scene).findings.map((f) => f.rule_id);
    expect(rules).toContain('CAB-03');
    expect(rules).toContain('CAB-04');
    expect(rules).toContain('CAB-12');
  });

  it('a wide wall unit carries a "Needs professional review" note', () => {
    const p = room();
    const run = runOn(p, 1_800, 0, 'wall', [{ id: 'u1', kind: 'wall', width_mm: 900 }]);
    const f = checkCabinets(withRuns(p, [run])).findings.find((x) => x.rule_id === 'CAB-14');
    expect(f?.message).toMatch(/^Needs professional review/);
  });
});

describe('W3.03 cabinets with the rest of the plan', () => {
  it('the benchmark home kitchen: every fitting layout fills, and its findings name real clashes only', () => {
    const p = BENCHMARK_HOME;
    const kitchenRoom = p.rooms.find((r) => r.type === 'kitchen')!;
    expect(kitchenRoom).toBeDefined();
    const an = analysePlan(p, kitchenRoom.level_id);
    const fits = kitchenLayoutCandidates(p, an, kitchenRoom.id).candidates.filter((c) => c.fits);
    expect(fits.length).toBeGreaterThan(0);
    for (const c of fits) {
      const made = runsFromCandidate(c, an, kitchenRoom.level_id, 'kb');
      for (const r of made.runs)
        expect(r.modules.reduce((s, m) => s + m.width_mm, 0)).toBe(r.length_mm);
      const check = checkCabinets(withRuns(p, made.runs));
      // No run is lost or left an orphan, and every blocking finding names a module or a run.
      expect(check.runs.filter((r) => r.orphan)).toEqual([]);
      for (const f of check.findings.filter((x) => x.severity === 'error'))
        expect(['CAB-07', 'CAB-08', 'CAB-09', 'CAB-10', 'CAB-13']).toContain(f.rule_id);
      // The generator's placeholder counter piece is a warning to remove, not a clash.
      expect(check.findings.some((f) => f.rule_id === 'CAB-16')).toBe(true);
      expect(check.findings.filter((f) => f.rule_id === 'CAB-10')).toEqual([]);
    }
  });

  it('deleting a floor removes its cabinet runs with it, so the plan still saves', () => {
    let p = room();
    p = applyPlanCommand(p, { type: 'add_level', name: 'First', height_mm: 3_000 });
    const upper = p.levels.find((l) => l.id !== p.levels[0]!.id)!;
    const run = {
      ...runOn(p, 1_800, 0, 'base', [{ id: 'b1', kind: 'base', width_mm: 900 }]),
      level_id: upper.id,
    };
    p = applyPlanCommand(p, { type: 'set_cabinet_runs', runs: [run] });
    const after = applyPlanCommand(p, { type: 'delete_level', id: upper.id } as never);
    expect(after.cabinet_runs).toBeUndefined();
    expect(PlanScene.safeParse(after).success).toBe(true);
  });

  it('the plan BOQ counts cabinet modules and board sheets with stable ids', () => {
    const p = room();
    const run = runOn(p, 1_800, 0, 'base', [
      { id: 'b1', kind: 'base', width_mm: 600 },
      { id: 'b2', kind: 'base', width_mm: 600 },
      { id: 'b3', kind: 'sink_base', width_mm: 900 },
    ]);
    const boq = planBoq(withRuns(p, [run]), { generated_at: '2026-12-03T00:00:00.000Z' });
    const lines = boq.home_lines.filter((l) => l.category === 'cabinets');
    expect(lines.find((l) => l.id === 'home:cabinets:base:600')?.quantity).toBe(2);
    expect(lines.find((l) => l.id === 'home:cabinets:sink_base:900')?.quantity).toBe(1);
    expect(lines.some((l) => l.id.startsWith('home:cabinets:sheet:'))).toBe(true);
  });
});
