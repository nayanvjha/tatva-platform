import {
  type PlanBrief,
  type PlanFloorBrief,
  type PlanScene,
  PlanScene as PlanSceneSchema,
  type PlanSite,
} from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from '../../geometry';
import { lPlot, trapezoid } from '../benchmark/fixtures';
import { generateHome } from '../generate-home';
import { engineFindings, isHardFinding } from '../hard-checks';
import { DEFAULT_BRIEF } from '../language';
import { makeSite, nationalRuleSet } from '../site';
import { siteFindings } from '../site-checks';
import { validatePlan } from '../validate';
import { largestInnerRect, rectInside } from './geom';
import {
  defaultFloorProgramme,
  exteriorWallsStack,
  generatePlansMultiFloor,
  MF_MIN_RECT_MM,
  MF_NO_RECTANGLE,
  MF_RECTANGLE_NOTE_START,
} from './index';

/**
 * EC-014 (D-EC-1402, D-EC-1403): homes on two or three floors on plots whose buildable area is not
 * a rectangle (L-shaped, splayed, cut corner) are laid out on the largest rectangle inside it, and
 * property tests hold the plot constraints for every generated option on irregular plots.
 */

/** The note an option on an inner rectangle carries, with its outside size. */
const RECT_NOTE = {
  test: (t: string) =>
    t.startsWith(MF_RECTANGLE_NOTE_START) &&
    / \(about [\d.]+ m by [\d.]+ m outside\); the rest of the plot stays open\.$/.test(t),
};

const KNOWN_CAUSES = [
  'too_small',
  'too_narrow',
  'rule_cap',
  'shape_unsupported',
  'stair_no_space',
  'too_long',
] as const;

const fl = (b: number, t: number, k: PlanFloorBrief['kitchen']): PlanFloorBrief => ({
  bedrooms: b,
  bathrooms: t,
  kitchen: k,
  extras: [],
});

const house = (p: Partial<PlanBrief> = {}): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  ...p,
});

function onRoad(s: PlanSite, rule: PlanSite['rule_set']): PlanSite {
  return {
    ...s,
    road_edges: [
      {
        edge_index: 0,
        road_width_mm: {
          value_mm: 9_000,
          provenance: { source: 'user', confidence: null, uncertainty_mm: 10, note: null },
        },
      },
    ],
    entrance_edge: 0,
    rule_set: rule,
  };
}

const CUSTOM: PlanSite['rule_set'] = {
  kind: 'custom',
  setbacks_mm: { front: 2_000, rear: 1_500, side: 1_000 },
  ground_coverage_pct: null,
  far: null,
  max_height_mm: null,
  max_floors: null,
};

/** National rules with setbacks by plot area (the regression set's Tatva assumption). */
function national(s: PlanSite): PlanSite['rule_set'] {
  const xs = s.plot.map((p) => p.x_mm);
  const ys = s.plot.map((p) => p.y_mm);
  const area = ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / 1e6;
  return nationalRuleSet(
    area <= 150
      ? { front: 1_500, rear: 1_000, side: 0 }
      : area <= 300
        ? { front: 3_000, rear: 1_500, side: 1_000 }
        : { front: 4_500, rear: 2_000, side: 1_500 },
  );
}

const hardOf = (scene: PlanScene) =>
  [...validatePlan(scene), ...engineFindings(scene)].filter(isHardFinding);

/** Every wall's outer faces lie on or inside the plot (the plot line, 1 mm tolerance). */
function wallsInsidePlot(scene: PlanScene, site: PlanSite): boolean {
  const plot = site.plot.map((p) => ({ x: p.x_mm, y: p.y_mm }));
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  for (const w of scene.walls) {
    const a = byId.get(w.a)!;
    const b = byId.get(w.b)!;
    const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) || 1;
    const nx = (-(b.y_mm - a.y_mm) / len) * (w.thickness_mm / 2 - 1);
    const ny = ((b.x_mm - a.x_mm) / len) * (w.thickness_mm / 2 - 1);
    for (const p of [a, b])
      for (const s of [1, -1])
        if (!pointInPolygon({ x: p.x_mm + s * nx, y: p.y_mm + s * ny }, plot)) return false;
  }
  return true;
}

