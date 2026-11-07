import { ADAPT_METHOD, adaptRoom } from '../adapt';
import { sceneToDxf } from '../export-dxf';
import { sceneToGlb } from '../export-gltf';
import { RULES_VERSION } from '../rules';
import { ENGINE } from '../validate';
import {
  type BenchmarkFixture,
  type BenchmarkTask,
  FIXTURE_LABEL,
  FIXTURE_SET,
  fixturesV0,
} from './fixtures-v0';
import {
  type BasisCounts,
  type CandidateScores,
  SEVERITY_TABLE,
  SEVERITY_WEIGHTS,
  type SeverityClass,
  type Spread,
  scoreCandidate,
  spread,
} from './metrics';

export * from './fixtures-v0';
export * from './metrics';

/**
 * The benchmark harness (TB-10, D-TB-84 to D-TB-89): runs the layout engine on every fixture,
 * scores the top candidate with the automatic measures only, and records what was run (fixture
 * set, engine, rules version, method, date) as 24/06 §6 asks. Fixture results prove the harness;
 * they are never a baseline and never set a target (24/06 §7).
 */

/** Editability levels of the exports (24/06 §4, D-TB-95): DXF is 2D vector with layers, glTF is
 * 3D with named objects. */
export const EXPORT_EDITABILITY = {
  dxf: 1,
  glb: 2,
  note: '24/06 §4 levels: 0 image only, 1 2D vector without semantics, 2 2D or 3D with object semantics, 3 BIM entities (D-TB-95)',
} as const;

/** 24/06 §4 measures this harness does not score, because they need a person. */
export const REVIEWER_MEASURES = [
  'Requirement satisfaction',
  'Conflict detection',
  'Code-check precision',
  'Code-check recall',
  'Quantity accuracy',
  'Budget deviation',
  'Visual quality',
  'Multi-view consistency',
].map((measure) => ({ measure, not_scored: 'needs reviewer' as const }));

export interface BenchmarkFixtureResult {
  fixture_id: string;
  task: BenchmarkTask;
  title: string;
  label: typeof FIXTURE_LABEL;
  candidates: number;
  /** The top candidate scored, or null when the engine gave none. */
  candidate: { strategy: string; title: string; objects: number; unplaced: string[] } | null;
  /** Brief items not in the top candidate (for the reviewer; not a score). */
  missing_brief_items: string[];
  scores: CandidateScores | null;
  /** The exports of the top candidate both wrote (bytes), as a check that they run. */
  exports: { dxf_bytes: number; glb_bytes: number } | null;
  /** Measured, never pinned (24/06 §4 "time to first valid design"); null when no candidate has
   * zero errors. */
  time_to_first_valid_ms: number | null;
}

export interface BenchmarkSummary {
  fixtures: number;
  with_candidate: number;
  dimensional_error: Spread;
  dimensional_error_room_and_openings: Spread;
  placement_distance_from_reference: Spread;
  geometry_validity_share: number | null;
  collisions_per_output: number | null;
  clearance_violations_per_output: Record<keyof BasisCounts, number> | null;
  circulation_failures_per_output: number | null;
  provenance_coverage: number | null;
  /** Mean and total: beside the dimensional error, never added to it (24/06 §5). */
  defect_score_mean: number | null;
  defect_score_total: number;
  defects_by_class: Record<SeverityClass, number>;
  time_to_first_valid_ms: { median: number | null; max: number | null };
}

export interface BenchmarkReport {
  fixture_set: typeof FIXTURE_SET;
  label: typeof FIXTURE_LABEL;
  engine: string;
  rules_version: string;
  adapt_method: string;
  run_date: string;
  editability: typeof EXPORT_EDITABILITY;
  severity: {
    status: 'PROPOSED';
    weights: Record<SeverityClass, number>;
    source: string;
    rows: typeof SEVERITY_TABLE.rows;
  };
  not_scored: typeof REVIEWER_MEASURES;
  summary: BenchmarkSummary;
  results: BenchmarkFixtureResult[];
}

