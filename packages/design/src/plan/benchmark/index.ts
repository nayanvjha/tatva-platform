import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { generateHome } from '../generate-home';
import {
  buildAdjacency,
  buildProgramme,
  canonicalJson,
  generatePlansV2,
  hash32,
  scoreLayout,
  statsFromPlan,
  touchingPairs,
  variantDistance,
} from '../generate-v2';
import { validatePlan } from '../validate';
import { PLAN_FIXTURE_LABEL, PLAN_FIXTURE_SET, type PlanFixture, planFixtures } from './fixtures';
import { runVastuGroup, type VastuGroupReport, vastuGroupMarkdown } from './vastu-group';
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

export * from './fixtures';
export * from './multifloor';
export * from './site-baseline';
export * from './site-limits';
export * from './regression';
export * from './regression-expect';
export * from './vastu-group';

/**
 * The plan generator benchmark (DS-019 sub-task 15): runs v1 (where it can run: no site, or a
 * rectangular buildable area) and v2 (always) on every fixture and measures validity,
 * reachability, area error, adjacency, room minimum warnings, distinctness, refusals, runtime and
 * determinism. Both engines are measured with the same v2 scorer, so adjacency and area error mean
 * the same thing for both. Fixtures are synthetic; the results are a regression measure only.
 */

export type PlanEngine = 'v1' | 'v2';

export interface EngineFixtureResult {
  ran: boolean;
  refused: boolean;
  refusal: string | null;
  refusal_as_expected: boolean;
  variants: number;
  valid: number;
  reachable: number;
  must_met: number;
  must_of: number;
  should_met: number;
  should_of: number;
  area_error_mean_pct: number | null;
  area_error_max_pct: number | null;
  room_minimum_warnings: number;
  /** BF-040: returned variants with at least one finding of each site rule (warnings only). */
  site_findings: SiteFindingCounts;
  /** BF-040: returned variants with any of PL-SITE-01 to PL-SITE-04. */
  variants_with_site_limit: number;
  /** BF-040: variants where a site check was skipped because two rules could apply (info). */
  site_ambiguous: number;
  /** Least pairwise distance between the returned variants (null with fewer than two). */
  min_distance: number | null;
  scores: number[];
  runtime_ms: number | null;
  output_hash: string;
  deterministic: boolean;
}

export interface PlanFixtureResult {
  fixture_id: string;
  description: string;
  shape: PlanFixture['shape'];
  expect_refusal: boolean;
  /** BF-040: the plot area and limits used (null with no site), worked out from the site. */
  site_limits: SiteLimitsUsed | null;
  v1: EngineFixtureResult;
  v2: EngineFixtureResult;
}

export interface EngineSummary {
  fixtures_run: number;
  variants: number;
  validity_share: number | null;
  reachability_share: number | null;
  must_share: number | null;
  should_share: number | null;
  area_error_mean_pct: number | null;
  area_error_max_pct: number | null;
  room_minimum_warnings_per_variant: number | null;
  /** BF-040: variants with any site limit finding, and per rule. */
  variants_with_site_limit: number;
  site_findings: SiteFindingCounts;
  site_ambiguous: number;
  min_distance: number | null;
  refusals_as_expected_share: number | null;
  runtime_median_ms: number | null;
  runtime_p95_ms: number | null;
  determinism_share: number | null;
}

export interface PlanBenchmarkReport {
  fixture_set: string;
  label: string;
  run_date: string;
  runtime_note: string;
  results: PlanFixtureResult[];
  summary: {
    v1: EngineSummary;
    v2: EngineSummary;
    v1_comparable: EngineSummary;
    v2_comparable: EngineSummary;
  };
  targets: { name: string; target: string; value: string; met: boolean; hard: boolean }[];
  /** BF-192: the Vastu group (every orientation with follow, practical and off); absent when the
   * run is limited to some fixtures. */
  vastu?: VastuGroupReport;
}

const RM = new Set(['RM-01', 'RM-02', 'RM-04']);

interface EngineRun {
  refused: boolean;
  refusal: string | null;
  scenes: PlanScene[];
  entrance: { x: number; y: number };
  json: string;
}