describe('largestInnerRect', () => {
  it('returns a rectangle itself (on the 50 mm grid)', () => {
    const r = largestInnerRect([
      { x: 0, y: 0 },
      { x: 9_000, y: 0 },
      { x: 9_000, y: 12_000 },
      { x: 0, y: 12_000 },
    ]);
    expect(r).toEqual({ x0: 0, y0: 0, x1: 9_000, y1: 12_000 });
  });

  it('picks the larger arm of an L', () => {
    const L = [
      { x: 0, y: 0 },
      { x: 10_000, y: 0 },
      { x: 10_000, y: 4_000 },
      { x: 4_000, y: 4_000 },
      { x: 4_000, y: 9_000 },
      { x: 0, y: 9_000 },
    ];
    expect(largestInnerRect(L)).toEqual({ x0: 0, y0: 0, x1: 10_000, y1: 4_000 });
    // With a 5 m minimum depth only the tall arm qualifies.
    expect(largestInnerRect(L, 0, 5_000)).toEqual({ x0: 0, y0: 0, x1: 4_000, y1: 9_000 });
  });

  it('stays inside a splayed side and inside the caller test', () => {
    const T = [
      { x: 0, y: 0 },
      { x: 8_000, y: 0 },
      { x: 11_000, y: 12_000 },
      { x: 0, y: 12_000 },
    ];
    const r = largestInnerRect(T)!;
    expect(rectInside(T, r)).toBe(true);
    expect(r.x1 - r.x0).toBeGreaterThanOrEqual(8_000);
    const narrower = largestInnerRect(T, 0, 0, 250, (q) => q.x1 <= 7_000)!;
    expect(narrower.x1).toBeLessThanOrEqual(7_000);
  });

  it('is null when no rectangle reaches the minimum', () => {
    const thin = [
      { x: 0, y: 0 },
      { x: 5_000, y: 0 },
      { x: 5_500, y: 20_000 },
      { x: 0, y: 20_000 },
    ];
    expect(largestInnerRect(thin, MF_MIN_RECT_MM, MF_MIN_RECT_MM)).toBeNull();
  });

  it('rectInside refuses a corner poking past a splayed side by a few mm', () => {
    const T = [
      { x: 0, y: 0 },
      { x: 9_000, y: 0 },
      { x: 11_000, y: 10_000 },
      { x: 0, y: 10_000 },
    ];
    expect(rectInside(T, { x0: 0, y0: -10, x1: 9_000, y1: 5_000 })).toBe(false);
    expect(rectInside(T, { x0: 0, y0: 0, x1: 9_000, y1: 5_000 })).toBe(true);
  });
});

describe('multi-floor on a buildable area that is not a rectangle (D-EC-1402)', () => {
  it('lays out G+1 on an L-shaped and a splayed plot, floors stacked, inside the setbacks', () => {
    for (const s of [lPlot(16_000, 22_000, 6_000, 8_000), trapezoid(13_000, 20_000, 3_000)]) {
      const site = onRoad(s, CUSTOM);
      const r = generatePlansMultiFloor({
        brief: house({
          plot_width_mm: 16_000,
          plot_depth_mm: 22_000,
          bedrooms: 4,
          bathrooms: 4,
          floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')],
        }),
        site,
      });
      if (!r.ok) throw new Error(r.reason);
      expect(r.variants.length).toBeGreaterThan(0);
      for (const v of r.variants) {
        expect(PlanSceneSchema.safeParse(v.scene).success).toBe(true);
        expect(validatePlan(v.scene).filter((x) => x.severity === 'error')).toEqual([]);
        expect(siteFindings(v.scene).filter((f) => f.rule_id === 'PL-SITE-01')).toEqual([]);
        expect(exteriorWallsStack(v.scene)).toBe(true);
        expect(v.reasons.some((x) => x.tone === 'info' && RECT_NOTE.test(x.text))).toBe(true);
      }
    }
  });

  it('a rectangular buildable area carries no rectangle note (output unchanged)', () => {
    const site = onRoad(
      makeSite(
        [
          { x_mm: 0, y_mm: 0 },
          { x_mm: 12_000, y_mm: 0 },
          { x_mm: 12_000, y_mm: 20_000 },
          { x_mm: 0, y_mm: 20_000 },
        ],
        'user',
      ),
      CUSTOM,
    );
    const r = generatePlansMultiFloor({
      brief: house({
        plot_width_mm: 12_000,
        plot_depth_mm: 20_000,
        bedrooms: 4,
        bathrooms: 4,
        floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')],
      }),
      site,
    });
    if (!r.ok) throw new Error(r.reason);
    for (const v of r.variants) expect(v.reasons.some((x) => RECT_NOTE.test(x.text))).toBe(false);
  });

  it('says so, as too_narrow, when no 6 m by 6 m rectangle fits', () => {
    const site = onRoad(trapezoid(7_800, 24_000, 600), CUSTOM);
    const brief = house({
      plot_width_mm: 8_400,
      plot_depth_mm: 24_000,
      bedrooms: 2,
      bathrooms: 2,
      kind: 'g_plus',
      stair: 'internal',
      floors: [fl(1, 1, 'closed'), fl(1, 1, 'none')],
    });
    const mf = generatePlansMultiFloor({ brief, site });
    expect(!mf.ok && mf.reason).toBe(MF_NO_RECTANGLE);
    const r = generateHome(brief, site, { strict: true });
    expect(r.ok).toBe(false);
    if (!r.ok && 'cannot_fit' in r) {
      expect(r.cannot_fit.cause).toBe('too_narrow');
      expect(r.cannot_fit.numbers.min_width_mm).toBe(MF_MIN_RECT_MM);
    } else throw new Error('expected a CannotFit');
  });
});

