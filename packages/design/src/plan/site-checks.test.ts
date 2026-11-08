import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanBrief, PlanScene, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { checkBrief, generatePlans } from './generate';
import { applyPlanCommand, applyPlanCommands } from './commands';
import { createBlankPlan } from './model';
import { makeSite, nationalRuleSet, rectSite, SCREENING_NOTE } from './site';
import {
  checkBriefOnSite,
  generatePlansOnSite,
  NON_RECTANGLE_ENVELOPE,
  outerSizeForEnvelope,
  siteFindings,
} from './site-checks';
import { SITE_RULES_VERSION } from './site-rules';
import { currentStatus, statusLadder, validatePlan } from './validate';

const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };
const road = (edge_index: number, value_mm = 9_000) => ({
  edge_index,
  road_width_mm: { value_mm, provenance: prov },
});
const custom = (
  front: number,
  rear: number,
  side: number,
  extra: Partial<{
    ground_coverage_pct: number | null;
    far: number | null;
    max_height_mm: number | null;
    max_floors: number | null;
  }> = {},
) => ({
  kind: 'custom' as const,
  setbacks_mm: { front, rear, side },
  ground_coverage_pct: null,
  far: null,
  max_height_mm: null,
  max_floors: null,
  ...extra,
});
const siteOf = (w: number, d: number, rule_set: PlanSite['rule_set'], roads = [road(0)]) => ({
  ...rectSite(w, d, 'user'),
  road_edges: roads,
  rule_set,
});
/** A plan with one closed rectangular room x0..x1, y0..y1 (centre lines) and a site. */
function planWithRoom(site: PlanSite, x: number, y: number, w: number, h: number): PlanScene {
  return applyPlanCommands(createBlankPlan('Test'), [
    { type: 'set_site', site },
    {
      type: 'add_rect_room',
      x_mm: x,
      y_mm: y,
      w_mm: w,
      h_mm: h,
      name: 'Living',
      room_type: 'living',
    },
  ]);
}
const ids = (plan: PlanScene) => siteFindings(plan).map((f) => f.rule_id);
const BANNED = /\b(approved|approval|compliant|compliance|sanctioned|sanction|passes)\b/i;

const brief = (patch: Partial<PlanBrief> = {}): PlanBrief => ({
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 12_000,
  facing: null,
  bedrooms: 2,
  bathrooms: 2,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
  ...patch,
});