export interface BenchmarkOptions {
  /** The run date to record (ISO 8601); default now. */
  runDate?: string;
  /** Default fixture-v0. */
  fixtures?: BenchmarkFixture[];
  /** Clock in milliseconds for the timing measure; default Date.now. */
  clock?: () => number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const mean = (xs: number[]) =>
  xs.length ? round3(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

function runFixture(fixture: BenchmarkFixture, clock: () => number): BenchmarkFixtureResult {
  const started = clock();
  const candidates = adaptRoom(fixture.scene);
  const elapsed = clock() - started;
  const top = candidates[0] ?? null;
  const base = {
    fixture_id: fixture.id,
    task: fixture.task,
    title: fixture.title,
    label: fixture.label,
    candidates: candidates.length,
    time_to_first_valid_ms: candidates.some((c) => c.validation.errors === 0)
      ? Math.round(elapsed)
      : null,
  };
  if (!top) {
    return {
      ...base,
      candidate: null,
      missing_brief_items: [...fixture.brief.items],
      scores: null,
      exports: null,
    };
  }
  const present = new Set(top.scene.objects.map((o) => o.category));
  return {
    ...base,
    candidate: {
      strategy: top.strategy,
      title: top.title,
      objects: top.scene.objects.length,
      unplaced: top.unplaced,
    },
    missing_brief_items: fixture.brief.items.filter((i) => !present.has(i)),
    scores: scoreCandidate(fixture, top.scene, top.validation),
    exports: {
      dxf_bytes: sceneToDxf(top.scene).length,
      glb_bytes: sceneToGlb(top.scene).length,
    },
  };
}

function summarise(results: BenchmarkFixtureResult[]): BenchmarkSummary {
  const scored = results.flatMap((r) => (r.scores ? [r.scores] : []));
  const items = scored.flatMap((s) => s.dimensional_error.items);
  const findings = scored.reduce((a, s) => a + s.findings, 0);
  const withSource = scored.reduce(
    (a, s) => a + (s.provenance_coverage === null ? 0 : s.provenance_coverage * s.findings),
    0,
  );
  const byClass: Record<SeverityClass, number> = { S1: 0, S2: 0, S3: 0, S4: 0 };
  for (const s of scored) {
    for (const c of Object.keys(byClass) as SeverityClass[]) byClass[c] += s.defect.by_class[c];
  }
  const basisKeys: (keyof BasisCounts)[] = [
    'regulation',
    'guideline',
    'assumption',
    'geometric',
    'total',
  ];
  const times = results.flatMap((r) =>
    r.time_to_first_valid_ms === null ? [] : [r.time_to_first_valid_ms],
  );
  const timeSpread = spread(times);
  return {
    fixtures: results.length,
    with_candidate: scored.length,
    dimensional_error: spread(items.map((i) => i.error_mm)),
    dimensional_error_room_and_openings: spread(
      items.filter((i) => i.kind !== 'placement').map((i) => i.error_mm),
    ),
    placement_distance_from_reference: spread(
      items.filter((i) => i.kind === 'placement').map((i) => i.error_mm),
    ),
    geometry_validity_share: scored.length
      ? round3(scored.filter((s) => s.geometry_valid).length / scored.length)
      : null,
    collisions_per_output: mean(scored.map((s) => s.collisions)),
    clearance_violations_per_output: scored.length
      ? (Object.fromEntries(
          basisKeys.map((k) => [k, mean(scored.map((s) => s.clearance_violations[k]))]),
        ) as Record<keyof BasisCounts, number>)
      : null,
    circulation_failures_per_output: mean(scored.map((s) => s.circulation_failures)),
    provenance_coverage: findings ? round3(withSource / findings) : null,
    defect_score_mean: mean(scored.map((s) => s.defect.score)),
    defect_score_total: scored.reduce((a, s) => a + s.defect.score, 0),
    defects_by_class: byClass,
    time_to_first_valid_ms: {
      median: timeSpread.median_mm,
      max: times.length ? Math.max(...times) : null,
    },
  };
}

/** Run the layout engine on every fixture and score the top candidate (D-TB-87 to D-TB-89).
 * Deterministic apart from the timing measure and the run date. */
export function runBenchmark(options: BenchmarkOptions = {}): BenchmarkReport {
  const clock = options.clock ?? Date.now;
  const fixtures = options.fixtures ?? fixturesV0();
  const results = fixtures.map((f) => runFixture(f, clock));
  return {
    fixture_set: FIXTURE_SET,
    label: FIXTURE_LABEL,
    engine: ENGINE,
    rules_version: RULES_VERSION,
    adapt_method: ADAPT_METHOD,
    run_date: options.runDate ?? new Date().toISOString(),
    editability: EXPORT_EDITABILITY,
    severity: {
      status: SEVERITY_TABLE.status,
      weights: SEVERITY_WEIGHTS,
      source: SEVERITY_TABLE.source,
      rows: SEVERITY_TABLE.rows,
    },
    not_scored: REVIEWER_MEASURES,
    summary: summarise(results),
    results,
  };
}

// ---------------------------------------------------------------------------------------------
// Markdown

const cell = (v: number | string | null | undefined) =>
  v === null || v === undefined ? 'n/a' : String(v);
const share = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v * 1000) / 10}%`);
const pair = (s: Spread) => `${cell(s.median_mm)} / ${cell(s.p95_mm)}`;

/** The report as a markdown page: what was run, the summary, one row per fixture. */
export function benchmarkMarkdown(report: BenchmarkReport): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push(`# Benchmark report: ${report.fixture_set}`);
  lines.push('');
  lines.push(
    `Fixture rooms are synthetic (${report.label}). They prove the harness; they are not a baseline, and no target may be set from them (24/06 §7).`,
  );
  lines.push('');
  lines.push('| Run item | Value |');
  lines.push('|---|---|');
  lines.push(`| Fixture set | ${report.fixture_set} |`);
  lines.push(`| Engine | ${report.engine} |`);
  lines.push(`| Rules version | ${report.rules_version} |`);
  lines.push(`| Layout method | ${report.adapt_method} |`);
  lines.push(`| Run date | ${report.run_date} |`);
  lines.push(
    `| Editability | DXF level ${report.editability.dxf}, glTF level ${report.editability.glb} |`,
  );
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Measure | Value |');
  lines.push('|---|---|');
  lines.push(`| Fixtures (with a candidate) | ${s.fixtures} (${s.with_candidate}) |`);
  lines.push(
    `| Dimensional error, all stated dimensions, median / p95 mm (n) | ${pair(s.dimensional_error)} (${s.dimensional_error.count}) |`,
  );
  lines.push(
    `| Of which room and openings, median / p95 mm (n) | ${pair(s.dimensional_error_room_and_openings)} (${s.dimensional_error_room_and_openings.count}) |`,
  );
  lines.push(
    `| Of which placement distance from the engineering reference, median / p95 mm (n) | ${pair(s.placement_distance_from_reference)} (${s.placement_distance_from_reference.count}) |`,
  );
  lines.push(`| Geometry validity (zero H1 findings) | ${share(s.geometry_validity_share)} |`);
  lines.push(`| Collisions (H2, H3) per output | ${cell(s.collisions_per_output)} |`);
  const c = s.clearance_violations_per_output;
  lines.push(
    `| Clearance and other rule findings per output: regulation / guideline / assumption / geometric | ${c ? `${c.regulation} / ${c.guideline} / ${c.assumption} / ${c.geometric}` : 'n/a'} |`,
  );
  lines.push(
    `| Circulation failures (H5) per output | ${cell(s.circulation_failures_per_output)} |`,
  );
  lines.push(`| Provenance coverage (findings with a source) | ${share(s.provenance_coverage)} |`);
  lines.push(
    `| Defect score (PROPOSED weights), mean per output / total | ${cell(s.defect_score_mean)} / ${s.defect_score_total} |`,
  );
  lines.push(
    `| Defects by class S1 / S2 / S3 / S4 | ${s.defects_by_class.S1} / ${s.defects_by_class.S2} / ${s.defects_by_class.S3} / ${s.defects_by_class.S4} |`,
  );
  lines.push(
    `| Time to first valid design, median / max ms (measured, not pinned) | ${cell(s.time_to_first_valid_ms.median)} / ${cell(s.time_to_first_valid_ms.max)} |`,
  );
  lines.push('');
  lines.push(
    'The defect score is reported beside the dimensional error and never added to it (24/06 §5).',
  );
  lines.push('');
  lines.push('## Per fixture');
  lines.push('');
  lines.push(
    '| Fixture | Task | Candidate | Dim. error median / p95 mm | Geometry valid | Collisions | Clearance reg / guide / assump / geom | Circulation | Provenance | Defect score | Missing brief items | Time ms |',
  );
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of report.results) {
    const sc = r.scores;
    const cv = sc?.clearance_violations;
    lines.push(
      `| ${r.fixture_id} | ${r.task} | ${r.candidate?.strategy ?? 'none'} | ${sc ? pair(sc.dimensional_error) : 'n/a'} | ${sc ? (sc.geometry_valid ? 'yes' : 'no') : 'n/a'} | ${cell(sc?.collisions)} | ${cv ? `${cv.regulation} / ${cv.guideline} / ${cv.assumption} / ${cv.geometric}` : 'n/a'} | ${cell(sc?.circulation_failures)} | ${sc ? share(sc.provenance_coverage) : 'n/a'} | ${cell(sc?.defect.score)} | ${r.missing_brief_items.join(', ') || 'none'} | ${cell(r.time_to_first_valid_ms)} |`,
    );
  }
  lines.push('');
  lines.push(`## Severity classes (${report.severity.status})`);
  lines.push('');
  lines.push(
    `Weights S1 ${report.severity.weights.S1}, S2 ${report.severity.weights.S2}, S3 ${report.severity.weights.S3}, S4 ${report.severity.weights.S4}. Source: ${report.severity.source}. To be agreed with two practising professionals before bench-v1.`,
  );
  lines.push('');
  lines.push('| Rule | Applies to | Class | Why |');
  lines.push('|---|---|---|---|');
  for (const row of report.severity.rows) {
    lines.push(`| ${row.rule_id} | ${row.applies_to} | ${row.class} | ${row.why} |`);
  }
  lines.push('');
  lines.push('## Not scored');
  lines.push('');
  for (const m of report.not_scored) lines.push(`- ${m.measure}: not scored, ${m.not_scored}.`);
  lines.push('');
  return `${lines.join('\n')}`;
}
