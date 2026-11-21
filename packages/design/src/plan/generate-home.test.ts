import {
  type PlanBrief,
  type PlanScene,
  PlanScene as PlanSceneSchema,
  type PlanSite,
} from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { multiFloorFixtures, planFixtures, regressionCases } from './benchmark';
import { briefNeedOnSite } from './cannot-fit';
import { briefAreaNeed } from './generate';
import {
  buildProgramme,
  defaultFloorProgramme,
  generatePlansMultiFloor,
  generatePlansV2,
  minFrameDepth,
  minFrameWidth,
  singleFloorBrief,
} from './generate-v2';
import {
  causeOfRule,
  causesOf,
  envelopeSides,
  frameDepthNumbers,
  generateHome,
  type GenerateHomeResult,
  passesPrecheck,
  PLAN_GENERATOR_VERSION,
  REFUSAL_TABLE,
  buildableWidth,
  minWidthFor,
  widestRoomMin,
} from './generate-home';
import { engineFindings, isHardFinding } from './hard-checks';
import { DEFAULT_BRIEF } from './language';
import { emptyRequirements } from './requirements';
import { buildableEnvelope, nationalRuleSet, rectSite, resolveSiteRules } from './site';
import { allowedFootprint } from './site-limits';
import { generatePlansOnSite, NON_RECTANGLE_ENVELOPE } from './site-checks';
import { validatePlan } from './validate';
import { analysePlan } from './analyse';
import { WET_FIGURES } from './india';
import { levelView } from './model';
import { hasShaft, outsideWindows } from './ventilation';

/**
 * BF-043: `generateHome`, the single entry point. Routing, the refusal table path by path, the
 * numbers recomputed, the stamp, and the promise that no option carries a hard finding.
 */

const KNOWN_CAUSES = [
  'too_small',
  'too_narrow',
  'rule_cap',
  'shape_unsupported',
  'stair_no_space',
  'too_long',
] as const;

const house = (p: Partial<PlanBrief> = {}): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  ...p,
});
const regression = (id: string) => regressionCases().find((c) => c.id === id)!;
const mfFixture = (id: string) => multiFloorFixtures().find((f) => f.id === id)!;
const planFixture = (id: string) => planFixtures().find((f) => f.id === id)!;

function refused(r: GenerateHomeResult) {
  if (r.ok || !('cannot_fit' in r))
    throw new Error(`expected a CannotFit, got ${JSON.stringify(r).slice(0, 200)}`);
  return r;
}
function options(r: GenerateHomeResult) {
  if (!r.ok) throw new Error(`expected options, got ${JSON.stringify(r).slice(0, 300)}`);
  return r;
}
const hardOf = (scene: PlanScene) =>
  [...validatePlan(scene), ...engineFindings(scene)].filter(isHardFinding);

