import type { PlanBrief, PlanFloorBrief, PlanSite } from '@tatva/contracts';
import {
  canonicalJson,
  generatePlansMultiFloor,
  hash32,
  type GenerateMFResult,
} from '../generate-v2';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import { makeSite, nationalRuleSet, rectSite } from '../site';
import { validatePlan } from '../validate';
import { PLAN_FIXTURE_LABEL } from './fixtures';
import {
  emptySiteTally,
  limitCell,
  SITE_RULE_WORDS,
  type SiteFindingCounts,
  type SiteLimitsUsed,
  siteLimitsUsed,
  sumSiteTallies,
  tallySiteFindings,
} from './site-limits';

/**
 * The multi-floor benchmark (DS-021 sub-task 15): synthetic two- and three-floor briefs added to
 * DS-019's benchmark, a regression set, not a measure of homeowner satisfaction. Every size,
 * setback and road width is made up for the test (a Tatva assumption). Metrics: validity,
 * reachability across levels, stair valid (no regulation-basis PL-STAIR warning), void linked
 * (PL-VOID-01 absent), exterior walls stacked, wet stacking ratio, refusals, determinism and run
 * time. Single-floor results are checked unchanged by DS-019's own benchmark.
 */

export const MF_FIXTURE_SET = 'plan-v2-multifloor';

export interface MultiFloorFixture {
  id: string;
  description: string;
  brief: PlanBrief;
  site: PlanSite | null;
  kind:
    | 'g_plus_two_kitchens'
    | 'g_plus_one_kitchen'
    | 'duplex'
    | 'g_plus_2'
    | 'external'
    | 'either'
    | 'elders'
    | 'site'
    | 'refuse';
  expect_refusal: boolean;
}

const f = (
  bedrooms: number,
  bathrooms: number,
  kitchen: PlanFloorBrief['kitchen'],
  extras: PlanFloorBrief['extras'] = [],
  more: Partial<PlanFloorBrief> = {},
): PlanFloorBrief => ({ bedrooms, bathrooms, kitchen, extras, ...more });

const b = (
  w: number,
  d: number,
  floors: PlanFloorBrief[],
  p: Partial<PlanBrief> = {},
): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  plot_width_mm: w,
  plot_depth_mm: d,
  bedrooms: Math.max(
    1,
    Math.min(
      4,
      floors.reduce((s, x) => s + x.bedrooms, 0),
    ),
  ),
  bathrooms: Math.max(
    1,
    Math.min(
      4,
      floors.reduce((s, x) => s + x.bathrooms, 0),
    ),
  ),
  floors,
  ...p,
});

function rectWithRules(w: number, d: number, rule: PlanSite['rule_set'], road = 9_000): PlanSite {
  return {
    ...rectSite(w, d, 'user'),
    road_edges: [
      { edge_index: 0, road_width_mm: { value_mm: road, provenance: provenance('user', road) } },
    ],
    entrance_edge: 0,
    rule_set: rule,
  };
}

const custom = (floors: number | null): PlanSite['rule_set'] => ({
  kind: 'custom',
  setbacks_mm: { front: 2_000, rear: 1_500, side: 1_000 },
  ground_coverage_pct: null,
  far: null,
  max_height_mm: null,
  max_floors: floors,
});

