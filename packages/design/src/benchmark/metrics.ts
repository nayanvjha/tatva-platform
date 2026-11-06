import type {
  DesignSceneAny,
  RuleBasis,
  SceneObject,
  ValidationFinding,
  ValidationReport,
} from '@tatva/contracts';
import type { BenchmarkFixture } from './fixtures-v0';

/**
 * Automatic measures of 24/06 §4 (TB-10, D-TB-87) and the severity-weighted defect score of
 * 24/06 §5 (D-TB-88). Pure functions of a fixture and a scored scene. Reviewer measures are never
 * computed here; they are listed as not scored.
 */

/** The 24/06 §4 hard-check groups, by the engine's rule ids. */
export const METRIC_RULES = {
  /** H1: geometry and bounds (24/04 §6.2): outside the room, opening off its wall, in a notch or
   * column, opening on a notch. */
  geometry: ['GEO-01', 'GEO-02', 'GEO-03', 'OPN-03'],
  /** H2 objects overlapping and H3 a door that cannot open. */
  collision: ['COL-01', 'OPN-01'],
  /** H5 walking paths. */
  circulation: ['H5-PATH'],
} as const;

const GROUPED = new Set<string>([
  ...METRIC_RULES.geometry,
  ...METRIC_RULES.collision,
  ...METRIC_RULES.circulation,
]);

/** Only errors and warnings are failures; information findings (such as MEAS-01) are not. */
const failing = (f: ValidationFinding) => f.severity !== 'info';

export type SeverityClass = 'S1' | 'S2' | 'S3' | 'S4';

/** 24/06 §5 weights, PROPOSED: to be agreed with two practising professionals before bench-v1. */
export const SEVERITY_WEIGHTS: Record<SeverityClass, number> = { S1: 10, S2: 5, S3: 2, S4: 1 };

export interface SeverityRow {
  rule_id: string;
  /** `door`: the finding names a door (H5-PATH there means the way in is blocked). */
  applies_to: 'any' | 'door' | 'object';
  class: SeverityClass;
  why: string;
}

/** Rule id to severity class, as data. Status PROPOSED (D-TB-88), not agreed with reviewers. */
export const SEVERITY_TABLE: { status: 'PROPOSED'; source: string; rows: SeverityRow[] } = {
  status: 'PROPOSED',
  source: 'TATVA-DOCS/24-AI-DESIGN-INTELLIGENCE/06 §5 examples, mapped by Tatva; D-TB-88',
  rows: [
    { rule_id: 'RM-01', applies_to: 'any', class: 'S1', why: 'Room below the code minimum' },
    { rule_id: 'RM-02', applies_to: 'any', class: 'S1', why: 'Kitchen below the code minimum' },
    { rule_id: 'RM-04', applies_to: 'any', class: 'S1', why: 'Bathroom below the code minimum' },
    { rule_id: 'CEIL-01', applies_to: 'any', class: 'S1', why: 'Ceiling height below the code' },
    {
      rule_id: 'H5-PATH',
      applies_to: 'door',
      class: 'S1',
      why: 'The way in from a door is blocked',
    },
    { rule_id: 'GEO-01', applies_to: 'any', class: 'S2', why: 'Furniture crosses a wall' },
    { rule_id: 'GEO-02', applies_to: 'any', class: 'S2', why: 'An opening runs off its wall' },
    { rule_id: 'GEO-03', applies_to: 'any', class: 'S2', why: 'Furniture in a notch or column' },
    { rule_id: 'OPN-03', applies_to: 'any', class: 'S2', why: 'An opening on a removed wall' },
    { rule_id: 'COL-01', applies_to: 'any', class: 'S2', why: 'Two pieces share space' },
    { rule_id: 'OPN-01', applies_to: 'any', class: 'S2', why: 'A door cannot open' },
    {
      rule_id: 'BEAM-01',
      applies_to: 'any',
      class: 'S2',
      why: 'A piece does not fit under a beam',
    },
    {
      rule_id: 'CEIL-02',
      applies_to: 'any',
      class: 'S2',
      why: 'The ceiling cannot be built as drawn',
    },
    {
      rule_id: 'CEIL-03',
      applies_to: 'any',
      class: 'S2',
      why: 'The ceiling curve leaves its band',
    },
    { rule_id: 'H5-PATH', applies_to: 'object', class: 'S3', why: 'A piece cannot be reached' },
    { rule_id: 'BED-01', applies_to: 'any', class: 'S3', why: 'Bed side access below guideline' },
    { rule_id: 'BED-02', applies_to: 'any', class: 'S3', why: 'Foot of bed below guideline' },
    { rule_id: 'WRD-01', applies_to: 'any', class: 'S3', why: 'Wardrobe door zone short' },
    { rule_id: 'WRD-02', applies_to: 'any', class: 'S3', why: 'Drawer standing zone short' },
    { rule_id: 'WRD-03', applies_to: 'any', class: 'S3', why: 'Sliding wardrobe zone short' },
    { rule_id: 'LIV-01', applies_to: 'any', class: 'S3', why: 'Sofa to table gap short' },
    { rule_id: 'OPN-02', applies_to: 'any', class: 'S3', why: 'A piece blocks a window' },
    { rule_id: 'SRV-01', applies_to: 'any', class: 'S3', why: 'A service point is covered' },
    { rule_id: 'CEIL-04', applies_to: 'any', class: 'S3', why: 'A beam shows below the ceiling' },
  ],
};