/** BF-043: v1 runs through `generateHome` (engine `v1`, Advanced only), so its options pass the
 * same hard check filter as v2's; v2 below stays the engine called directly, so its output hashes
 * keep the no-site identity. */
function runV1(f: PlanFixture): EngineRun | null {
  const home = generateHome(f.brief, f.site, { engine: 'v1', strict: true });
  const res = home.ok
    ? { ok: true as const, variants: home.options.map((o) => o.variant) }
    : {
        ok: false as const,
        reason: 'cannot_fit' in home ? home.reason : (home.reason ?? ''),
        suggestion: 'cannot_fit' in home ? home.suggestion : (home.suggestion ?? ''),
      };
  if (!res.ok) {
    // v1 cannot run inside a plot shape that is not a rectangle: not a refusal of the brief.
    if (f.site && res.reason.startsWith('This plot shape needs the next layout engine'))
      return null;
    return {
      refused: true,
      refusal: res.reason,
      scenes: [],
      entrance: { x: 0, y: -1 },
      json: JSON.stringify(res),
    };
  }
  return {
    refused: false,
    refusal: null,
    scenes: res.variants.map((v) => v.scene),
    entrance: { x: 0, y: -1 },
    json: JSON.stringify(res),
  };
}

function runV2(f: PlanFixture): EngineRun {
  const res = generatePlansV2({ brief: f.brief, site: f.site });
  if (!res.ok)
    return {
      refused: true,
      refusal: res.reason,
      scenes: [],
      entrance: { x: 0, y: -1 },
      json: JSON.stringify(res),
    };
  return {
    refused: false,
    refusal: null,
    scenes: res.variants.map((v) => v.scene),
    entrance: entranceOf(f),
    json: JSON.stringify(res),
  };
}

/** The entrance side v2 uses for a fixture, as a sheet direction. */
function entranceOf(f: PlanFixture): { x: number; y: number } {
  if (!f.site) return { x: 0, y: -1 };
  const idx = f.site.entrance_edge ?? (f.site.road_edges.length ? mainRoad(f) : null);
  if (idx === null) return { x: 0, y: -1 };
  const a = f.site.plot[idx]!;
  const b = f.site.plot[(idx + 1) % f.site.plot.length]!;
  const l = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) || 1;
  const out = { x: (b.y_mm - a.y_mm) / l, y: -(b.x_mm - a.x_mm) / l };
  const q = [
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
  ];
  return q.reduce((best, v) =>
    v.x * out.x + v.y * out.y > best.x * out.x + best.y * out.y + 1e-9 ? v : best,
  );
}

function mainRoad(f: PlanFixture): number {
  let main = f.site!.road_edges[0]!;
  for (const r of [...f.site!.road_edges].sort((a, b) => a.edge_index - b.edge_index))
    if (r.road_width_mm.value_mm > main.road_width_mm.value_mm) main = r;
  return main.edge_index;
}

