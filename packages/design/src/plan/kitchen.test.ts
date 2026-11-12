import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { KITCHEN_FIGURES } from './india';
import { blank, opening, rect } from './fixtures/wet-plans';
import {
  counterRun,
  KITCHEN_LAYOUT_KINDS,
  kitchenFindings,
  kitchenKindsFitting,
  kitchenLayoutCandidates,
  workTriangle,
} from './kitchen';

const kitchen = (w: number, h: number) => rect(blank(), 0, 0, w, h, 'Kitchen', 'kitchen');
const layouts = (p: ReturnType<typeof kitchen>) => {
  const an = analysePlan(p);
  return kitchenLayoutCandidates(p, an, p.rooms[0]!.id);
};
const fitting = (p: ReturnType<typeof kitchen>) =>
  layouts(p)
    .candidates.filter((c) => c.fits)
    .map((c) => c.kind);

describe('DS-052 kitchen layout candidates', () => {
  it('offers all five kinds, in display order, each with a label', () => {
    const k = layouts(kitchen(4_800, 4_800));
    expect(k.candidates.map((c) => c.kind)).toEqual([...KITCHEN_LAYOUT_KINDS]);
    expect(k.candidates.map((c) => c.label)).toEqual([
      'Parallel',
      'L-shaped',
      'U-shaped',
      'Island',
      'Single wall',
    ]);
  });

  it('fits every kind in a large kitchen, with runs, points and a triangle', () => {
    const k = layouts(kitchen(4_800, 4_800));
    for (const c of k.candidates) {
      expect(c.fits, c.kind).toBe(true);
      expect(c.runs.length).toBeGreaterThan(0);
      expect(c.points.map((x) => x.kind).sort()).toEqual(['fridge', 'hob', 'sink']);
      expect(c.triangle).not.toBeNull();
      expect(c.counter_run_mm).toBeGreaterThan(0);
    }
  });

  it('fits only L-shaped and single wall in a small kitchen, and says why the rest do not', () => {
    // 1,785 by 2,085 mm inside: one counter and the aisle each way, not two facing counters.
    const k = layouts(kitchen(1_900, 2_200));
    expect(k.candidates.filter((c) => c.fits).map((c) => c.kind)).toEqual([
      'l_shape',
      'single_wall',
    ]);
    expect(k.candidates.find((c) => c.kind === 'parallel')!.reason).toMatch(/two facing counters/);
    const island = k.candidates.find((c) => c.kind === 'island')!;
    expect(island.reason).toMatch(/too narrow for an island with the clearance in the guide/);
  });

  it('fits parallel but not island in a 2.6 m wide kitchen', () => {
    const f = fitting(kitchen(2_600, 3_600));
    expect(f).toContain('parallel');
    expect(f).toContain('l_shape');
    expect(f).not.toContain('island');
  });

  it('returns no candidates with a reason for a room too small for any layout', () => {
    const k = layouts(kitchen(1_500, 1_500));
    expect(k.candidates.every((c) => !c.fits && c.reason)).toBe(true);
    const f = kitchenFindings(kitchen(1_500, 1_500), analysePlan(kitchen(1_500, 1_500)));
    expect(f.map((x) => x.rule_id)).toEqual(['PL-KIT-02']);
    expect(f[0]!.message).toMatch(/no kitchen layout fits/);
  });

  it('keeps counter runs off doors and low windows, and under a high window', () => {
    let p = kitchen(2_000, 3_600);
    // A door in the middle of the long left wall (x = 0).
    p = opening(p, 0, 1_800, 'door', 900);
    const k = layouts(p);
    const single = k.candidates.find((c) => c.kind === 'single_wall')!;
    expect(single.fits).toBe(true);
    const door = p.openings[0]!;
    for (const r of single.runs.filter((x) => x.wall_id === door.wall_id)) {
      const d0 = door.offset_mm - door.width_mm / 2;
      const d1 = door.offset_mm + door.width_mm / 2;
      expect(r.end_mm <= d0 + 1 || r.start_mm >= d1 - 1).toBe(true);
    }
    // A window at 1,050 mm sill on the right wall does not cut the counter there.
    let q = kitchen(2_000, 3_600);
    q = opening(q, 2_000, 1_800, 'window', 1_200, 1_050);
    const run = layouts(q).candidates.find((c) => c.kind === 'single_wall')!;
    expect(run.counter_run_mm).toBe(3_600 - 115);
  });

  it('measures runs along the wall from its start node', () => {
    const k = layouts(kitchen(3_000, 3_000));
    const single = k.candidates.find((c) => c.kind === 'single_wall')!;
    expect(single.runs).toHaveLength(1);
    const r = single.runs[0]!;
    expect(r.wall_id).not.toBeNull();
    expect(r.end_mm - r.start_mm).toBe(r.length_mm);
    // Inside a 3,000 mm wall with 115 mm walls at each end: 57.5 to 2,942.5.
    expect(r.length_mm).toBe(3_000 - 115);
  });

  it('is empty with a reason for a kitchen that is not four-cornered or not closed', () => {
    const p = kitchen(3_000, 3_000);
    const an = analysePlan(p);
    expect(kitchenLayoutCandidates(p, an, 'nope').reason).toMatch(/not closed/);
  });

  it('agrees with the size-only check the generator uses', () => {
    for (const [w, h] of [
      [1_900, 3_600],
      [2_600, 3_600],
      [4_800, 4_800],
      [3_000, 3_000],
    ] as const) {
      const inside = [w - 115, h - 115] as const;
      expect(fitting(kitchen(w, h)).sort(), `${w} x ${h}`).toEqual(
        kitchenKindsFitting(inside[0], inside[1]).sort(),
      );
    }
  });
});