export function multiFloorFixtures(): MultiFloorFixture[] {
  const L = makeSite(
    [
      [0, 0],
      [14_000, 0],
      [14_000, 12_000],
      [8_000, 12_000],
      [8_000, 20_000],
      [0, 20_000],
    ].map(([x, y]) => ({ x_mm: x!, y_mm: y! })),
    'user',
  );
  return [
    {
      id: 'mf01-g1-two-kitchens',
      description: 'G+1, a 2BHK on each floor, 9 by 15 m',
      brief: b(9_000, 15_000, [f(2, 2, 'closed'), f(2, 2, 'closed')], { kind: 'g_plus' }),
      site: null,
      kind: 'g_plus_two_kitchens',
      expect_refusal: false,
    },
    {
      id: 'mf02-g1-two-kitchens-large',
      description: 'G+1, 3BHK below and 2BHK above with extras, 10 by 18 m',
      brief: b(
        10_000,
        18_000,
        [f(3, 3, 'closed', ['pooja', 'utility']), f(2, 2, 'open', ['balcony'])],
        { kind: 'g_plus' },
      ),
      site: null,
      kind: 'g_plus_two_kitchens',
      expect_refusal: false,
    },
    {
      id: 'mf03-g1-one-kitchen',
      description: 'G+1, one kitchen, bedrooms above, 9 by 15 m',
      brief: b(9_000, 15_000, [f(2, 2, 'closed'), f(2, 2, 'none')]),
      site: null,
      kind: 'g_plus_one_kitchen',
      expect_refusal: false,
    },
    {
      id: 'mf04-g1-one-kitchen-study',
      description: 'G+1, one kitchen, study and balcony above, 10 by 16 m',
      brief: b(10_000, 16_000, [
        f(1, 1, 'closed', ['foyer']),
        f(2, 2, 'none', ['study', 'balcony']),
      ]),
      site: null,
      kind: 'g_plus_one_kitchen',
      expect_refusal: false,
    },
    {
      id: 'mf05-duplex',
      description: 'Duplex, one bedroom below and three above, 9 by 15 m',
      brief: b(9_000, 15_000, [f(1, 1, 'closed'), f(3, 2, 'none')], {
        kind: 'duplex',
        stair: 'internal',
      }),
      site: null,
      kind: 'duplex',
      expect_refusal: false,
    },
    {
      id: 'mf06-duplex-open-kitchen',
      description: 'Duplex, open kitchen and foyer, study above, 10 by 15 m',
      brief: b(10_000, 15_000, [f(1, 1, 'open', ['foyer']), f(2, 2, 'none', ['study'])], {
        kind: 'duplex',
        priorities: ['work_from_home'],
      }),
      site: null,
      kind: 'duplex',
      expect_refusal: false,
    },
    {
      id: 'mf07-duplex-elders',
      description:
        'Duplex with elders at home and no ground-floor bedroom asked for (one moves down), 9 by 15 m',
      brief: b(9_000, 15_000, [f(0, 1, 'closed'), f(3, 2, 'none')], {
        kind: 'duplex',
        priorities: ['elders'],
      }),
      site: null,
      kind: 'elders',
      expect_refusal: false,
    },
    {
      id: 'mf08-g1-elders',
      description: 'G+1 with elders at home, a bedroom on each floor, 9 by 14 m',
      brief: b(9_000, 14_000, [f(1, 1, 'closed'), f(2, 2, 'none')], {
        priorities: ['elders', 'children'],
      }),
      site: null,
      kind: 'elders',
      expect_refusal: false,
    },
    {
      id: 'mf09-g2',
      description: 'G+2, a 2BHK below and two bedrooms on each upper floor, 10 by 16 m',
      brief: b(10_000, 16_000, [f(2, 2, 'closed'), f(2, 2, 'none'), f(2, 2, 'none')]),
      site: null,
      kind: 'g_plus_2',
      expect_refusal: false,
    },
    {
      id: 'mf10-g2-three-kitchens',
      description: 'G+2, a home on each floor, 11 by 18 m',
      brief: b(11_000, 18_000, [f(2, 2, 'closed'), f(2, 2, 'closed'), f(2, 1, 'closed')]),
      site: null,
      kind: 'g_plus_2',
      expect_refusal: false,
    },
    {
      id: 'mf11-external-two-kitchens',
      description: 'G+1 with an outside stair, a 2BHK on each floor, 9 by 15 m',
      brief: b(9_000, 15_000, [f(2, 2, 'closed'), f(2, 2, 'closed')], { stair: 'external' }),
      site: null,
      kind: 'external',
      expect_refusal: false,
    },
    {
      id: 'mf12-external-rooms-above',
      description: 'G+1 with an outside stair, bedrooms above, 10 by 16 m',
      brief: b(10_000, 16_000, [f(2, 2, 'closed'), f(2, 2, 'none', ['balcony'])], {
        stair: 'external',
      }),
      site: null,
      kind: 'external',
      expect_refusal: false,
    },
    {
      id: 'mf13-either-stair',
      description: 'G+1, stair inside or outside, 9 by 15 m, facing east with Vastu on',
      brief: b(9_000, 15_000, [f(2, 2, 'closed', ['pooja']), f(2, 2, 'closed')], {
        stair: 'either',
        facing: 'east',
        vastu: true,
      }),
      site: null,
      kind: 'either',
      expect_refusal: false,
    },
    {
      id: 'mf14-site-rectangle',
      description: 'G+1 on a 12 by 20 m plot with typed setbacks',
      brief: b(12_000, 20_000, [f(2, 2, 'closed'), f(2, 2, 'closed')]),
      site: rectWithRules(12_000, 20_000, custom(null)),
      kind: 'site',
      expect_refusal: false,
    },
    {
      id: 'mf15-site-national',
      description: 'Duplex on a 12 by 18 m plot with national guidance and setbacks',
      brief: b(12_000, 18_000, [f(1, 1, 'closed'), f(3, 3, 'none')], { kind: 'duplex' }),
      site: rectWithRules(
        12_000,
        18_000,
        nationalRuleSet({ front: 2_000, rear: 1_500, side: 1_000 }),
      ),
      kind: 'site',
      expect_refusal: false,
    },
    {
      id: 'mf16-refuse-floor-limit',
      description: 'G+2 where the typed rules allow 2 floors (refused)',
      brief: b(12_000, 20_000, [f(2, 2, 'closed'), f(2, 2, 'none'), f(2, 2, 'none')]),
      site: rectWithRules(12_000, 20_000, custom(2)),
      kind: 'refuse',
      expect_refusal: true,
    },
    {
      id: 'mf17-refuse-tight',
      description: 'G+1 on 7 by 8 m: the stair does not fit with the rooms (refused)',
      brief: b(7_000, 8_000, [f(1, 1, 'closed'), f(3, 3, 'none')]),
      site: null,
      kind: 'refuse',
      expect_refusal: true,
    },
    {
      id: 'mf18-refuse-tight-g2',
      description: 'G+2 on 6.5 by 8 m (refused)',
      brief: b(6_500, 8_000, [f(1, 1, 'closed'), f(2, 2, 'none'), f(2, 2, 'none')]),
      site: null,
      kind: 'refuse',
      expect_refusal: true,
    },
    {
      id: 'mf19-l-plot',
      // EC-014 (D-EC-1402): laid out on the largest rectangle inside the L (refused before).
      description: 'G+1 on an L-shaped plot, on the largest rectangle inside its buildable area',
      brief: b(14_000, 20_000, [f(2, 2, 'closed'), f(2, 2, 'none')]),
      site: {
        ...L,
        road_edges: [
          {
            edge_index: 0,
            road_width_mm: { value_mm: 9_000, provenance: provenance('user', 9_000) },
          },
        ],
        entrance_edge: 0,
        rule_set: nationalRuleSet({ front: 2_000, rear: 1_000, side: 1_000 }),
      },
      kind: 'site',
      expect_refusal: false,
    },
    {
      id: 'mf20-worst-g2',
      description:
        'G+2 with the most rooms a floor allows and every extra and priority, 13 by 20 m',
      brief: b(
        13_000,
        20_000,
        [
          f(3, 3, 'closed', ['foyer', 'pooja', 'utility', 'store']),
          f(4, 4, 'none', ['study', 'balcony']),
          f(4, 4, 'none', ['study']),
        ],
        {
          priorities: [
            'elders',
            'children',
            'work_from_home',
            'storage',
            'large_living',
            'large_bedrooms',
          ],
          vastu: true,
          facing: 'north',
        },
      ),
      site: null,
      kind: 'g_plus_2',
      expect_refusal: false,
    },
  ];
}