/** The class of a failing finding, or null when the table has no row for it. */
export function severityClass(
  finding: ValidationFinding,
  scene: DesignSceneAny,
): SeverityClass | null {
  const doors = new Set(scene.room.openings.filter((o) => o.kind === 'door').map((o) => o.id));
  const onDoor = finding.object_ids.some((id) => doors.has(id));
  const row =
    SEVERITY_TABLE.rows.find(
      (r) =>
        r.rule_id === finding.rule_id &&
        (r.applies_to === 'any' || (r.applies_to === 'door') === onDoor),
    ) ?? null;
  return row?.class ?? null;
}

export interface DimensionError {
  dimension: string;
  kind: 'room' | 'opening' | 'placement';
  /** Null for a placement, where the error is the distance between centres. */
  stated_mm: number | null;
  truth_mm: number | null;
  error_mm: number;
}

export interface Spread {
  count: number;
  median_mm: number | null;
  p95_mm: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Median (mean of the middle two for an even count) and nearest-rank 95th percentile. */
export function spread(values: readonly number[]): Spread {
  if (!values.length) return { count: 0, median_mm: null, p95_mm: null };
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length / 2;
  const median = s.length % 2 ? s[Math.floor(mid)]! : (s[mid - 1]! + s[mid]!) / 2;
  const p95 = s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]!;
  return { count: s.length, median_mm: round1(median), p95_mm: round1(p95) };
}

/**
 * Each dimension the output states against ground truth (24/06 §4): the room width, depth and
 * ceiling height, each opening's offset and width, and the centre of each placed piece that also
 * appears in the reference (matched by category, nearest first). The placement "truth" is the
 * engineering reference, so that part measures distance from the reference, not an error against
 * a measured fact.
 */
