import type { HomeRequirements, PlanBrief, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { builtUpArea } from './areas';
import { regressionCases } from './benchmark';
import { areaAbout, roomSize } from './display-units';
import { engineFindings, isHardFinding } from './hard-checks';
import { type GenerateHomeResult, generateHome, type HomeOption } from './generate-home';
import { DEFAULT_BRIEF } from './language';
import {
  cannotFitView,
  checksStatus,
  compareOptions,
  measureOption,
  OPTION_THRESHOLDS,
  optionAlt,
  optionFacts,
  optionStrengths,
  STRENGTH_CANDIDATES,
  VASTU_NOT_CHECKED_FACING,
  vastuSummary,
} from './options-view';
import { emptyRequirements } from './requirements';
import { nationalRuleSet, rectSite } from './site';
import { validatePlan } from './validate';
import { vastuResultWords } from './vastu/words';

/**
 * BF-050: the option card words. Every number is rebuilt here from the scene; strengths are
 * strictly best and distinct; ties fall through; compare keeps only differences over the
 * thresholds; the checks line never says "Important issue"; Vastu never says "100" or "compliant".
 */

const ft = (f: number) => Math.round((f * 304.8) / 50) * 50;
const house = (p: Partial<PlanBrief> = {}): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  ...p,
});
function ok(r: GenerateHomeResult): HomeOption[] {
  if (!r.ok) throw new Error(`expected options: ${JSON.stringify(r).slice(0, 200)}`);
  return r.options;
}
function site(w: number, d: number): PlanSite {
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
    rule_set: nationalRuleSet({ front: 1_500, rear: 1_000, side: 0 }),
  };
}

const three = ok(
  generateHome(house({ plot_width_mm: ft(30), plot_depth_mm: ft(40), bedrooms: 3 }), null, {
    strict: true,
  }),
);
const onPlot = ok(
  generateHome(
    house({ plot_width_mm: ft(30), plot_depth_mm: ft(50), bedrooms: 2 }),
    site(ft(30), ft(50)),
    {
      strict: true,
    },
  ),
);

describe('optionFacts: every number rebuilt from the scene', () => {
  it('bedrooms, bathrooms, built-up area and room sizes, in feet and in metres', () => {
    for (const o of [...three, ...onPlot]) {
      const an = analysePlan(o.scene);
      // The outline inside the walls, or the centre line where that could not be built.
      const outline = (g: (typeof an.rooms)[number]) =>
        g.inner_polygon.length ? g.inner_polygon : (g.polygon ?? []);
      const rooms = an.rooms.filter((g) => outline(g).length);
      const sizeOf = (...types: string[]) => {
        const g = types
          .map((t) =>
            rooms.filter((r) => r.room.type === t).sort((a, b) => b.net_area_mm2 - a.net_area_mm2),
          )
          .find((l) => l.length)![0]!;
        const xs = outline(g).map((p) => p.x);
        const ys = outline(g).map((p) => p.y);
        return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)] as const;
      };
      for (const units of ['imperial', 'metric'] as const) {
        const f = optionFacts(o, units);
        const u = units === 'metric' ? 'metric' : 'imperial';
        expect(f.bedrooms).toBe(
          o.scene.rooms.filter((r) =>
            ['bedroom', 'master_bedroom', 'kids_bedroom'].includes(r.type),
          ).length,
        );
        expect(f.bathrooms).toBe(o.scene.rooms.filter((r) => r.type === 'bathroom').length);
        expect(f.built_up).toBe(areaAbout(builtUpArea(o.scene).value_mm2!, u));
        expect(f.living).toBe(roomSize(...sizeOf('living'), u));
        expect(f.master).toBe(roomSize(...sizeOf('master_bedroom', 'bedroom'), u));
      }
    }
  });

  it('feet first with square metres in brackets; metres alone for a metric plan', () => {
    const f = optionFacts(three[0]!, 'imperial');
    expect(f.built_up).toMatch(/^about [\d,]+ sq ft \(\d+ m²\)$/);
    expect(f.living).toMatch(/ft/);
    expect(optionFacts(three[0]!, 'metric').built_up).toMatch(/^about \d+ m²$/);
  });

  it('open space only with a plot, from openSpaceOf', () => {
    expect(optionFacts(three[0]!, 'imperial').open_space).toBeNull();
    const f = optionFacts(onPlot[0]!, 'imperial');
    expect(f.open_space).toBe(
      areaAbout(measureOption(onPlot[0]!.scene).open_space_mm2!, 'imperial'),
    );
  });
});