export interface MultiFloorResult {
  fixture_id: string;
  description: string;
  kind: MultiFloorFixture['kind'];
  floors: number;
  expect_refusal: boolean;
  refused: boolean;
  refusal: string | null;
  refusal_as_expected: boolean;
  variants: number;
  valid: number;
  reachable: number;
  stair_valid: number;
  void_linked: number;
  exterior_stacked: number;
  wet_stacking: (number | null)[];
  /** BF-040: homes with at least one finding of each site rule (warnings only). */
  site_findings: SiteFindingCounts;
  /** BF-040: homes with any of PL-SITE-01 to PL-SITE-04. */
  variants_with_site_limit: number;
  /** BF-040: homes where a site check was skipped because two rules could apply (info). */
  site_ambiguous: number;
  /** BF-040: the plot area and limits used (null with no site), worked out from the site. */
  site_limits: SiteLimitsUsed | null;
  scores: number[];
  /** True when every returned home has its own stair position (null with fewer than two). */
  distinct_cores: boolean | null;
  problems: string[];
  runtime_ms: number | null;
  output_hash: string;
  deterministic: boolean;
}

export interface MultiFloorSummary {
  fixtures: number;
  variants: number;
  validity_share: number | null;
  reachability_share: number | null;
  stair_valid_share: number | null;
  void_linked_share: number | null;
  exterior_stacked_share: number | null;
  wet_stacking_mean: number | null;
  wet_stacking_min: number | null;
  /** BF-040: homes with any site limit finding, and per rule. */
  variants_with_site_limit: number;
  site_findings: SiteFindingCounts;
  site_ambiguous: number;
  refusals_as_expected_share: number | null;
  determinism_share: number | null;
  runtime_median_ms: number | null;
  runtime_p95_ms: number | null;
  runtime_g2_max_ms: number | null;
}

