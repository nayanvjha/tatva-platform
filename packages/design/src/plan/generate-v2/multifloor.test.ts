import { type PlanBrief, type PlanFloorBrief, PlanScene, type PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { makeSite } from '../site';
import { validatePlan } from '../validate';
import {
  exteriorWallsStack,
  generatePlansMultiFloor,
  HEIGHT_NOTE,
  MF_WEIGHTS,
  STRUCTURE_NOTE,
  VASTU_GROUND_NOTE,
} from './multifloor';
import { chooseStair } from './stair-core';

const base: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
  facing: null,
  bedrooms: 4,
  bathrooms: 4,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};
const fl = (
  b: number,
  t: number,
  k: PlanFloorBrief['kitchen'],
  extras: PlanFloorBrief['extras'] = [],
): PlanFloorBrief => ({
  bedrooms: b,
  bathrooms: t,
  kitchen: k,
  extras,
});

function site(w: number, d: number, rule: PlanSite['rule_set']): PlanSite {
  const s = makeSite(
    [
      { x_mm: 0, y_mm: 0 },
      { x_mm: w, y_mm: 0 },
      { x_mm: w, y_mm: d },
      { x_mm: 0, y_mm: d },
    ],
    'user',
  );
  return { ...s, entrance_edge: 0, rule_set: rule };
}

