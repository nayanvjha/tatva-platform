import { describe, expect, it } from 'vitest';
import { PlanScene, type PlanCabinetRun } from '@tatva/contracts';
import { applyPlanCommand } from '../plan/commands';
import { blank, rect, wallAt } from '../plan/fixtures/wet-plans';
import { cabinetHardware } from './hardware';
import { cabinetsView } from './index';
import { moduleParts } from './parts';
import { splitSections, wardrobeInner } from './wardrobe';

/** Scenario 2 W3.04: wardrobes on the W3.03 module engine. */
const bedroom = () => rect(blank(), 0, 0, 3_600, 3_000, 'Bedroom', 'bedroom');

function wardrobe(p: PlanScene, over: Partial<PlanCabinetRun> = {}): PlanCabinetRun {
  const w = wallAt(p, 1_800, 0);
  return {
    id: 'wr1',
    level_id: p.levels[0]!.id,
    wall_id: w.id,
    side: 'left',
    tier: 'base',
    start_mm: 600,
    length_mm: 2_400,
    modules: [],
    carcass: 'bwp_ply',
    board_mm: 18,
    shutter_finish: 'Merino 21041 SF',
    hardware: 'soft_close',
    family: 'wardrobe',
    shutter: 'hinged',
    ...over,
  };
}
const sideInto = (p: PlanScene, run: PlanCabinetRun): PlanCabinetRun => {
  const w = p.walls.find((x) => x.id === run.wall_id)!;
  const a = p.nodes.find((n) => n.id === w.a)!;
  const b = p.nodes.find((n) => n.id === w.b)!;
  const cross = (b.x_mm - a.x_mm) * (1_500 - a.y_mm) - (b.y_mm - a.y_mm) * (1_800 - a.x_mm);
  return { ...run, side: cross > 0 ? 'left' : 'right' };
};

describe('W3.04 wardrobe', () => {
  it('splits a run into equal library sections, closing with fillers in limits, keeping fittings', () => {
    const r = splitSections(wardrobe(bedroom()));
    expect(r.closed).toBe(true);
    const secs = r.run.modules.filter((m) => m.kind === 'wardrobe');
    expect(new Set(secs.map((m) => m.width_mm)).size).toBe(1);
    expect(r.run.modules.reduce((s, m) => s + m.width_mm, 0)).toBe(2_400);
    const again = splitSections({
      ...r.run,
      modules: r.run.modules.map((m, i) => (i === 0 ? { ...m, inside: 'drawers' as const } : m)),
    });
    expect(again.run.modules[0]!.inside).toBe('drawers');
    for (const L of [1_234, 1_975, 3_010, 4_444]) {
      const s = splitSections(wardrobe(bedroom(), { length_mm: L }));
      expect(s.closed, String(L)).toBe(true);
      for (const f of s.run.modules.filter((m) => m.kind === 'filler')) {
        expect(f.width_mm).toBeGreaterThanOrEqual(25);
        expect(f.width_mm).toBeLessThanOrEqual(150);
      }
    }
  });

  it('parts of an 800 mm long-hanging hinged section with a 450 loft, by hand', () => {
    const run = wardrobe(bedroom());
    const parts = moduleParts(run, {
      id: 's1',
      kind: 'wardrobe',
      width_mm: 800,
      inside: 'long_hanging',
      loft_mm: 450,
    }).map((p) => `${p.name} ${p.length_mm}x${p.width_mm}x${p.quantity}`);
    expect(parts).toEqual([
      'Side 2100x600x2',
      'Bottom 764x600x1',
      'Top 764x600x1',
      'Back 2100x800x1',
      'Shelf 764x580x1',
      'Shutter 2097x397x2',
      'Loft side 450x600x2',
      'Loft top 764x600x1',
      'Loft back 450x800x1',
      'Loft shutter 447x397x2',
    ]);
    // Inside: 2,100 less two boards less the 350 top zone = 1,714 clear, 594 deep.
    expect(
      wardrobeInner(run, { id: 's1', kind: 'wardrobe', width_mm: 800, inside: 'long_hanging' })
        .hanging,
    ).toBe(1_714);
  });

  it('sliding shutters: one track a run, no hinges; rails by fitting', () => {
    const run = { ...splitSections(wardrobe(bedroom(), { shutter: 'sliding' })).run };
    const lines = cabinetHardware([run]);
    expect(lines.find((l) => l.item === 'sliding_track')?.quantity).toBe(1);
    expect(lines.find((l) => l.item === 'hinge')).toBeUndefined();
    expect(lines.some((l) => l.item === 'hanging_rail')).toBe(true);
  });

  it('a hinged wardrobe with a bed close in front: WRD-01 warning with the distance and the source', () => {
    let p = bedroom();
    p = applyPlanCommand(p, {
      type: 'add_furniture',
      key: 'bed_queen',
      room_id: p.rooms[0]!.id,
    } as never);
    const bed = p.furniture[0]!;
    // Put the bed with its long side 650 mm in front of a 600 mm deep wardrobe on the y = 0 wall.
    const half = Math.min(bed.size.width_mm, bed.size.depth_mm) / 2;
    p = {
      ...p,
      furniture: [{ ...bed, x_mm: 1_800, y_mm: 50 + 600 + 650 + half + 50, rotation_deg: 90 }],
    };
    const run = sideInto(p, splitSections(wardrobe(p)).run);
    const view = cabinetsView(
      '00000000-0000-4000-8000-000000000001',
      2,
      PlanScene.parse({ ...p, cabinet_runs: [run] }),
    );
    const f = view.findings.find((x) => x.rule_id === 'CAB-17');
    expect(f?.message).toMatch(/doors need about 900 mm in front; the .* is \d+ mm away/);
    expect(f?.source).toMatch(/WRD-01/);
    // Sliding shutters need only the WRD-03 zone: the same bed no longer blocks.
    const sliding = cabinetsView(
      '00000000-0000-4000-8000-000000000001',
      2,
      PlanScene.parse({ ...p, cabinet_runs: [{ ...run, shutter: 'sliding' }] }),
    );
    expect(sliding.findings.filter((x) => x.rule_id === 'CAB-17')).toEqual([]);
    expect(view.schedule[0]?.inner ?? view.schedule[1]?.inner).toMatch(/mm deep inside/);
  });

  it('a loft above the ceiling is blocking', () => {
    const p = bedroom();
    const run = sideInto(p, splitSections(wardrobe(p)).run);
    run.modules = run.modules.map((m) => (m.kind === 'wardrobe' ? { ...m, loft_mm: 1_100 } : m));
    const view = cabinetsView(
      '00000000-0000-4000-8000-000000000001',
      2,
      PlanScene.parse({ ...p, cabinet_runs: [run] }),
    );
    expect(view.findings.some((f) => f.rule_id === 'CAB-19' && f.severity === 'error')).toBe(true);
    expect(view.runs[0]!.state).toBe('draft');
  });
});