function measure(
  f: PlanFixture,
  run: EngineRun | null,
  again: EngineRun | null,
  runtime: number | null,
): EngineFixtureResult {
  if (!run)
    return {
      ran: false,
      refused: false,
      refusal: null,
      refusal_as_expected: false,
      variants: 0,
      valid: 0,
      reachable: 0,
      must_met: 0,
      must_of: 0,
      should_met: 0,
      should_of: 0,
      area_error_mean_pct: null,
      area_error_max_pct: null,
      room_minimum_warnings: 0,
      ...emptySiteTally(),
      min_distance: null,
      scores: [],
      runtime_ms: null,
      output_hash: '',
      deterministic: false,
    };
  const p = buildProgramme(f.brief);
  const adj = buildAdjacency(p);
  let valid = 0;
  let reachable = 0;
  let mustMet = 0;
  let mustOf = 0;
  let shouldMet = 0;
  let shouldOf = 0;
  let rm = 0;
  const site = emptySiteTally();
  const errs: number[] = [];
  const maxes: number[] = [];
  const scores: number[] = [];
  const pairs: Set<string>[] = [];
  for (const scene of run.scenes) {
    const findings: PlanFinding[] = validatePlan(scene);
    if (!findings.some((x) => x.severity === 'error')) valid++;
    if (!findings.some((x) => x.rule_id === 'PL-GEO-04')) reachable++;
    rm += findings.filter((x) => RM.has(x.rule_id)).length;
    tallySiteFindings(site, findings);
    const stats = statsFromPlan(scene, run.entrance);
    const s = scoreLayout(p, adj, stats);
    mustMet += s.metrics.must_met;
    mustOf += s.metrics.must_of;
    shouldMet += s.metrics.should_met;
    shouldOf += s.metrics.should_of;
    errs.push(s.metrics.area_error_mean_pct);
    maxes.push(s.metrics.area_error_max_pct);
    scores.push(s.score);
    pairs.push(touchingPairs(stats.shared));
  }
  let minD: number | null = null;
  for (let i = 0; i < pairs.length; i++)
    for (let j = i + 1; j < pairs.length; j++) {
      const d = variantDistance(pairs[i]!, pairs[j]!);
      minD = minD === null ? d : Math.min(minD, d);
    }
  const hash = hash32(run.json).toString(16);
  return {
    ran: true,
    refused: run.refused,
    refusal: run.refusal,
    refusal_as_expected: run.refused === f.expect_refusal,
    variants: run.scenes.length,
    valid,
    reachable,
    must_met: mustMet,
    must_of: mustOf,
    should_met: shouldMet,
    should_of: shouldOf,
    area_error_mean_pct: errs.length ? round1(errs.reduce((a, b) => a + b, 0) / errs.length) : null,
    area_error_max_pct: maxes.length ? round1(Math.max(...maxes)) : null,
    room_minimum_warnings: rm,
    ...site,
    min_distance: minD === null ? null : Math.round(minD * 1000) / 1000,
    scores,
    runtime_ms: runtime === null ? null : Math.round(runtime * 10) / 10,
    output_hash: hash,
    deterministic: again ? again.json === run.json : true,
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return sorted[Math.max(0, i)]!;
}

export function summarisePlanEngine(rows: EngineFixtureResult[]): EngineSummary {
  const ran = rows.filter((r) => r.ran);
  const withV = ran.filter((r) => r.variants > 0);
  const sum = (k: keyof EngineFixtureResult) => withV.reduce((s, r) => s + (r[k] as number), 0);
  const variants = sum('variants');
  const share = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);
  const errs = withV.map((r) => r.area_error_mean_pct!).filter((x) => x !== null);
  const maxes = withV.map((r) => r.area_error_max_pct!).filter((x) => x !== null);
  const times = ran
    .map((r) => r.runtime_ms)
    .filter((x): x is number => x !== null)
    .sort((a, b) => a - b);
  const dists = withV.map((r) => r.min_distance).filter((x): x is number => x !== null);
  return {
    fixtures_run: ran.length,
    variants,
    validity_share: share(sum('valid'), variants),
    reachability_share: share(sum('reachable'), variants),
    must_share: share(sum('must_met'), sum('must_of')),
    should_share: share(sum('should_met'), sum('should_of')),
    area_error_mean_pct: errs.length ? round1(errs.reduce((a, b) => a + b, 0) / errs.length) : null,
    area_error_max_pct: maxes.length ? round1(Math.max(...maxes)) : null,
    room_minimum_warnings_per_variant: variants
      ? round1(sum('room_minimum_warnings') / variants)
      : null,
    ...sumSiteTallies(withV),
    min_distance: dists.length ? Math.min(...dists) : null,
    refusals_as_expected_share: share(ran.filter((r) => r.refusal_as_expected).length, ran.length),
    runtime_median_ms: quantile(times, 0.5),
    runtime_p95_ms: quantile(times, 0.95),
    determinism_share: share(ran.filter((r) => r.deterministic).length, ran.length),
  };
}