export interface MultiFloorReport {
  fixture_set: string;
  label: string;
  run_date: string;
  runtime_note: string;
  results: MultiFloorResult[];
  summary: MultiFloorSummary;
  targets: { name: string; target: string; value: string; met: boolean; hard: boolean }[];
  /** DS-019's single-floor benchmark rerun against its committed report (set by the script). */
  single_floor: { fixtures: number; unchanged: number } | null;
}

function measure(
  fx: MultiFloorFixture,
  res: GenerateMFResult,
  again: GenerateMFResult | null,
  runtime: number | null,
): MultiFloorResult {
  const json = JSON.stringify(res);
  const out: MultiFloorResult = {
    fixture_id: fx.id,
    description: fx.description,
    kind: fx.kind,
    floors: fx.brief.floors?.length ?? 1,
    expect_refusal: fx.expect_refusal,
    refused: !res.ok,
    refusal: res.ok ? null : `${res.reason} ${res.suggestion}`,
    refusal_as_expected: !res.ok === fx.expect_refusal,
    variants: 0,
    valid: 0,
    reachable: 0,
    stair_valid: 0,
    void_linked: 0,
    exterior_stacked: 0,
    wet_stacking: [],
    ...emptySiteTally(),
    site_limits: fx.site ? siteLimitsUsed(fx.site) : null,
    scores: [],
    distinct_cores: null,
    problems: res.problems,
    runtime_ms: runtime === null ? null : Math.round(runtime * 10) / 10,
    output_hash: hash32(json).toString(16),
    deterministic: again ? JSON.stringify(again) === json : true,
  };
  if (!res.ok) return out;
  out.variants = res.variants.length;
  for (const v of res.variants) {
    const fs = validatePlan(v.scene);
    if (!fs.some((x) => x.severity === 'error')) out.valid++;
    if (!fs.some((x) => x.rule_id === 'PL-GEO-04')) out.reachable++;
    if (!fs.some((x) => x.basis === 'regulation' && /^PL-STAIR-0[1-5]$/.test(x.rule_id)))
      out.stair_valid++;
    if (!fs.some((x) => x.rule_id === 'PL-VOID-01')) out.void_linked++;
    tallySiteFindings(out, fs);
    if (v.metrics.exterior_walls_stacked) out.exterior_stacked++;
    out.wet_stacking.push(v.metrics.wet_stacking_ratio);
    out.scores.push(v.score);
  }
  const cores = res.variants.map((v) => v.core.key);
  out.distinct_cores = cores.length > 1 ? new Set(cores).size === cores.length : null;
  return out;
}