describe('optionStrengths', () => {
  const values = (opts: HomeOption[], id: string) => {
    const c = STRENGTH_CANDIDATES.find((x) => x.id === id)!;
    return { c, v: opts.map((o) => c.value(o, measureOption(o.scene))) };
  };

  it('each claimed strength is strictly best by the threshold, and no two options share one', () => {
    for (const opts of [three, onPlot]) {
      const s = optionStrengths(opts, 'imperial');
      expect(s).toHaveLength(opts.length);
      const claimed = s.filter((x) => x.id !== 'title').map((x) => x.id);
      expect(new Set(claimed).size).toBe(claimed.length);
      s.forEach((x, i) => {
        if (x.id === 'title') {
          expect(x.text).toBe(opts[i]!.title);
          return;
        }
        const { c, v } = values(opts, x.id);
        v.forEach((w, j) => {
          if (j === i || w === null) return;
          // No other option beats or comes within the threshold of the claimed value.
          if (c.better === 'more') expect(v[i]! - w).toBeGreaterThanOrEqual(c.threshold);
          else expect(w - v[i]!).toBeGreaterThanOrEqual(c.threshold);
        });
      });
    }
  });

  it('the strength line is rebuilt from the measured value', () => {
    const s = optionStrengths(three, 'imperial');
    s.forEach((x, i) => {
      const m = measureOption(three[i]!.scene);
      if (x.id === 'living')
        expect(x.text).toBe(
          `Biggest living room: ${roomSize(m.living!.w_mm, m.living!.d_mm, 'imperial')}`,
        );
      if (x.id === 'built_up')
        expect(x.text).toBe(`Smallest built-up area: ${areaAbout(m.built_up_mm2!, 'imperial')}`);
    });
  });

  it('ties fall through to the title (identical plans claim nothing)', () => {
    const a = three[0]!;
    const twins = [a, { ...a, key: 'B', title: 'Second' }, { ...a, key: 'C', title: 'Third' }];
    expect(optionStrengths(twins, 'imperial').map((x) => x.text)).toEqual([
      a.title,
      'Second',
      'Third',
    ]);
  });

  it('one option alone claims no "biggest": it shows its title', () => {
    expect(optionStrengths([three[0]!], 'imperial')).toEqual([
      { id: 'title', text: three[0]!.title },
    ]);
  });
});

describe('compareOptions', () => {
  it('omits differences under the thresholds (identical plans compare as similar)', () => {
    const a = three[0]!;
    expect(compareOptions([a, { ...a, key: 'B' }], 'imperial')).toEqual([]);
  });

  it('every listed size difference is over its threshold, with one value per option', () => {
    const d = compareOptions(three, 'imperial');
    const ms = three.map((o) => measureOption(o.scene));
    for (const x of d) {
      expect(x.values).toHaveLength(three.length);
      expect(x.plain).not.toMatch(/score|variant|warning|error|setback|FAR|PL-/i);
      if (x.topic === 'Living room') {
        const a = ms.map((m) => m.living!.area_mm2);
        expect(Math.max(...a) - Math.min(...a)).toBeGreaterThanOrEqual(OPTION_THRESHOLDS.area_mm2);
      }
      if (x.topic === 'Main bedroom') {
        const a = ms.map((m) => m.master!.area_mm2);
        expect(Math.max(...a) - Math.min(...a)).toBeGreaterThanOrEqual(OPTION_THRESHOLDS.area_mm2);
      }
    }
  });

  it('one option has nothing to compare', () => {
    expect(compareOptions([three[0]!], 'imperial')).toEqual([]);
  });
});