describe('site screening checks (DS-018)', () => {
  it('PL-SITE-01: a wall over the setback line; PL-GEO-05 is replaced', () => {
    // 9 by 12 plot, front 3 m, sides 1 m: the envelope is x 1000 to 8000, y 3000 to 10500.
    const site = siteOf(9_000, 12_000, custom(3_000, 1_500, 1_000));
    const inside = planWithRoom(site, 1_500, 3_500, 6_000, 6_000);
    expect(ids(inside)).not.toContain('PL-SITE-01');
    const over = planWithRoom(site, 1_500, 2_000, 6_000, 6_000);
    const f = siteFindings(over).find((x) => x.rule_id === 'PL-SITE-01')!;
    expect(f.severity).toBe('warning');
    expect(f.basis).toBe('assumption');
    expect(f.message).toMatch(
      /past the setback line \(front 3 m, rear 1.5 m, side 1 m; your numbers\)/,
    );
    expect(f.source).toBe('Your numbers, typed in plot setup.');
    expect(f.element_ids.length).toBeGreaterThan(0);
    const all = validatePlan(over).map((x) => x.rule_id);
    expect(all).toContain('PL-SITE-01');
    expect(all).not.toContain('PL-GEO-05');
  });

  it('PL-SITE-01 without a rule set is the plot edge itself (geometric)', () => {
    const site = { ...rectSite(9_000, 12_000, 'user'), road_edges: [road(0)] };
    const plan = planWithRoom(site, 0, 0, 6_000, 6_000);
    const f = siteFindings(plan).find((x) => x.rule_id === 'PL-SITE-01')!;
    expect(f.basis).toBe('geometric');
    expect(f.message).toMatch(/outside the plot/);
  });

  it('PL-SITE-01 on a collapsed envelope says so with the setbacks', () => {
    const plan = planWithRoom(
      siteOf(6_000, 6_000, custom(3_000, 3_000, 1_000)),
      500,
      500,
      3_000,
      3_000,
    );
    const f = siteFindings(plan).find((x) => x.rule_id === 'PL-SITE-01')!;
    expect(f.message).toMatch(
      /The setbacks leave no buildable area on this plot \(setbacks: front 3 m/,
    );
  });

  it('PL-SITE-02: ground coverage over the limit', () => {
    const site = siteOf(9_000, 12_000, custom(0, 0, 0, { ground_coverage_pct: 30 }));
    const plan = planWithRoom(site, 1_000, 1_000, 7_000, 7_000);
    const f = siteFindings(plan).find((x) => x.rule_id === 'PL-SITE-02')!;
    expect(f.message).toMatch(/Ground coverage is about .* per cent of the plot/);
    expect(f.message).toMatch(/the limit used is 30 per cent \(your number\)/);
    expect(
      ids(
        planWithRoom(
          siteOf(9_000, 12_000, custom(0, 0, 0, { ground_coverage_pct: 90 })),
          1_000,
          1_000,
          7_000,
          7_000,
        ),
      ),
    ).not.toContain('PL-SITE-02');
  });

  it('PL-SITE-03: FAR over every floor; national guidance is a guideline with its clause', () => {
    // 9 by 12 = 108 m²: national FAR 1.8 (Table 3.3 row 4) allows 194.4 m².
    const site = siteOf(9_000, 12_000, nationalRuleSet({ front: 0, rear: 0, side: 0 }));
    let plan = planWithRoom(site, 500, 500, 8_000, 11_000);
    plan = applyPlanCommands(plan, [
      { type: 'add_level', name: 'Upper', height_mm: 3_000, copy: 'all', copy_from: 'l1' },
      { type: 'add_level', name: 'Upper', height_mm: 3_000, copy: 'all', copy_from: 'l1' },
    ]);
    const f = siteFindings(plan).find((x) => x.rule_id === 'PL-SITE-03')!;
    expect(f).toBeDefined();
    expect(f.basis).toBe('guideline');
    expect(f.source).toMatch(
      /Model Building Bye-Laws 2016, clause 3.4.3, Table 3.3 row 4, p.35, read 8 Nov 2026/,
    );
    expect(f.message).toMatch(/the limit used is 1.8 \(national guidance\)/);
  });

  it('PL-SITE-04: height and floors over the limit, from the levels', () => {
    const site = siteOf(9_000, 12_000, custom(0, 0, 0, { max_height_mm: 5_000, max_floors: 1 }));
    let plan = planWithRoom(site, 500, 500, 6_000, 6_000);
    plan = applyPlanCommand(plan, {
      type: 'add_level',
      name: 'Upper',
      height_mm: 3_000,
      copy: 'all',
      copy_from: 'l1',
    });
    const f = siteFindings(plan).filter((x) => x.rule_id === 'PL-SITE-04');
    expect(f).toHaveLength(2);
    expect(f[0]!.message).toMatch(/about 6 m tall .* the limit used is 5 m/);
    expect(f[1]!.message).toMatch(/2 floors .* the limit used is 1/);
  });

  it('PL-SITE-05: no road edge', () => {
    const site = siteOf(9_000, 12_000, null, []);
    const f = siteFindings(planWithRoom(site, 500, 500, 3_000, 3_000));
    expect(f.map((x) => [x.rule_id, x.severity])).toContainEqual(['PL-SITE-05', 'info']);
  });

  it('PL-SITE-06: an older rule list, and a city Tatva does not have', () => {
    const old = siteOf(9_000, 12_000, {
      kind: 'national',
      id: 'in-mbbl-2016',
      version: 'site-rules-2026.10-v1',
      setbacks_mm: { front: 0, rear: 0, side: 0 },
    });
    const f = siteFindings(planWithRoom(old, 500, 500, 3_000, 3_000)).find(
      (x) => x.rule_id === 'PL-SITE-06',
    )!;
    expect(f.message).toContain(SITE_RULES_VERSION);
    const city = siteOf(9_000, 12_000, {
      kind: 'city',
      id: 'gurugram',
      version: SITE_RULES_VERSION,
    });
    const g = siteFindings(planWithRoom(city, 500, 500, 3_000, 3_000)).find(
      (x) => x.rule_id === 'PL-SITE-06',
    )!;
    expect(g.message).toMatch(/No verified rules for this city/);
  });

  it('every message ends with the screening note and none claims approval', () => {
    const cases: PlanScene[] = [
      planWithRoom(
        siteOf(
          9_000,
          12_000,
          custom(3_000, 1_500, 1_000, {
            ground_coverage_pct: 10,
            far: 0.1,
            max_height_mm: 1_000,
            max_floors: 1,
          }),
        ),
        0,
        0,
        9_000,
        12_000,
      ),
      planWithRoom(siteOf(6_000, 6_000, custom(3_000, 3_000, 1_000), []), 0, 0, 3_000, 3_000),
      planWithRoom(
        siteOf(9_000, 12_000, { kind: 'city', id: 'x', version: 'y' }),
        0,
        0,
        3_000,
        3_000,
      ),
    ];
    const found = cases.flatMap((p) => siteFindings(p));
    expect(new Set(found.map((f) => f.rule_id))).toEqual(
      new Set(['PL-SITE-01', 'PL-SITE-02', 'PL-SITE-03', 'PL-SITE-04', 'PL-SITE-05', 'PL-SITE-06']),
    );
    for (const f of found) {
      expect(f.message.endsWith(SCREENING_NOTE)).toBe(true);
      expect(f.message).not.toMatch(BANNED);
      expect(f.severity).not.toBe('error');
    }
  });

  it('the banned words appear in no site engine source string', () => {
    for (const file of ['site.ts', 'site-checks.ts', join('site-rules', 'index.ts')]) {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const strings = text.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? [];
      for (const s of strings) expect(s, `${file}: ${s}`).not.toMatch(BANNED);
    }
  });

  it('site checks never lift a plan above rule_checked', () => {
    const plan = planWithRoom(
      siteOf(9_000, 12_000, custom(3_000, 1_500, 1_000)),
      1_500,
      3_500,
      6_000,
      6_000,
    );
    const ladder = statusLadder(plan, validatePlan(plan), null);
    expect(['user_edited', 'rule_checked', 'geometry_validated']).toContain(currentStatus(ladder));
    expect(ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(false);
  });
});

describe('the brief against the plot', () => {
  it('without a site it is checkBrief exactly', () => {
    for (const b of [
      brief(),
      brief({ plot_width_mm: 5_000 }),
      brief({ bedrooms: 4, plot_width_mm: 6_000, plot_depth_mm: 6_000 }),
    ]) {
      const a = checkBrief(b);
      const s = checkBriefOnSite(b, null);
      expect(s.ok).toBe(a.ok);
      if (!a.ok && !s.ok) expect([s.reason, s.suggestion]).toEqual([a.reason, a.suggestion]);
    }
  });

  it('refuses a brief too big for the envelope with a computed plot size', () => {
    const site = siteOf(9_000, 9_000, custom(3_000, 2_000, 1_500));
    const r = checkBriefOnSite(brief({ bedrooms: 4, bathrooms: 3 }), site);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toMatch(
      /this plot allows about 24 m² on one floor \(the buildable area after setbacks\)/,
    );
    expect(r.reason.endsWith(SCREENING_NOTE)).toBe(true);
    const n = Number(/at least about ([\d,]+) m²/.exec(r.suggestion)![1]!.replace(/,/g, ''));
    expect(r.suggestion).toMatch(/^Remove a bedroom, or choose a plot of at least about/);
    // Scaling the 81 m² plot by the shortfall gives more than 81 m².
    expect(n).toBeGreaterThan(81);
  });

  it('the coverage limit caps the area', () => {
    const site = siteOf(12_000, 15_000, custom(0, 0, 0, { ground_coverage_pct: 20 }));
    const r = checkBriefOnSite(brief({ bedrooms: 3 }), site);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/20 per cent coverage limit/);
  });

  it('a collapsed envelope is refused plainly', () => {
    const r = checkBriefOnSite(brief(), siteOf(6_000, 6_000, custom(3_000, 3_000, 1_000)));
    expect(!r.ok && r.reason).toMatch(/^The setbacks leave no buildable area on this plot/);
  });
});

describe('generator v1 on a rectangular envelope', () => {
  const site = siteOf(11_000, 16_000, custom(3_000, 1_500, 1_000));

  it('pre-fills the largest outer size and places plans with no PL-SITE-01', () => {
    const check = checkBriefOnSite(brief(), site);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    // Envelope x 1000..10000, y 3000..14500: less one 230 mm outer wall, down to 50 mm.
    expect(check.outer).toEqual({ x_mm: 1_115, y_mm: 3_115, width_mm: 8_750, depth_mm: 11_250 });
    const b = brief({ plot_width_mm: check.outer!.width_mm, plot_depth_mm: check.outer!.depth_mm });
    const res = generatePlansOnSite(b, site);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.variants).toHaveLength(generatePlans(b).ok ? 3 : 0);
    for (const v of res.variants) {
      expect(v.scene.site).toEqual(site);
      const found = validatePlan(v.scene).map((f) => f.rule_id);
      expect(found).not.toContain('PL-SITE-01');
      expect(found).not.toContain('PL-GEO-05');
      const xs = v.scene.nodes.map((n) => n.x_mm);
      expect(Math.min(...xs)).toBe(1_115);
    }
  });

  it('refuses an outer size larger than the envelope, and any non-rectangle envelope', () => {
    const big = generatePlansOnSite(brief({ plot_width_mm: 9_000, plot_depth_mm: 12_000 }), site);
    expect(!big.ok && big.reason).toMatch(/larger than the buildable area allows/);
    const L = {
      ...makeSite(
        [
          { x_mm: 0, y_mm: 0 },
          { x_mm: 20_000, y_mm: 0 },
          { x_mm: 20_000, y_mm: 10_000 },
          { x_mm: 10_000, y_mm: 10_000 },
          { x_mm: 10_000, y_mm: 20_000 },
          { x_mm: 0, y_mm: 20_000 },
        ],
        'user',
      ),
      road_edges: [road(0)],
      rule_set: custom(1_000, 1_000, 1_000),
    };
    const l = generatePlansOnSite(brief(), L);
    expect(!l.ok && l.reason).toBe(NON_RECTANGLE_ENVELOPE);
  });

  it('outer size helper rounds down to the 50 mm step', () => {
    expect(outerSizeForEnvelope({ x_mm: 0, y_mm: 0, width_mm: 7_329, depth_mm: 9_000 })).toEqual({
      x_mm: 115,
      y_mm: 115,
      width_mm: 7_050,
      depth_mm: 8_750,
    });
  });
});