const share = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);
function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return sorted[Math.max(0, i)]!;
}

export function summariseMultiFloor(rows: MultiFloorResult[]): MultiFloorSummary {
  const withV = rows.filter((r) => r.variants > 0);
  const sum = (
    k: 'variants' | 'valid' | 'reachable' | 'stair_valid' | 'void_linked' | 'exterior_stacked',
  ) => withV.reduce((s, r) => s + r[k], 0);
  const variants = sum('variants');
  const wet = withV.flatMap((r) => r.wet_stacking).filter((x): x is number => x !== null);
  const times = rows
    .map((r) => r.runtime_ms)
    .filter((x): x is number => x !== null)
    .sort((a, c) => a - c);
  const g2 = rows.filter((r) => r.floors === 3 && r.runtime_ms !== null).map((r) => r.runtime_ms!);
  return {
    fixtures: rows.length,
    variants,
    validity_share: share(sum('valid'), variants),
    reachability_share: share(sum('reachable'), variants),
    stair_valid_share: share(sum('stair_valid'), variants),
    void_linked_share: share(sum('void_linked'), variants),
    exterior_stacked_share: share(sum('exterior_stacked'), variants),
    wet_stacking_mean: wet.length
      ? Math.round((wet.reduce((a, c) => a + c, 0) / wet.length) * 1000) / 1000
      : null,
    wet_stacking_min: wet.length ? Math.min(...wet) : null,
    ...sumSiteTallies(withV),
    refusals_as_expected_share: share(
      rows.filter((r) => r.refusal_as_expected).length,
      rows.length,
    ),
    determinism_share: share(rows.filter((r) => r.deterministic).length, rows.length),
    runtime_median_ms: quantile(times, 0.5),
    runtime_p95_ms: quantile(times, 0.95),
    runtime_g2_max_ms: g2.length ? Math.max(...g2) : null,
  };
}

export interface MultiFloorBenchmarkOptions {
  now?: () => number;
  runDate?: string;
  only?: readonly string[];
  repeat?: boolean;
}