describe('generateHome routing (D-BF-0430)', () => {
  it('one floor goes to v2 by default, stamped', () => {
    const r = options(
      generateHome(house({ plot_width_mm: 12_000, plot_depth_mm: 15_000 }), null, { strict: true }),
    );
    expect(r.engine).toBe('v2');
    for (const o of r.options) {
      expect(o.stamp).toEqual({ engine: 'v2', version: PLAN_GENERATOR_VERSION });
      expect(o.scene.origin.generator).toEqual(o.stamp);
      expect(o.scene.origin.variant).toMatch(/^v2:[ABC]$/);
      expect(o.score).not.toBeNull();
      expect(PlanSceneSchema.safeParse(o.scene).success).toBe(true);
    }
  });

  it('two and three floors go to the multi-floor path', () => {
    for (const id of ['mf03-g1-one-kitchen', 'mf09-g2']) {
      const f = mfFixture(id);
      const r = options(generateHome(f.brief, f.site, { strict: true }));
      expect(r.engine).toBe('v2-mf');
      for (const o of r.options) {
        expect(o.stamp.engine).toBe('v2-mf');
        expect(o.scene.origin.variant).toMatch(/^v2-mf:/);
        expect(o.core).toBeDefined();
        expect(o.scene.levels.length).toBe(f.brief.floors!.length);
      }
    }
  });

  it("engine 'v1' runs generator v1 (Advanced only) through the same filter", () => {
    const r = options(
      generateHome(
        house({ plot_width_mm: 12_000, plot_depth_mm: 15_000, bedrooms: 2, bathrooms: 2 }),
        null,
        {
          engine: 'v1',
          strict: true,
        },
      ),
    );
    expect(r.engine).toBe('v1');
    for (const o of r.options) {
      expect(o.stamp.engine).toBe('v1');
      expect(o.score).toBeNull();
      expect(hardOf(o.scene)).toEqual([]);
    }
    // A brief with floors ignores the v1 request: v1 cannot lay out floors.
    const f = mfFixture('mf03-g1-one-kitchen');
    expect(options(generateHome(f.brief, f.site, { engine: 'v1' })).engine).toBe('v2-mf');
  });

  it('v1 plans over a plot limit are removed', () => {
    const f = planFixture('s05-rect-noroad');
    const raw = generatePlansOnSite(f.brief, f.site!);
    expect(raw.ok).toBe(true);
    const over = raw.ok
      ? raw.variants.filter((v) =>
          validatePlan(v.scene).some((x) => /^PL-SITE/.test(x.rule_id) && x.severity === 'warning'),
        )
      : [];
    expect(over.length).toBeGreaterThan(0);
    const r = generateHome(f.brief, f.site, { engine: 'v1', strict: true });
    if (r.ok) for (const o of r.options) expect(hardOf(o.scene)).toEqual([]);
    else
      expect(refused(r).cannot_fit.numbers.candidates_removed).toBe(
        raw.ok ? raw.variants.length : 0,
      );
  });

  it('soft findings ride along; hard ones never', () => {
    const r = options(
      generateHome(house({ plot_width_mm: 12_000, plot_depth_mm: 16_000, bedrooms: 3 }), null, {
        strict: true,
      }),
    );
    for (const o of r.options) {
      expect(o.soft_findings.every((f) => !isHardFinding(f))).toBe(true);
      expect(o.soft_findings).toEqual(validatePlan(o.scene));
    }
  });
});

describe('the hard check hook (item 4)', () => {
  it('without the hook v2 output is unchanged; with it no candidate keeps a hard finding', () => {
    const brief = house({ plot_width_mm: 9_000, plot_depth_mm: 12_000, bedrooms: 2, bathrooms: 2 });
    const a = generatePlansV2({ brief, site: null });
    const b = generatePlansV2({ brief, site: null }, () => {}, {});
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const removed: string[][] = [];
    const c = generatePlansV2({ brief, site: null }, () => {}, {
      isHard: isHardFinding,
      onRemoved: (ids) => removed.push(ids),
    });
    if (c.ok) for (const v of c.variants) expect(hardOf(v.scene)).toEqual([]);
    expect(removed.every((ids) => ids.length > 0)).toBe(true);
  });

  it('the multi-floor path takes the same hook', () => {
    const f = mfFixture('mf03-g1-one-kitchen');
    const c = generatePlansMultiFloor({ brief: f.brief, site: f.site }, () => {}, {
      isHard: isHardFinding,
    });
    expect(c.ok).toBe(true);
    if (c.ok) for (const v of c.variants) expect(hardOf(v.scene)).toEqual([]);
  });
});