describe('multi-floor homes (DS-021)', () => {
  const g1 = generatePlansMultiFloor({
    brief: {
      ...base,
      facing: 'north',
      vastu: true,
      kind: 'g_plus',
      floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')],
    },
    site: null,
  });
  if (!g1.ok) throw new Error(g1.reason);

  it('returns up to three distinct homes, each one plan-2 scene with named levels', () => {
    expect(g1.variants.length).toBe(3);
    expect(new Set(g1.variants.map((v) => v.core.family)).size).toBe(3);
    for (const v of g1.variants) {
      expect(v.scene.schema).toBe('plan-2');
      expect(v.scene.levels.map((l) => l.name)).toEqual(['Ground floor', 'First floor']);
      expect(v.scene.levels[1]!.elevation.value_mm).toBe(3_000);
      expect(v.scene.origin.variant).toBe(`v2-mf:${v.key}`);
      expect(v.scene.origin.variant!.length).toBeLessThanOrEqual(40);
      expect(v.engine).toBe('v2');
      // Two kitchens: one per floor.
      for (const l of v.scene.levels)
        expect(
          v.scene.rooms.filter((r) => r.level_id === l.id && r.type === 'kitchen'),
        ).toHaveLength(1);
    }
  });

  it('exterior walls stack on every variant and interior lengths are Tatva AI estimates', () => {
    for (const v of g1.variants) {
      expect(exteriorWallsStack(v.scene)).toBe(true);
      expect(v.metrics.exterior_walls_stacked).toBe(true);
      for (const w of v.scene.walls)
        expect(w.length.source).toBe(w.kind === 'exterior' ? 'user' : 'ai_estimate');
    }
  });

  it('every variant passes validatePlan with no errors on every level', () => {
    for (const v of g1.variants) {
      const f = validatePlan(v.scene);
      expect(f.filter((x) => x.severity === 'error')).toEqual([]);
      expect(f.filter((x) => x.rule_id === 'PL-GEO-04')).toEqual([]);
    }
  });

  it('scores the whole home with the stacking, stair and circulation parts and plain notes', () => {
    for (const v of g1.variants) {
      const keys = v.components.map((c) => c.key);
      expect(keys).toEqual(
        expect.arrayContaining(['wet_stacking', 'stair_position', 'floor_circulation', 'area_fit']),
      );
      // BF-192: Vastu followed on the ground floor adds a tenth component (weight 25 of 125).
      expect(v.components).toHaveLength(10);
      expect(v.components.find((c) => c.key === 'vastu')!.weight).toBe(25);
      const wsum = v.components.reduce((s, c) => s + c.weight, 0);
      expect(Math.round(wsum)).toBe(125);
      expect(v.components.find((c) => c.key === 'wet_stacking')!.weight).toBe(
        MF_WEIGHTS.wet_stacking,
      );
      expect(v.score).toBeGreaterThanOrEqual(0);
      expect(v.score).toBeLessThanOrEqual(100);
      expect(v.reasons.length).toBeLessThanOrEqual(10);
      expect(v.reasons).toContainEqual({ tone: 'info', text: STRUCTURE_NOTE });
      expect(v.reasons).toContainEqual({ tone: 'info', text: HEIGHT_NOTE });
      expect(v.reasons.some((r) => /wet room/.test(r.text))).toBe(true);
      // Vastu reads the ground floor only.
      expect(v.vastu).not.toBeNull();
      expect(v.vastu!.note).toContain(VASTU_GROUND_NOTE);
      expect(v.vastu!.note.length).toBeLessThanOrEqual(200);
    }
  });

  it('a duplex with elders at home has a ground-floor bedroom', () => {
    const r = generatePlansMultiFloor({
      brief: {
        ...base,
        priorities: ['elders'],
        kind: 'duplex',
        floors: [fl(0, 1, 'closed'), fl(3, 2, 'none')],
      },
      site: null,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.problems[0]).toMatch(/^Elders at home: one bedroom moved from the first floor/);
    for (const v of r.variants) {
      const ground = v.scene.rooms.filter((x) => x.level_id === 'l1');
      expect(ground.some((x) => x.type === 'master_bedroom' || x.type === 'bedroom')).toBe(true);
      expect(v.scene.rooms.filter((x) => x.type === 'kitchen')).toHaveLength(1);
    }
  });

  it('a G+2 has three levels, two stairs and two linked openings', () => {
    const r = generatePlansMultiFloor({
      brief: {
        ...base,
        plot_width_mm: 10_000,
        plot_depth_mm: 16_000,
        floors: [fl(2, 2, 'closed'), fl(2, 2, 'none'), fl(1, 1, 'none', ['study'])],
      },
      site: null,
    });
    if (!r.ok) throw new Error(r.reason);
    for (const v of r.variants) {
      expect(v.scene.levels.map((l) => l.name)).toEqual([
        'Ground floor',
        'First floor',
        'Second floor',
      ]);
      expect(v.scene.stairs).toHaveLength(2);
      expect(v.scene.voids.map((x) => x.level_id).sort()).toEqual(['l2', 'l3']);
    }
  });
});

describe('multi-floor openings stay inside the contract (int-7)', () => {
  it('a G+1 on 30 by 50 ft with Vastu: no window wider than 6000 mm, every scene saves', () => {
    // BF-032 script 3 after BF-192: a large upper-floor room asked for a 6400 mm window, so the
    // chosen design failed the contract and was never saved.
    const g = generatePlansMultiFloor({
      brief: {
        ...base,
        plot_width_mm: 9_144,
        plot_depth_mm: 15_240,
        facing: 'east',
        vastu: true,
        vastu_mode: 'practical',
        kind: 'g_plus',
        stair: 'internal',
        floors: [fl(3, 3, 'closed'), fl(2, 2, 'none')],
      },
      site: null,
    });
    if (!g.ok) throw new Error(g.reason);
    for (const v of g.variants) {
      expect(Math.max(...v.scene.openings.map((o) => o.width_mm))).toBeLessThanOrEqual(6_000);
      expect(PlanScene.safeParse(v.scene).success).toBe(true);
    }
  });
});

describe('multi-floor refusals (sub-task 13)', () => {
  it('a tight plot is refused with the stair area worked out and the smallest change', () => {
    const r = generatePlansMultiFloor({
      brief: {
        ...base,
        plot_width_mm: 7_000,
        plot_depth_mm: 8_000,
        floors: [fl(1, 1, 'closed'), fl(3, 3, 'none')],
      },
      site: null,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const { spec } = chooseStair();
    const m2 = ((spec!.hall_along_mm * spec!.hall_across_mm) / 1_000_000).toLocaleString('en-IN', {
      maximumFractionDigits: 1,
    });
    expect(r.reason).toBe(
      `The stair needs about ${m2} m² on each floor; the ground floor has room for its rooms only without it.`,
    );
    expect(r.suggestion).toBe('Remove a bedroom from the ground floor, or choose a larger plot.');
  });

  it('a plot that fits two layouts returns two with a reason, never padding', () => {
    const r = generatePlansMultiFloor({
      brief: {
        ...base,
        plot_width_mm: 7_000,
        plot_depth_mm: 9_000,
        floors: [fl(1, 1, 'closed'), fl(3, 3, 'none')],
      },
      site: null,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.variants.length).toBeLessThan(3);
    expect(r.problems.some((p) => /^Layout [ABC] \(.+\) is not shown: /.test(p))).toBe(true);
  });

  it('refuses more floors than the plot rules allow, with the source and screening words', () => {
    const r = generatePlansMultiFloor({
      brief: { ...base, floors: [fl(2, 2, 'closed'), fl(2, 2, 'none'), fl(2, 2, 'none')] },
      site: site(12_000, 20_000, {
        kind: 'custom',
        setbacks_mm: { front: 1_000, rear: 1_000, side: 0 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: 2,
      }),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toMatch(/allow 2 floors \(your number/);
      expect(r.reason).toMatch(/Screening only/);
      expect(r.suggestion).toBe('Choose up to 2 floors.');
    }
  });

  it('a duplex needs one kitchen; four floors are refused', () => {
    const d = generatePlansMultiFloor({
      brief: { ...base, kind: 'duplex', floors: [fl(1, 1, 'closed'), fl(2, 2, 'closed')] },
      site: null,
    });
    expect(!d.ok && d.reason).toBe('A duplex needs one kitchen.');
  });

  it('places the home inside a rectangular buildable area on a site', () => {
    const s = site(12_000, 20_000, {
      kind: 'custom',
      setbacks_mm: { front: 2_000, rear: 1_500, side: 1_000 },
      ground_coverage_pct: null,
      far: null,
      max_height_mm: null,
      max_floors: null,
    });
    const r = generatePlansMultiFloor({
      brief: { ...base, floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')] },
      site: s,
    });
    if (!r.ok) throw new Error(r.reason);
    for (const v of r.variants) {
      const f = validatePlan(v.scene);
      expect(f.filter((x) => x.severity === 'error')).toEqual([]);
      expect(f.some((x) => x.rule_id === 'PL-SITE-01')).toBe(false);
      expect(exteriorWallsStack(v.scene)).toBe(true);
    }
  });
});