export function runMultiFloorBenchmark(opts: MultiFloorBenchmarkOptions = {}): MultiFloorReport {
  const fixtures = multiFloorFixtures().filter((x) => !opts.only || opts.only.includes(x.id));
  const repeat = opts.repeat ?? true;
  const results = fixtures.map((fx) => {
    const run = () => generatePlansMultiFloor({ brief: fx.brief, site: fx.site });
    const t0 = opts.now?.() ?? null;
    const res = run();
    const t = t0 === null ? null : opts.now!() - t0;
    return measure(fx, res, repeat ? run() : null, t);
  });
  const s = summariseMultiFloor(results);
  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 1000) / 10} per cent`);
  const hard = (name: string, v: number | null) => ({
    name,
    target: '100 per cent',
    value: pct(v),
    met: v === 1,
    hard: true,
  });
  return {
    fixture_set: MF_FIXTURE_SET,
    label: PLAN_FIXTURE_LABEL,
    run_date: opts.runDate ?? 'not recorded',
    runtime_note:
      'Runtimes are machine-specific: measured in Node on the laptop that ran the script.',
    results,
    summary: s,
    targets: [
      hard('Validity (no errors on any level)', s.validity_share),
      hard('Reachability across levels', s.reachability_share),
      hard('Stair valid (no regulation-basis PL-STAIR warning)', s.stair_valid_share),
      hard('Void linked (PL-VOID-01 absent)', s.void_linked_share),
      hard('Exterior walls stacked', s.exterior_stacked_share),
      hard('Refusals as expected', s.refusals_as_expected_share),
      hard('Determinism', s.determinism_share),
      {
        name: 'Wet stacking (mean; minimum to be set from this run)',
        target: 'reported; see the decision log (D-DS-182)',
        value:
          s.wet_stacking_mean === null
            ? 'n/a'
            : `mean ${s.wet_stacking_mean}, least ${s.wet_stacking_min}`,
        met: true,
        hard: false,
      },
      {
        name: 'Runtime of the slowest G+2 brief (Node, machine-specific)',
        target: 'under the 5,000 ms API limit',
        value: s.runtime_g2_max_ms === null ? 'not timed' : `${s.runtime_g2_max_ms} ms`,
        met: s.runtime_g2_max_ms !== null && s.runtime_g2_max_ms < 5_000,
        hard: false,
      },
    ],
    single_floor: null,
  };
}

export function multiFloorMarkdown(r: MultiFloorReport): string {
  const s = r.summary;
  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 1000) / 10}%`);
  const num = (v: number | null) => (v === null ? 'n/a' : String(v));
  const lines = [
    `# Plan generator benchmark: ${r.fixture_set}`,
    '',
    `Fixtures: ${r.results.length} ${r.label}. Run date: ${r.run_date}. ${r.runtime_note}`,
    '',
    'Homes on two or three floors from generator v2 (DS-021). Each returned home is checked on every level with the plan checks.',
    '',
    '| Metric | Value |',
    '|---|---|',
    `| Fixtures | ${s.fixtures} |`,
    `| Homes returned | ${s.variants} |`,
    `| Validity | ${pct(s.validity_share)} |`,
    `| Reachability across levels | ${pct(s.reachability_share)} |`,
    `| Stair valid | ${pct(s.stair_valid_share)} |`,
    `| Void linked | ${pct(s.void_linked_share)} |`,
    `| Exterior walls stacked | ${pct(s.exterior_stacked_share)} |`,
    `| Wet stacking ratio, mean | ${num(s.wet_stacking_mean)} |`,
    `| Wet stacking ratio, least | ${num(s.wet_stacking_min)} |`,
    `| Refusals as expected | ${pct(s.refusals_as_expected_share)} |`,
    `| Determinism | ${pct(s.determinism_share)} |`,
    `| Runtime median per brief (ms) | ${num(s.runtime_median_ms)} |`,
    `| Runtime p95 per brief (ms) | ${num(s.runtime_p95_ms)} |`,
    `| Slowest G+2 brief (ms) | ${num(s.runtime_g2_max_ms)} |`,
    ...(r.single_floor
      ? [
          `| Single-floor briefs with byte-identical v2 output (DS-019 benchmark) | ${r.single_floor.unchanged} of ${r.single_floor.fixtures} |`,
        ]
      : []),
    '',
    '## Targets (DS-021 sub-task 16, D-DS-182)',
    '',
    '| Target | Bar | Measured | Met | Kind |',
    '|---|---|---|---|---|',
    ...r.targets.map(
      (t) =>
        `| ${t.name} | ${t.target} | ${t.value} | ${t.met ? 'yes' : 'no'} | ${t.hard ? 'hard (test asserts it)' : 'reported'} |`,
    ),
    '',
    '## What each metric means',
    '',
    '- **Validity:** no error from the plan checks on any level (rooms closed, walls not on top of each other, openings fit, the stair foot and head in closed rooms, the stair opening present).',
    '- **Reachability across levels:** every room on every floor can be reached from a main door through doors and the stair.',
    '- **Stair valid:** no riser, going, width or flight-length warning from a regulation-basis check (Model Building Bye-Laws 2016 values, DS-015).',
    '- **Void linked:** the stair has its opening in the floor above, covering its footprint (PL-VOID-01 absent).',
    "- **Exterior walls stacked:** every upper floor's outer walls lie exactly over the ground floor's.",
    '- **Wet stacking ratio:** the share of upper-floor wet-room floor (bathrooms, kitchen, utility) over wet-room floor on the floor below; 1 means every upper wet room sits over one. Null when the upper floors have no wet room.',
    '- **Refusals as expected:** the engine refused exactly the briefs the fixture says it should.',
    '- **Determinism:** two runs gave byte-identical output.',
    '- **Runtime:** time for one brief (all homes) in Node. Machine-specific.',
    '',
    ...mfSiteSection(r),
    '## Per fixture',
    '',
    '| Fixture | Floors | Homes | Valid | Stair valid | Void linked | Walls stacked | Wet stacking | Scores | ms |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...r.results.map((x) => {
      const homes = x.refused ? 'refused' : String(x.variants);
      const frac = (a: number) => (x.variants ? `${a}/${x.variants}` : '-');
      const wet = x.wet_stacking.length
        ? x.wet_stacking.map((w) => (w === null ? '-' : w.toFixed(2))).join(', ')
        : '-';
      return `| ${x.fixture_id} | ${x.floors} | ${homes} | ${frac(x.valid)} | ${frac(x.stair_valid)} | ${frac(x.void_linked)} | ${frac(x.exterior_stacked)} | ${wet} | ${x.scores.join(', ') || '-'} | ${x.runtime_ms ?? '-'} |`;
    }),
    '',
    '## Refusals and missing layouts',
    '',
    ...r.results
      .filter((x) => x.refused || x.problems.length)
      .map((x) => `- **${x.fixture_id}:** ${x.refusal ?? x.problems.join(' ')}`),
    '',
  ];
  return lines.join('\n');
}