export function dimensionErrors(
  fixture: BenchmarkFixture,
  output: DesignSceneAny,
): DimensionError[] {
  const gt = fixture.ground_truth;
  const { room } = output;
  const out: DimensionError[] = [];
  const add = (dimension: string, kind: DimensionError['kind'], stated: number, truth: number) =>
    out.push({
      dimension,
      kind,
      stated_mm: stated,
      truth_mm: truth,
      error_mm: round1(Math.abs(stated - truth)),
    });
  add('room width', 'room', room.width.value_mm, gt.width_mm);
  add('room depth', 'room', room.depth.value_mm, gt.depth_mm);
  add('ceiling height', 'room', room.ceiling_height.value_mm, gt.ceiling_height_mm);
  for (const t of gt.openings) {
    const op = room.openings.find((o) => o.id === t.id);
    if (!op) continue;
    add(`${t.id} offset`, 'opening', op.offset_mm, t.offset_mm);
    add(`${t.id} width`, 'opening', op.width.value_mm, t.width_mm);
  }
  const unused: SceneObject[] = [...fixture.reference.objects];
  for (const o of output.objects) {
    let best = -1;
    let bestDist = Infinity;
    unused.forEach((r, i) => {
      if (r.category !== o.category) return;
      const d = Math.hypot(r.x_mm - o.x_mm, r.y_mm - o.y_mm);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best < 0) continue;
    const ref = unused.splice(best, 1)[0]!;
    out.push({
      dimension: `${o.category} centre (${o.id} to reference ${ref.id})`,
      kind: 'placement',
      stated_mm: null,
      truth_mm: null,
      error_mm: round1(bestDist),
    });
  }
  return out;
}

export type BasisCounts = Record<RuleBasis, number> & { total: number };

export interface CandidateScores {
  dimensional_error: Spread & {
    by_kind: Record<DimensionError['kind'], Spread>;
    items: DimensionError[];
  };
  /** Zero H1 findings. */
  geometry_valid: boolean;
  geometry_failures: number;
  /** H2 and H3 findings. */
  collisions: number;
  /** Every other failing finding (clearances, room minimums, beams, services), by rule basis. No
   * engine rule has a manufacturer basis yet, so 24/06's "manufacturer" split is not available. */
  clearance_violations: BasisCounts;
  /** H5 findings that are failures. */
  circulation_failures: number;
  findings: number;
  /** Share of findings with a non-empty source, or null when there are none. */
  provenance_coverage: number | null;
  /** Reported beside the dimensional error, never added to it (24/06 §5). */
  defect: {
    score: number;
    by_class: Record<SeverityClass, number>;
    unclassified: string[];
  };
}

/** The automatic scores of one output scene and its validation report (D-TB-87, D-TB-88). */
export function scoreCandidate(
  fixture: BenchmarkFixture,
  scene: DesignSceneAny,
  validation: ValidationReport,
): CandidateScores {
  const findings = validation.findings;
  const fails = findings.filter(failing);
  const inGroup = (ids: readonly string[]) => fails.filter((f) => ids.includes(f.rule_id)).length;
  const errors = dimensionErrors(fixture, scene);
  const kinds: DimensionError['kind'][] = ['room', 'opening', 'placement'];
  const clearance: BasisCounts = {
    regulation: 0,
    guideline: 0,
    assumption: 0,
    geometric: 0,
    total: 0,
  };
  for (const f of fails) {
    if (GROUPED.has(f.rule_id)) continue;
    clearance[f.basis] += 1;
    clearance.total += 1;
  }
  const byClass: Record<SeverityClass, number> = { S1: 0, S2: 0, S3: 0, S4: 0 };
  const unclassified: string[] = [];
  for (const f of fails) {
    const c = severityClass(f, scene);
    if (c) byClass[c] += 1;
    else if (!unclassified.includes(f.rule_id)) unclassified.push(f.rule_id);
  }
  const score = (Object.keys(byClass) as SeverityClass[]).reduce(
    (s, c) => s + SEVERITY_WEIGHTS[c] * byClass[c],
    0,
  );
  const geometryFailures = inGroup(METRIC_RULES.geometry);
  return {
    dimensional_error: {
      ...spread(errors.map((e) => e.error_mm)),
      by_kind: Object.fromEntries(
        kinds.map((k) => [k, spread(errors.filter((e) => e.kind === k).map((e) => e.error_mm))]),
      ) as Record<DimensionError['kind'], Spread>,
      items: errors,
    },
    geometry_valid: geometryFailures === 0,
    geometry_failures: geometryFailures,
    collisions: inGroup(METRIC_RULES.collision),
    clearance_violations: clearance,
    circulation_failures: inGroup(METRIC_RULES.circulation),
    findings: findings.length,
    provenance_coverage: findings.length
      ? round3(findings.filter((f) => f.source.trim().length > 0).length / findings.length)
      : null,
    defect: { score, by_class: byClass, unclassified },
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