describe('checksStatus', () => {
  it('soft warnings count; no plot means plot limits are not checked', () => {
    for (const o of three) {
      const s = checksStatus(o);
      const n = o.soft_findings.filter((f) => f.severity !== 'info').length;
      expect(s.count).toBe(n);
      expect(s.text).toBe(
        n === 0 ? 'Looks good' : n === 1 ? '1 thing needs attention' : `${n} things need attention`,
      );
      expect(s.plot_limits).toBe('not_checked');
    }
    expect(checksStatus(onPlot[0]!).plot_limits).toBe('checked');
  });

  it('never "Important issue" for generateHome output (over the BF-041 regression set)', () => {
    const cases = regressionCases().filter(
      (c) => c.engine_path === 'v2' && !c.attempt && c.expect.kind !== 'cannot_fit',
    );
    expect(cases.length).toBeGreaterThan(3);
    let seen = 0;
    let ran = 0;
    for (const c of cases) {
      if (ran >= 8) break;
      const r = generateHome(c.brief, c.site);
      if (!r.ok) continue;
      ran++;
      for (const o of r.options) {
        seen++;
        const hard = [...validatePlan(o.scene), ...engineFindings(o.scene)].filter(isHardFinding);
        expect(hard).toEqual([]);
        expect(checksStatus(o).text).not.toMatch(/important issue/i);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('vastuSummary', () => {
  const req = (p: Partial<HomeRequirements>): HomeRequirements => ({
    ...emptyRequirements(),
    ...p,
  });
  it('absent when Vastu was not asked for', () => {
    expect(vastuSummary(three[0]!, req({ vastu_mode: 'off' }))).toBeNull();
    expect(vastuSummary(three[0]!, req({ vastu_mode: 'unknown' }))).toBeNull();
    expect(vastuSummary(three[0]!, null)).toBeNull();
  });

  it('not checked yet without a facing or north', () => {
    expect(vastuSummary(three[0]!, req({ vastu_mode: 'practical' }))).toBe(
      VASTU_NOT_CHECKED_FACING,
    );
  });

  it('a count of preferences, never "100" or "compliant"', () => {
    const opts = ok(
      generateHome(
        house({
          plot_width_mm: ft(30),
          plot_depth_mm: ft(40),
          bedrooms: 3,
          facing: 'east',
          vastu: true,
        }),
        null,
        { strict: true },
      ),
    );
    const r = req({ vastu_mode: 'follow', facing: 'east' });
    let counted = 0;
    for (const o of opts) {
      const s = vastuSummary(o, r)!;
      expect(s).not.toMatch(/100|compliant|%/i);
      if (o.vastu && o.vastu.of > 0) {
        counted++;
        // BF-192: the option's own sentence, then the plan label.
        expect(s).toBe(`${o.vastu_summary} ${vastuResultWords(o.vastu.label!)}.`);
      }
    }
    expect(counted).toBeGreaterThan(0);
  });
});

describe('optionAlt', () => {
  it('names the design and where the living room and bedrooms are', () => {
    for (const o of three) {
      const alt = optionAlt(o);
      expect(alt.startsWith(`Design ${o.key}: `)).toBe(true);
      expect(alt).toMatch(/three bedrooms/);
    }
  });
});

describe('cannotFitView: numbers equal generateHome numbers', () => {
  it('a 4 bedroom home on a 20 by 30 ft plot', () => {
    const r = generateHome(
      house({ plot_width_mm: ft(20), plot_depth_mm: ft(30), bedrooms: 4, bathrooms: 3 }),
    );
    if (r.ok || !('cannot_fit' in r)) throw new Error('expected a CannotFit');
    const cf = r.cannot_fit;
    expect(cf.cause).toBe('too_small');
    const v = cannotFitView(cf, 'imperial');
    expect(v.heading).toBe('Your plot is too small for everything you asked for');
    expect(v.sentence).toContain(areaAbout(cf.numbers.need_mm2!, 'imperial'));
    expect(v.sentence).toContain(areaAbout(cf.numbers.available_mm2!, 'imperial'));
    expect(cannotFitView(cf, 'metric').sentence).toContain(
      areaAbout(cf.numbers.need_mm2!, 'metric'),
    );
  });

  it('every cause has a plain heading and a sentence', () => {
    for (const cause of [
      'too_small',
      'too_narrow',
      'rule_cap',
      'shape_unsupported',
      'stair_no_space',
      'too_long',
      'engine_error',
    ] as const) {
      const v = cannotFitView({ cause, numbers: {}, relax_suggestions: [] }, 'imperial');
      expect(v.heading.length).toBeGreaterThan(10);
      expect(v.sentence.length).toBeGreaterThan(10);
      expect(`${v.heading} ${v.sentence}`).not.toMatch(/setback|FAR|\bAI\b|score/);
    }
    const narrow = cannotFitView(
      {
        cause: 'too_narrow',
        numbers: { width_mm: 5_000, min_width_mm: 6_100 },
        relax_suggestions: [],
      },
      'imperial',
    );
    expect(narrow.sentence).toBe(
      'The space you can build on is about 16 ft 5 in across at its narrowest. These rooms need about 20 ft.',
    );
  });
});