export interface PlanBenchmarkOptions {
  /** A clock for runtimes (the script passes `performance.now`); none: runtimes are not taken. */
  now?: () => number;
  runDate?: string;
  /** Only these fixture ids (tests). */
  only?: readonly string[];
  /** Run each engine twice to check determinism (default true). */
  repeat?: boolean;
  /** BF-192: run the Vastu group (default: only when `only` is not given). */
  vastu?: boolean;
}

export function runPlanBenchmark(opts: PlanBenchmarkOptions = {}): PlanBenchmarkReport {
  const fixtures = planFixtures().filter((f) => !opts.only || opts.only.includes(f.id));
  const repeat = opts.repeat ?? true;
  const timed = <T>(fn: () => T): [T, number | null] => {
    if (!opts.now) return [fn(), null];
    const t0 = opts.now();
    const v = fn();
    return [v, opts.now() - t0];
  };
  const results: PlanFixtureResult[] = fixtures.map((f) => {
    const [r1, t1] = timed(() => runV1(f));
    const r1b = repeat ? runV1(f) : null;
    const [r2, t2] = timed(() => runV2(f));
    const r2b = repeat ? runV2(f) : null;
    return {
      fixture_id: f.id,
      description: f.description,
      shape: f.shape,
      expect_refusal: f.expect_refusal,
      site_limits: f.site ? siteLimitsUsed(f.site) : null,
      v1: measure(f, r1, r1b, r1 ? t1 : null),
      v2: measure(f, r2, r2b, t2),
    };
  });
  const v1 = summarisePlanEngine(results.map((r) => r.v1));
  const v2 = summarisePlanEngine(results.map((r) => r.v2));
  // The comparison: only fixtures where v1 ran and returned layouts.
  const both = results.filter((r) => r.v1.ran && r.v1.variants > 0 && r.v2.variants > 0);
  const v1c = summarisePlanEngine(both.map((r) => r.v1));
  const v2c = summarisePlanEngine(both.map((r) => r.v2));
  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 1000) / 10} per cent`);
  const vastu = (opts.vastu ?? !opts.only) ? runVastuGroup() : null;
  const targets = [
    {
      name: 'Validity (no errors)',
      target: '100 per cent of returned variants',
      value: pct(v2.validity_share),
      met: v2.validity_share === 1,
      hard: true,
    },
    {
      name: 'Reachability',
      target: '100 per cent',
      value: pct(v2.reachability_share),
      met: v2.reachability_share === 1,
      hard: true,
    },
    {
      name: '`must` adjacency',
      target: '100 per cent',
      value: pct(v2.must_share),
      met: v2.must_share === 1,
      hard: true,
    },
    {
      name: 'Refusals as expected',
      target: '100 per cent',
      value: pct(v2.refusals_as_expected_share),
      met: v2.refusals_as_expected_share === 1,
      hard: true,
    },
    {
      name: 'Determinism',
      target: '100 per cent',
      value: pct(v2.determinism_share),
      met: v2.determinism_share === 1,
      hard: true,
    },
    {
      name: '`should` adjacency against v1',
      target: `at least v1's ${pct(v1c.should_share)} on the briefs v1 can run`,
      value: pct(v2c.should_share),
      met: (v2c.should_share ?? 0) >= (v1c.should_share ?? 0),
      hard: false,
    },
    {
      name: 'Mean area error against v1',
      target: `at most v1's ${v1c.area_error_mean_pct ?? 'n/a'} per cent on the briefs v1 can run`,
      value: `${v2c.area_error_mean_pct ?? 'n/a'} per cent`,
      met: (v2c.area_error_mean_pct ?? Infinity) <= (v1c.area_error_mean_pct ?? -Infinity),
      hard: false,
    },
    ...(vastu
      ? [
          {
            name: 'Vastu group: hard findings (BF-192)',
            target: 'zero on every option',
            value: String(vastu.rows.reduce((s, x) => s + x.hard_findings, 0)),
            met: vastu.pass,
            hard: true,
          },
        ]
      : []),
    {
      name: 'Runtime p95 per brief (Node, machine-specific)',
      target: 'under 2,000 ms',
      value: v2.runtime_p95_ms === null ? 'not timed' : `${v2.runtime_p95_ms} ms`,
      met: v2.runtime_p95_ms !== null && v2.runtime_p95_ms < 2_000,
      hard: false,
    },
  ];
  return {
    fixture_set: PLAN_FIXTURE_SET,
    label: PLAN_FIXTURE_LABEL,
    run_date: opts.runDate ?? 'not recorded',
    runtime_note:
      'Runtimes are machine-specific: measured in Node on the laptop that ran the script.',
    results,
    summary: { v1, v2, v1_comparable: v1c, v2_comparable: v2c },
    targets,
    ...(vastu ? { vastu } : {}),
  };
}

