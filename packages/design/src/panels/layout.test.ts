import { describe, expect, it } from 'vitest';
import { PlanScene, type PlanPanelDesign } from '@tatva/contracts';
import { analysePlan } from '../plan/analyse';
import { planBoq } from '../plan/boq';
import { applyPlanCommand } from '../plan/commands';
import { blank, opening, rect, wallAt } from '../plan/fixtures/wet-plans';
import { panelDxf, panelPieces, panelProblems, panelsView } from './index';

/** Scenario 2 W3.05: wall panel layout, schedule, checks, BOQ and the DXF profile. */
const living = () => rect(blank(), 0, 0, 4_000, 3_000, 'Living', 'living');

function design(p: PlanScene, over: Partial<PlanPanelDesign> = {}): PlanPanelDesign {
  const w = wallAt(p, 2_000, 0);
  const wall = p.walls.find((x) => x.id === w.id)!;
  const a = p.nodes.find((n) => n.id === wall.a)!;
  const b = p.nodes.find((n) => n.id === wall.b)!;
  const cross = (b.x_mm - a.x_mm) * (1_500 - a.y_mm) - (b.y_mm - a.y_mm) * (2_000 - a.x_mm);
  return {
    id: 'pd1',
    level_id: p.levels[0]!.id,
    wall_id: w.id,
    side: cross > 0 ? 'left' : 'right',
    family: 'fluted',
    start_mm: 1_000,
    length_mm: 2_000,
    bottom_mm: 0,
    height_mm: 2_400,
    module_mm: 300,
    depth_mm: 18,
    spacing_mm: 0,
    margin_mm: 0,
    fixing: 'batten',
    finish: 'Fixture oak 4021',
    ...over,
  };
}
const view = (p: PlanScene, ds: PlanPanelDesign[]) =>
  panelsView(
    '00000000-0000-4000-8000-000000000001',
    2,
    PlanScene.parse({ ...p, panel_designs: ds }),
  );

describe('W3.05 wall panels', () => {
  it('hand count: 2,000 mm of 300 mm modules is six full pieces and a 200 mm strip', () => {
    const p = living();
    const { pieces } = panelPieces(design(p), analysePlan(p));
    expect(pieces.map((x) => x.width_mm)).toEqual([300, 300, 300, 300, 300, 300, 200]);
    expect(pieces.every((x) => x.height_mm === 2_400)).toBe(true);
    const v = view(p, [design(p)]);
    expect(v.schedule.map((r) => [r.width_mm, r.height_mm, r.count])).toEqual([
      [300, 2_400, 6],
      [200, 2_400, 1],
    ]);
    expect(v.designs[0]!.area_m2).toBe(4.8);
    expect(v.findings.some((f) => f.rule_id === 'PNL-04')).toBe(true);
  });

  it('AC-01: a window on the wall is cut out with its margin, never covered', () => {
    let p = living();
    p = opening(p, 2_000, 0, 'window', 1_200, 900);
    const d = design(p, { start_mm: 0, length_mm: wallAt(p, 2_000, 0).offset * 2, margin_mm: 50 });
    const v = view(p, [d]).designs[0]!;
    // Pieces across the window keep only their parts below the sill and above the head.
    const o0 = 2_000 - 600 - 50;
    const o1 = 2_000 + 600 + 50;
    const over = v.pieces.filter(
      (x) => x.x_mm < o1 - d.start_mm && x.x_mm + x.width_mm > o0 - d.start_mm,
    );
    expect(over.length).toBeGreaterThan(0);
    for (const x of over) expect(x.z_mm + x.height_mm <= 850 || x.z_mm >= 2_150).toBe(true);
    expect(v.cut_out_m2).toBeGreaterThan(0);
  });

  it('AC-02 and AC-03: a region past the wall end, or two overlapping designs, are named problems', () => {
    const p = living();
    const past = panelProblems(p, [design(p, { start_mm: 3_000, length_mm: 2_000 })]);
    expect(past[0]).toMatch(/goes [\d,]+ mm past the end of its wall/);
    const lap = panelProblems(p, [design(p), design(p, { id: 'pd2', start_mm: 2_500 })]);
    expect(lap.some((x) => /overlap/.test(x))).toBe(true);
  });

  it('AC-05: the BOQ gets a panel line and the wall paint line drops by the panelled area', () => {
    const p = living();
    const before = planBoq(p, { generated_at: '2026-12-03T00:00:00.000Z' });
    const after = planBoq(PlanScene.parse({ ...p, panel_designs: [design(p)] }), {
      generated_at: '2026-12-03T00:00:00.000Z',
    });
    const lines = (b: typeof before) => b.rooms.flatMap((r) => r.lines);
    const paint = (b: typeof before) =>
      lines(b).find((l) => l.id.endsWith(':wall_finish'))!.quantity;
    const panel = lines(after).find((l) => l.category === 'panels')!;
    expect(panel.quantity).toBe(4.8);
    expect(panel.item).toMatch(/7 pieces/);
    expect(Math.round((paint(before) - paint(after)) * 100) / 100).toBe(4.8);
  });

  it('AC-06: the DXF profile is in mm with lines and polylines only (no toolpaths)', () => {
    const p = living();
    const dxf = panelDxf(view(p, [design(p)]).designs[0]!);
    expect(dxf).toMatch(/\$INSUNITS\s*\n\s*70\s*\n\s*4/);
    const lines = dxf.split(/\r?\n/).map((x) => x.trim());
    const entities = new Set<string>();
    let inEntities = false;
    for (let k = 0; k + 1 < lines.length; k += 2) {
      const [code, value] = [lines[k], lines[k + 1]!];
      if (code === '2' && value === 'ENTITIES') inEntities = true;
      else if (code === '0' && value === 'ENDSEC') inEntities = false;
      else if (inEntities && code === '0') entities.add(value);
    }
    expect(
      [...entities].every((t) =>
        ['LWPOLYLINE', 'POLYLINE', 'VERTEX', 'SEQEND', 'LINE'].includes(t),
      ),
    ).toBe(true);
    expect(entities.size).toBeGreaterThan(0);
    expect(dxf).toContain('PANEL-LAYOUT');
  });

  it('AC-07: a design whose wall is deleted is an orphan finding, kept', () => {
    const p = living();
    const v = view(p, [design(p, { wall_id: 'gone' })]);
    expect(v.designs).toHaveLength(1);
    expect(v.designs[0]!.orphan).toBe(true);
    expect(v.findings.find((f) => f.rule_id === 'PNL-01')?.element_ids).toEqual(['pd1']);
  });

  it('the set command stores designs and an empty list removes the section', () => {
    const p = living();
    const on = applyPlanCommand(p, { type: 'set_panel_designs', designs: [design(p)] });
    expect(on.panel_designs).toHaveLength(1);
    expect(
      applyPlanCommand(on, { type: 'set_panel_designs', designs: [] }).panel_designs,
    ).toBeUndefined();
  });
});