describe('DS-052 work triangle and counter run', () => {
  const pt = (kind: 'sink' | 'hob' | 'fridge', x: number, y: number) => ({ kind, at: { x, y } });

  it('measures legs and total and checks the NKBA range', () => {
    const ok = workTriangle([pt('sink', 0, 0), pt('hob', 2_000, 0), pt('fridge', 1_000, 1_500)])!;
    expect(ok.legs_mm).toEqual([2_000, 1_803, 1_803]);
    expect(ok.total_mm).toBe(5_606);
    expect(ok.within).toBe(true);
    const short = workTriangle([pt('sink', 0, 0), pt('hob', 900, 0), pt('fridge', 0, 1_500)])!;
    expect(short.within).toBe(false);
    expect(workTriangle([pt('sink', 0, 0)])).toBeNull();
  });

  it('reads its thresholds from the sourced constants', () => {
    const lo = KITCHEN_FIGURES.triangle_leg_min_mm.value;
    const edge = workTriangle([pt('sink', 0, 0), pt('hob', lo, 0), pt('fridge', lo / 2, lo)])!;
    expect(edge.legs_mm[0]).toBe(lo);
    expect(edge.within).toBe(true);
    const under = workTriangle([pt('sink', 0, 0), pt('hob', lo - 1, 0), pt('fridge', lo / 2, lo)])!;
    expect(under.within).toBe(false);
  });

  it('subtracts one counter depth per blind corner', () => {
    const runs = [
      { wall_id: 'w1', start_mm: 0, end_mm: 2_000, length_mm: 2_000, poly: [] },
      { wall_id: 'w2', start_mm: 0, end_mm: 1_500, length_mm: 1_500, poly: [] },
    ];
    expect(counterRun(runs)).toBe(3_500);
    expect(counterRun(runs, 1)).toBe(3_500 - KITCHEN_FIGURES.counter_depth_mm.value);
  });

  it('flags a small kitchen whose counter is under the Tatva guide (PL-KIT-02)', () => {
    // 1,685 by 1,885 mm inside: the L gives 1,885 + 1,075 less one 610 mm corner = 2,350 mm.
    const p = kitchen(1_800, 2_000);
    expect(Math.max(...layouts(p).candidates.map((c) => c.counter_run_mm))).toBe(2_350);
    const f = kitchenFindings(p, analysePlan(p));
    const kit2 = f.find((x) => x.rule_id === 'PL-KIT-02')!;
    expect(kit2.basis).toBe('assumption');
    expect(kit2.message).toMatch(/Tatva guide/);
  });

  it('flags a galley whose triangle is outside the guide (PL-KIT-01)', () => {
    const p = kitchen(1_900, 6_000);
    const f = kitchenFindings(p, analysePlan(p));
    const kit1 = f.find((x) => x.rule_id === 'PL-KIT-01');
    expect(kit1?.basis).toBe('guideline');
    expect(kit1?.source).toMatch(/Kitchen Planning Guidelines/);
  });

  it('gives no kitchen finding for a workable L-shaped kitchen', () => {
    const p = kitchen(3_000, 3_600);
    expect(kitchenFindings(p, analysePlan(p))).toEqual([]);
  });
});