/** The report in plain words (every metric explained). */
export function planBenchmarkMarkdown(r: PlanBenchmarkReport): string {
  const s = r.summary;
  const pct = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 1000) / 10}%`);
  const num = (v: number | null) => (v === null ? 'n/a' : String(v));
  const row = (name: string, f: (e: EngineSummary) => string) =>
    `| ${name} | ${f(s.v1)} | ${f(s.v2)} | ${f(s.v1_comparable)} | ${f(s.v2_comparable)} |`;
  const lines = [
    `# Plan generator benchmark: ${r.fixture_set}`,
    '',
    `Fixtures: ${r.results.length} ${r.label}. Run date: ${r.run_date}. ${r.runtime_note}`,
    '',
    'Generator v1 runs only with no plot or a rectangular buildable area; on L-shaped and splayed plots it cannot run, so the "comparable" columns use only the briefs both engines laid out. Both engines are measured with the same v2 scorer.',
    '',
    '| Metric | v1 (all it ran) | v2 (all) | v1 (comparable) | v2 (comparable) |',
    '|---|---|---|---|---|',
    row('Fixtures run', (e) => String(e.fixtures_run)),
    row('Variants returned', (e) => String(e.variants)),
    row('Validity', (e) => pct(e.validity_share)),
    row('Reachability', (e) => pct(e.reachability_share)),
    row('`must` adjacency met', (e) => pct(e.must_share)),
    row('`should` adjacency met', (e) => pct(e.should_share)),
    row('Mean area error', (e) => `${num(e.area_error_mean_pct)}%`),
    row('Largest area error', (e) => `${num(e.area_error_max_pct)}%`),
    row('Room minimum warnings per variant', (e) => num(e.room_minimum_warnings_per_variant)),
    row('Least variant distance', (e) => num(e.min_distance)),
    row('Refusals as expected', (e) => pct(e.refusals_as_expected_share)),
    row('Runtime median per brief (ms)', (e) => num(e.runtime_median_ms)),
    row('Runtime p95 per brief (ms)', (e) => num(e.runtime_p95_ms)),
    row('Determinism', (e) => pct(e.determinism_share)),
    '',
    '## Targets (DS-019 sub-task 16, D-DS-159)',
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
    '- **Validity:** the share of returned layouts with no error from the plan checks (rooms closed by walls, no walls on top of each other, every door and window fits its wall).',
    '- **Reachability:** the share of returned layouts where every room can be reached through doors from the main door.',
    '- **`must` adjacency:** rules a layout must meet (an attached bathroom opens from its own bedroom; the main door opens into the foyer or living room), as a share of all such rules over all layouts.',
    '- **`should` adjacency:** rules a good layout meets (kitchen beside dining, utility beside kitchen, bedrooms on an outside wall, wet rooms together, and so on), as a share.',
    "- **Area error:** how far each room's floor area (inside the walls) is from its share of the brief's target areas, as a percentage of that share; the mean over rooms, then over layouts, and the largest single room.",
    '- **Room minimum warnings:** how many rooms are under the Haryana Building Code 2017 minimum area or width, per layout (warnings to review, not errors).',
    '- **Least variant distance:** for each brief, the smallest share of room pairs that touch in one layout and not in another; the lowest over all briefs. 0 means two layouts have the same room neighbours.',
    '- **Refusals as expected:** the share of briefs where the engine refused exactly when the fixture says it should (too small, too many rooms, setbacks leaving nothing).',
    '- **Runtime:** time for one brief (all variants) in Node, median and 95th percentile over the briefs. Machine-specific; a busy laptop is slower.',
    '- **Determinism:** the share of briefs where two runs gave byte-identical output.',
    '',
    ...planSiteSection(r),
    '## Per fixture',
    '',
    '| Fixture | Shape | v1 variants | v1 should | v1 area error | v2 variants | v2 should | v2 area error | v2 scores | v2 ms |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...r.results.map((x) => {
      const sh = (e: EngineFixtureResult) => (e.should_of ? `${e.should_met}/${e.should_of}` : '-');
      const v1 = x.v1.ran ? (x.v1.refused ? 'refused' : String(x.v1.variants)) : 'cannot run';
      const v2 = x.v2.refused ? 'refused' : String(x.v2.variants);
      return `| ${x.fixture_id} | ${x.shape} | ${v1} | ${sh(x.v1)} | ${x.v1.area_error_mean_pct ?? '-'} | ${v2} | ${sh(x.v2)} | ${x.v2.area_error_mean_pct ?? '-'} | ${x.v2.scores.join(', ') || '-'} | ${x.v2.runtime_ms ?? '-'} |`;
    }),
    '',
    ...(r.vastu ? [vastuGroupMarkdown(r.vastu)] : []),
  ];
  return lines.join('\n');
}