/** BF-040: the "Plot limits (site findings)" section of the multi-floor report. */
function mfSiteSection(r: MultiFloorReport): string[] {
  const s = r.summary;
  const onSite = r.results.filter((x) => x.site_limits);
  const n = (x: MultiFloorResult, v: number) => (x.refused ? '-' : String(v));
  return [
    '## Plot limits (site findings)',
    '',
    `Counted by BF-040 for every returned home on the ${onSite.length} fixtures with a plot, on every level, from the same plan checks as the validity row.`,
    '',
    ...SITE_RULE_WORDS,
    '',
    `Homes with a plot limit finding: ${s.variants_with_site_limit} of ${s.variants} (PL-SITE-01 ${s.site_findings.site01}, PL-SITE-02 ${s.site_findings.site02}, PL-SITE-03 ${s.site_findings.site03}, PL-SITE-04 ${s.site_findings.site04}; checks skipped ${s.site_ambiguous}).`,
    '',
    '| Fixture | Floors | Plot area (m²) | Coverage limit used | FAR limit used | Homes | PL-SITE-01 | PL-SITE-02 | PL-SITE-03 | PL-SITE-04 | With a limit | Checks skipped |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...onSite.map((x) => {
      const l = x.site_limits!;
      const f = x.site_findings;
      return `| ${x.fixture_id} | ${x.floors} | ${l.plot_area_m2} | ${limitCell(l.coverage_pct, '%')} | ${limitCell(l.far)} | ${x.refused ? 'refused' : x.variants} | ${n(x, f.site01)} | ${n(x, f.site02)} | ${n(x, f.site03)} | ${n(x, f.site04)} | ${n(x, x.variants_with_site_limit)} | ${n(x, x.site_ambiguous)} |`;
    }),
    '',
  ];
}

export const multiFloorHash = (r: MultiFloorReport) =>
  hash32(canonicalJson(r.results.map((x) => x.output_hash))).toString(16);