describe('the refusal table (item 7), path by path', () => {
  const causeOf = (reason: string) => REFUSAL_TABLE.find((r) => r.match(reason))?.cause ?? null;

  it('maps every engine refusal text to its cause', () => {
    expect(causeOf('This took too long; try fewer rooms or a simpler plot.')).toBe('too_long');
    expect(causeOf(NON_RECTANGLE_ENVELOPE)).toBe('shape_unsupported');
    expect(causeOf('Homes on two or three floors need a rectangular buildable area for now.')).toBe(
      'shape_unsupported',
    );
    expect(causeOf('The buildable area is too small or too narrow for outer walls.')).toBe(
      'too_narrow',
    );
    expect(causeOf("Your plot's rules allow 2 floors (your number: x). Screening only.")).toBe(
      'rule_cap',
    );
    expect(causeOf("3 floors at Tatva's default 3 m floor to floor are about 9 m tall; ...")).toBe(
      'rule_cap',
    );
    expect(
      causeOf('No stair Tatva draws meets the stair checks for a 3 m floor height (PL-STAIR-01).'),
    ).toBe('stair_no_space');
    expect(
      causeOf('The stair needs about 9.4 m² on each floor; the ground floor has room ...'),
    ).toBe('stair_no_space');
    expect(
      causeOf(
        'The rooms on the ground floor need at least about 80 m² ..., and the floor gives about 70 m².',
      ),
    ).toBe('too_small');
    expect(
      causeOf('These floors need at least about 300 m² ..., and the FAR limit of 1.5 allows ...'),
    ).toBe('rule_cap');
    expect(causeOf('The outer size 5 m by 5 m is too small for a home layout here.')).toBe(
      'too_small',
    );
    expect(
      causeOf(
        'These rooms need at least about 70 m² at their minimum sizes, and the outer size gives 36 m².',
      ),
    ).toBe('too_small');
    expect(causeOf('The setbacks leave no buildable area on this plot (setbacks: ...).')).toBe(
      'too_small',
    );
    expect(
      causeOf(
        'The outer size 9 m by 12 m is larger than the buildable area allows (8 m by 10 m ...).',
      ),
    ).toBe('too_small');
    expect(causeOf('The rooms do not fit across the width at their minimum sizes.')).toBe(
      'too_narrow',
    );
    expect(causeOf('The rooms do not fit across the depth at their minimum sizes.')).toBe(
      'too_small',
    );
  });

  it('outer size under 6 m: too_small with the sides', () => {
    const brief = house({ plot_width_mm: 5_000, plot_depth_mm: 8_000 });
    const r = refused(generateHome(brief, null, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_small');
    expect(r.cannot_fit.numbers).toEqual({ width_mm: 5_000, depth_mm: 8_000, min_side_mm: 6_000 });
  });

  it('rooms over the area (no plot): too_small with need and available recomputed', () => {
    const brief = house({ plot_width_mm: 6_500, plot_depth_mm: 7_000, bedrooms: 4, bathrooms: 3 });
    const r = refused(generateHome(brief, null, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_small');
    expect(r.cannot_fit.numbers.need_mm2).toBe(Math.round(briefAreaNeed(brief, 7_000)));
    expect(r.cannot_fit.numbers.available_mm2).toBe(6_500 * 7_000);
    for (const s of r.cannot_fit.relax_suggestions)
      expect(passesPrecheck({ ...brief, ...s.brief_patch }, null)).toBe(true);
  });

  it('rule cap on a plot: the engine’s CannotFit, numbers recomputed', () => {
    const c = regression('impossible-4bhk-20x30');
    const r = refused(generateHome(c.brief, c.site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('rule_cap');
    const env = buildableEnvelope(c.site, resolveSiteRules(c.site));
    if (!env.ok) throw new Error('envelope');
    expect(r.cannot_fit.numbers.need_mm2).toBe(briefNeedOnSite(singleFloorBrief(c.brief), env));
    expect(r.cannot_fit.numbers.allowed_mm2).toBe(allowedFootprint(c.site).allowed_mm2);
    expect(r.cannot_fit.limit?.kind).toBe('coverage');
  });

  it('too narrow: the width precheck, numbers recomputed', () => {
    const c = regression('impossible-too-narrow-12ft');
    const r = refused(generateHome(c.brief, c.site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_narrow');
    const env = buildableEnvelope(c.site, resolveSiteRules(c.site));
    if (!env.ok) throw new Error('envelope');
    expect(r.cannot_fit.numbers.width_mm).toBe(envelopeSides(env).width_mm);
    // Narrower than the widest room's own least width: too narrow before the area is looked at.
    expect(r.cannot_fit.numbers.min_width_mm).toBe(widestRoomMin(singleFloorBrief(c.brief)));
    expect(r.cannot_fit.numbers.width_mm).toBeLessThan(r.cannot_fit.numbers.min_width_mm!);
    expect(r.reason).not.toMatch(/RM-|PL-|error|warning/);
  });

  it('too narrow for a room beside a passage, once the area passes: the second width check', () => {
    // 3.5 m by 25 m buildable (3.5 by 28 m plot, front 2 m, rear 1 m, no side setback): wide
    // enough for one room and large enough by area, not for a room and a passage side by side.
    const site: PlanSite = {
      ...rectSite(3_500, 28_000, 'user'),
      road_edges: [],
      rule_set: {
        kind: 'custom',
        setbacks_mm: { front: 2_000, rear: 1_000, side: 0 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: null,
      },
    };
    const brief = house({ bedrooms: 1, bathrooms: 1, plot_width_mm: 5_000, plot_depth_mm: 4_000 });
    const w = buildableWidth(site)!;
    expect(w).toBeGreaterThanOrEqual(widestRoomMin(brief));
    expect(w).toBeLessThan(minWidthFor(brief));
    const r = refused(generateHome(brief, site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_narrow');
    expect(r.cannot_fit.numbers.min_width_mm).toBe(minFrameWidth(buildProgramme(brief)));
  });

  it('a plot too small by area and slightly narrow names the area first (BF-042 precheck)', () => {
    const site: PlanSite = {
      ...rectSite(9_000, 9_000, 'user'),
      rule_set: {
        kind: 'custom',
        setbacks_mm: { front: 3_000, rear: 2_000, side: 1_500 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: null,
      },
    };
    const r = refused(generateHome(house({ bedrooms: 4, bathrooms: 3 }), site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_small');
    expect(r.suggestion).toMatch(/Remove a bedroom, or choose a plot of at least about [\d,]+ m²/);
  });

  it('floors over the limit: rule_cap with the floors and the limit', () => {
    const f = mfFixture('mf16-refuse-floor-limit');
    const r = refused(generateHome(f.brief, f.site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('rule_cap');
    expect(r.cannot_fit.numbers).toEqual({ floors: 3, max_floors: 2 });
    expect(r.cannot_fit.limit).toMatchObject({ kind: 'floors', value: 2 });
  });

  it('shape: multi-floor on an L plot is laid out (EC-014); v1 off a rectangle is shape_unsupported', () => {
    const f = mfFixture('mf19-l-plot');
    const mf = generateHome(f.brief, f.site, { strict: true });
    expect(mf.ok).toBe(true);
    if (mf.ok) for (const o of mf.options) expect(hardOf(o.scene)).toEqual([]);
    const l = planFixture('l01-lshape-2bhk');
    const r = refused(generateHome(l.brief, l.site, { engine: 'v1', strict: true }));
    expect(r.cannot_fit.cause).toBe('shape_unsupported');
    expect(r.reason).toBe(NON_RECTANGLE_ENVELOPE);
    expect(r.cannot_fit.relax_suggestions).toEqual([]);
  });

  it('no room for the stair hall: stair_no_space with the hall and floor numbers', () => {
    const c = regression('floors-30x50-g2-east');
    const r = refused(generateHome(c.brief, c.site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('stair_no_space');
    const n = r.cannot_fit.numbers;
    expect(n.hall_mm2).toBeGreaterThan(0);
    expect(n.need_mm2! + n.hall_mm2!).toBeGreaterThan(n.floor_area_mm2! * 0.95);
  });

  it('every candidate removed: the cause of the most common removal, counts recomputed', () => {
    const c = regression('rooms-2bhk-study');
    const r = refused(generateHome(c.brief, c.site, { strict: true }));
    let removed = 0;
    const per = new Map<string, number>();
    generatePlansV2({ brief: singleFloorBrief(c.brief), site: c.site }, () => {}, {
      isHard: isHardFinding,
      onRemoved: (ids) => {
        removed++;
        for (const k of causesOf(ids)) per.set(k, (per.get(k) ?? 0) + 1);
      },
    });
    expect(r.cannot_fit.numbers.candidates_removed).toBe(removed);
    expect(removed).toBeGreaterThan(0);
    for (const [k, n] of per) expect(r.cannot_fit.numbers[`removed_${k}`]).toBe(n);
    expect(r.cannot_fit.cause).toBe('too_small');
    expect(r.reason).toMatch(/below its minimum size/);
    expect(r.reason).not.toMatch(/RM-0/);
    // Area answers are left out when the area already passes (D-BF-0435).
    expect(r.cannot_fit.relax_suggestions.map((s) => s.kind)).not.toContain('larger_plot');
  });

  it('a road on the long side: too_narrow with the depth from the entrance and the depth needed', () => {
    const c = regression('medium-30x40-east');
    const r = refused(generateHome(c.brief, c.site, { strict: true }));
    expect(r.cannot_fit.cause).toBe('too_narrow');
    const d = frameDepthNumbers(singleFloorBrief(c.brief), c.site)!;
    expect(r.cannot_fit.numbers.frame_depth_mm).toBe(d.frame_depth_mm);
    expect(r.cannot_fit.numbers.min_depth_mm).toBe(
      minFrameDepth(buildProgramme(singleFloorBrief(c.brief))),
    );
    expect(d.frame_depth_mm).toBeLessThan(d.min_depth_mm);
  });

  it('the time limit: too_long, suggestion unchanged', () => {
    const r = refused(
      generateHome(house({ plot_width_mm: 12_000, plot_depth_mm: 15_000 }), null, {
        overTime: () => true,
      }),
    );
    expect(r.cannot_fit.cause).toBe('too_long');
    expect(r.suggestion).toBe('Use the simpler layout engine.');
  });

  it('an engine exception: rethrown in tests, engine_error in production (logged without the brief)', () => {
    const boom = () => {
      throw new Error('boom');
    };
    const brief = house({ plot_width_mm: 12_000, plot_depth_mm: 15_000 });
    expect(() => generateHome(brief, null, { strict: true, onStage: boom })).toThrow('boom');
    const logged: string[] = [];
    const r = refused(generateHome(brief, null, { onStage: boom, onBug: (m) => logged.push(m) }));
    expect(r.cannot_fit.cause).toBe('engine_error');
    expect(r.reason).toBe('Tatva could not make layouts for this brief; nothing was changed.');
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain('12000');
  });

  it('causes from rule ids', () => {
    expect(causeOfRule('PL-SITE-02')).toBe('rule_cap');
    expect(causeOfRule('RM-01')).toBe('too_small');
    expect(causeOfRule('PL-GEN-STAIR')).toBe('stair_no_space');
    expect(causeOfRule('PL-GEO-04')).toBe('too_narrow');
    expect(causesOf(['RM-01', 'RM-02', 'RM-04'])).toEqual(['too_small']);
  });
});

describe('requirements input (BF-030)', () => {
  it('a missing plot returns needs and generates nothing', () => {
    expect(generateHome(emptyRequirements())).toEqual({ ok: false, needs: ['plot'] });
  });

  it('a full set of requirements generates, with the assumed fields', () => {
    const req = {
      ...emptyRequirements(),
      plot: { width_mm: 12_000, depth_mm: 15_000 },
      home: 'independent_house' as const,
      bedrooms: 2,
      bathrooms: 2,
    };
    const r = options(generateHome(req, null, { strict: true }));
    expect(r.assumed).toBeDefined();
  });

  it('a floor programme the engine cannot read asks about floors again', () => {
    const brief = house({
      plot_width_mm: 12_000,
      plot_depth_mm: 20_000,
      kind: 'duplex',
      stair: 'internal',
      floors: defaultFloorProgramme(house(), 'g_plus', 3),
    });
    const r = generateHome(brief, null);
    expect(r.ok).toBe(false);
    expect('needs' in r && r.needs).toEqual(['floors']);
  });
});

/** A plot of w by d on national rules, road on edge 0, setbacks by size (test inputs). */
function nationalSite(w: number, d: number): PlanSite {
  const area = (w * d) / 1_000_000;
  const setbacks =
    area <= 150
      ? { front: 1_500, rear: 1_000, side: 0 }
      : area <= 300
        ? { front: 3_000, rear: 1_500, side: 1_000 }
        : { front: 4_500, rear: 2_000, side: 1_500 };
  return {
    ...rectSite(w, d, 'user'),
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
    rule_set: nationalRuleSet(setbacks),
  };
}

describe('property: every option has zero hard findings, or a CannotFit with a known cause', () => {
  it('random briefs, 1 to 4 bedrooms, 1 to 3 floors, plots 6 to 25 m, with or without a plot', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 120, max: 500 }),
        fc.integer({ min: 120, max: 500 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 3 }),
        fc.boolean(),
        (w50, d50, beds, floors, onPlot) => {
          const w = w50 * 50;
          const d = d50 * 50;
          let brief = house({
            plot_width_mm: w,
            plot_depth_mm: d,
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
          const r = generateHome(brief, onPlot ? nationalSite(w, d) : null, {
            strict: true,
            budget: 60,
          });
          if (r.ok) {
            expect(r.options.length).toBeGreaterThan(0);
            for (const o of r.options) expect(hardOf(o.scene)).toEqual([]);
          } else if ('cannot_fit' in r) {
            expect(KNOWN_CAUSES).toContain(r.cannot_fit.cause);
            expect(Object.values(r.cannot_fit.numbers).every(Number.isFinite)).toBe(true);
          } else expect(r.needs.length).toBeGreaterThan(0);
          return true;
        },
      ),
      { numRuns: 30, seed: 4343 },
    );
  }, 240_000);
});

describe('BF-045: generated bathroom ventilators', () => {
  const min = WET_FIGURES.bath_opening_min_mm2.value;
  const minWidth = WET_FIGURES.bath_opening_min_width_mm.value;
  /** Bathrooms with an outside wall and no shaft, each with its outside openings checked. */
  function checkScene(scene: PlanScene, label: string): number {
    let checked = 0;
    for (const level of scene.levels) {
      const view = levelView(scene, level.id);
      const a = analysePlan(view);
      for (const g of a.rooms) {
        if (g.room.type !== 'bathroom' || g.face === null) continue;
        const outside = a.faces[g.face]!.edges.some((ei) => a.edges[ei]!.faces.includes(-1));
        if (!outside || hasShaft(view, g)) continue;
        const ws = outsideWindows(a, g.room.id);
        const area = ws.reduce((sum, w) => sum + w.width_mm * w.height_mm, 0);
        expect(area, `${label} ${g.room.name}`).toBeGreaterThanOrEqual(min);
        expect(Math.max(...ws.map((w) => w.width_mm))).toBeGreaterThanOrEqual(minWidth);
        checked++;
      }
    }
    return checked;
  }
  // One test per fixture keeps each well under the time limit on a loaded laptop.
  const cases = [
    ...planFixtures().filter((f) => !f.expect_refusal),
    ...multiFloorFixtures().filter((f) => !f.expect_refusal),
  ];
  it.each(cases.map((f) => [f.id, f] as const))(
    '%s: every bathroom with an outside wall has outside openings of at least 0.3 m2',
    (_id, f) => {
      const r = generateHome(f.brief, f.site);
      if (!r.ok) return;
      let checked = 0;
      for (const o of r.options)
        checked += checkScene(o.scene, `${f.id} ${o.scene.origin.variant}`);
      expect(checked).toBeGreaterThan(0);
    },
  );
  it('generator v1 bathrooms too (golden brief)', () => {
    const r = generateHome(house({ plot_width_mm: 12_000, plot_depth_mm: 15_000 }), null, {
      engine: 'v1',
    });
    if (!r.ok) throw new Error('v1 gave no options');
    let checked = 0;
    for (const o of r.options) checked += checkScene(o.scene, o.scene.origin.variant ?? 'v1');
    expect(checked).toBeGreaterThan(0);
  });
});