/** BF-040: the "Plot limits (site findings)" section of the report. */
function planSiteSection(r: PlanBenchmarkReport): string[] {
  const s = r.summary;
  const onSite = r.results.filter((x) => x.site_limits);
  const tot = (e: EngineSummary) =>
    `${e.variants_with_site_limit} of ${e.variants} (PL-SITE-01 ${e.site_findings.site01}, PL-SITE-02 ${e.site_findings.site02}, PL-SITE-03 ${e.site_findings.site03}, PL-SITE-04 ${e.site_findings.site04}; checks skipped ${e.site_ambiguous})`;
  const vcell = (e: EngineFixtureResult) =>
    e.ran ? (e.refused ? 'refused' : String(e.variants)) : 'cannot run';
  const n = (e: EngineFixtureResult, k: keyof SiteFindingCounts) =>
    e.ran && !e.refused ? String(e.site_findings[k]) : '-';
  const m = (e: EngineFixtureResult, v: number) => (e.ran && !e.refused ? String(v) : '-');
  return [
    '## Plot limits (site findings)',
    '',
    `Counted by BF-040 for every returned layout on the ${onSite.length} fixtures with a plot, from the same plan checks as the validity column.`,
    '',
    ...SITE_RULE_WORDS,
    '',
    '| Engine | Layouts with a plot limit finding |',
    '|---|---|',
    `| v1 (all it ran) | ${tot(s.v1)} |`,
    `| v2 (all) | ${tot(s.v2)} |`,
    `| v1 (comparable) | ${tot(s.v1_comparable)} |`,
    `| v2 (comparable) | ${tot(s.v2_comparable)} |`,
    '',
    '| Fixture | Shape | Plot area (m²) | Coverage limit used | FAR limit used | v1 variants | v1 with a limit | v2 variants | v2 PL-SITE-01 | v2 PL-SITE-02 | v2 PL-SITE-03 | v2 PL-SITE-04 | v2 with a limit | v2 checks skipped |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...onSite.map((x) => {
      const l = x.site_limits!;
      return `| ${x.fixture_id} | ${x.shape} | ${l.plot_area_m2} | ${limitCell(l.coverage_pct, '%')} | ${limitCell(l.far)} | ${vcell(x.v1)} | ${m(x.v1, x.v1.variants_with_site_limit)} | ${vcell(x.v2)} | ${n(x.v2, 'site01')} | ${n(x.v2, 'site02')} | ${n(x.v2, 'site03')} | ${n(x.v2, 'site04')} | ${m(x.v2, x.v2.variants_with_site_limit)} | ${m(x.v2, x.v2.site_ambiguous)} |`;
    }),
    '',
  ];
}

export const planBenchmarkHash = (r: PlanBenchmarkReport) =>
  hash32(canonicalJson(r.results.map((x) => [x.v1.output_hash, x.v2.output_hash]))).toString(16);