/** An L-shaped, splayed or cut-corner plot from the drawn numbers (50 mm steps). */
const irregularPlot = fc
  .record({
    shape: fc.constantFrom('l' as const, 'trap' as const, 'cut' as const),
    w: fc.integer({ min: 180, max: 500 }),
    d: fc.integer({ min: 200, max: 560 }),
    a: fc.integer({ min: 20, max: 45 }),
    b: fc.integer({ min: 20, max: 45 }),
  })
  .map(({ shape, w, d, a, b }) => {
    const W = w * 50;
    const D = d * 50;
    const cw = Math.round((W * a) / 100 / 50) * 50;
    const cd = Math.round((D * b) / 100 / 50) * 50;
    const s =
      shape === 'l'
        ? lPlot(W, D, cw, cd)
        : shape === 'trap'
          ? trapezoid(W, D, Math.round(cw / 2 / 50) * 50)
          : makeSite(
              [
                { x_mm: 0, y_mm: 0 },
                { x_mm: W, y_mm: 0 },
                { x_mm: W, y_mm: D - cd },
                { x_mm: W - cw, y_mm: D },
                { x_mm: 0, y_mm: D },
              ],
              'user',
            );
    return { shape, W, D, site: s };
  });

describe('property: plot constraints hold on irregular plots (D-EC-1403)', () => {
  it('one to three floors: every option inside the plot with zero hard findings, or a known cause', () => {
    let laidOut = 0;
    let multiLaidOut = 0;
    fc.assert(
      fc.property(
        irregularPlot,
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        fc.boolean(),
        ({ W, D, site: raw }, floors, beds, nationalRules) => {
          const site = onRoad(raw, nationalRules ? national(raw) : CUSTOM);
          let brief = house({
            plot_width_mm: W,
            plot_depth_mm: D,
            bedrooms: beds,
            bathrooms: Math.min(beds, 3),
          });
          if (floors > 1)
            brief = {
              ...brief,
              kind: 'g_plus',
              stair: 'internal',
              floors: defaultFloorProgramme(brief, 'g_plus', floors),
            };
          const r = generateHome(brief, site, { strict: true, budget: 60 });
          if (r.ok) {
            expect(r.options.length).toBeGreaterThan(0);
            laidOut++;
            if (floors > 1) multiLaidOut++;
            for (const o of r.options) {
              expect(hardOf(o.scene)).toEqual([]);
              expect(siteFindings(o.scene).filter(isHardFinding)).toEqual([]);
              expect(wallsInsidePlot(o.scene, site)).toBe(true);
              expect(o.scene.levels.length).toBe(floors);
              if (floors > 1) expect(exteriorWallsStack(o.scene)).toBe(true);
            }
          } else if ('cannot_fit' in r) {
            expect(KNOWN_CAUSES).toContain(r.cannot_fit.cause);
            expect(Object.values(r.cannot_fit.numbers).every(Number.isFinite)).toBe(true);
          } else expect(r.needs.length).toBeGreaterThan(0);
          return true;
        },
      ),
      { numRuns: 40, seed: 1402 },
    );
    // The property must exercise real layouts, multi-floor ones included (not only refusals).
    expect(laidOut).toBeGreaterThan(5);
    expect(multiLaidOut).toBeGreaterThan(0);
  }, 300_000);
});
