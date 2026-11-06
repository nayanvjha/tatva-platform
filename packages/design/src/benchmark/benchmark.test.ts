import { DesignSceneV2 as DesignSceneV2Schema } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  ADAPT_METHOD,
  ENGINE,
  FIXTURE_LABEL,
  REFERENCE_LABEL,
  RULES_VERSION,
  SEVERITY_TABLE,
  SEVERITY_WEIGHTS,
  benchmarkMarkdown,
  fixturesV0,
  runBenchmark,
  spread,
  validateScene,
  type BenchmarkReport,
} from '../index';

// TB-10 (D-TB-84 to D-TB-89): the fixture-v0 rooms, the automatic measures and the pinned scores.

const RUN_DATE = '2026-11-06T00:00:00.000Z';

/** Everything but timing and the run date. */
function stable(report: BenchmarkReport) {
  return {
    ...report,
    run_date: null,
    summary: { ...report.summary, time_to_first_valid_ms: null },
    results: report.results.map((r) => ({ ...r, time_to_first_valid_ms: null })),
  };
}

describe('fixture-v0 (D-TB-86)', () => {
  it('has at least ten labelled synthetic rooms covering T1, T4, T5, T9 and T10', () => {
    const fixtures = fixturesV0();
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const task of ['T1', 'T4', 'T5', 'T9', 'T10'] as const) {
      expect(
        fixtures.some((f) => f.task === task),
        task,
      ).toBe(true);
    }
    for (const f of fixtures) {
      expect(f.label).toBe('fixture-v0, synthetic, not bench-v1');
      expect(f.reference.label).toBe('engineering reference, not an expert answer');
      expect(DesignSceneV2Schema.safeParse(f.scene).success, f.id).toBe(true);
      expect(f.scene.objects).toEqual([]);
      expect(f.brief.items.length).toBeGreaterThan(0);
      expect(f.reference.objects.length).toBeGreaterThan(0);
      // The reference is a valid layout: no errors (warnings are allowed, it is not an expert answer).
      const v = validateScene({ ...f.scene, objects: f.reference.objects });
      expect(v.errors, f.id).toBe(0);
    }
    expect(REFERENCE_LABEL).toContain('not an expert answer');
  });

  it('T4 has a notch and a column, T5 two columns and a 450 mm beam, T10 measures off the truth', () => {
    const fixtures = fixturesV0();
    for (const f of fixtures.filter((x) => x.task === 'T4')) {
      expect(f.scene.room.notches.length).toBeGreaterThan(0);
      expect(f.scene.structure.some((s) => s.kind === 'column')).toBe(true);
    }
    for (const f of fixtures.filter((x) => x.task === 'T5')) {
      expect(f.scene.structure.filter((s) => s.kind === 'column')).toHaveLength(2);
      expect(
        f.scene.structure.some((s) => s.kind === 'beam' && s.depth_below.value_mm === 450),
      ).toBe(true);
    }
    for (const f of fixtures.filter((x) => x.task === 'T10')) {
      expect(f.scene.room.width.state).toBe('estimated');
      expect(f.scene.room.width.value_mm).not.toBe(f.ground_truth.width_mm);
    }
    const t10 = fixtures.find((f) => f.id === 'fx-08-estimated-width')!;
    expect(t10.scene.room.width.value_mm - t10.ground_truth.width_mm).toBe(80);
  });
});

describe('runBenchmark (D-TB-87 to D-TB-89)', () => {
  const report = runBenchmark({ runDate: RUN_DATE });

  it('records what was run', () => {
    expect(report).toMatchObject({
      fixture_set: 'fixture-v0',
      label: FIXTURE_LABEL,
      engine: ENGINE,
      rules_version: RULES_VERSION,
      adapt_method: ADAPT_METHOD,
      run_date: RUN_DATE,
      editability: { dxf: 1, glb: 2 },
    });
    expect(report.results).toHaveLength(fixturesV0().length);
    for (const r of report.results) expect(r.label).toBe(FIXTURE_LABEL);
    expect(report.not_scored.length).toBeGreaterThan(0);
    for (const m of report.not_scored) expect(m.not_scored).toBe('needs reviewer');
    expect(report.not_scored.map((m) => m.measure)).toContain('Visual quality');
    expect(report.severity.status).toBe('PROPOSED');
    expect(SEVERITY_TABLE.status).toBe('PROPOSED');
    expect(SEVERITY_WEIGHTS).toEqual({ S1: 10, S2: 5, S3: 2, S4: 1 });
  });

  it('is deterministic apart from timing and the run date', { timeout: 30_000 }, () => {
    const again = runBenchmark({ runDate: '2030-01-01T00:00:00.000Z' });
    expect(stable(again)).toEqual(stable(report));
    const fixed = runBenchmark({ runDate: RUN_DATE, clock: () => 0 });
    expect(fixed).toEqual(runBenchmark({ runDate: RUN_DATE, clock: () => 0 }));
  });

  it('keeps the defect score apart from the dimensional error', () => {
    for (const r of report.results) {
      const s = r.scores!;
      expect(s, r.fixture_id).not.toBeNull();
      // The dimensional error is the spread of the dimension errors alone...
      const own = spread(s.dimensional_error.items.map((i) => i.error_mm));
      expect(s.dimensional_error.median_mm).toBe(own.median_mm);
      expect(s.dimensional_error.p95_mm).toBe(own.p95_mm);
      // ...and the defect score is the weighted class counts alone.
      const weighted =
        10 * s.defect.by_class.S1 +
        5 * s.defect.by_class.S2 +
        2 * s.defect.by_class.S3 +
        1 * s.defect.by_class.S4;
      expect(s.defect.score).toBe(weighted);
      expect(s.defect.unclassified).toEqual([]);
      expect(r.exports!.dxf_bytes).toBeGreaterThan(0);
      expect(r.exports!.glb_bytes).toBeGreaterThan(0);
    }
    expect(Object.keys(report.summary)).not.toContain('combined');
  });

  it('measures the T10 disagreement as dimensional error', () => {
    const t10 = report.results.find((r) => r.fixture_id === 'fx-08-estimated-width')!;
    const width = t10.scores!.dimensional_error.items.find((i) => i.dimension === 'room width')!;
    expect(width).toMatchObject({ stated_mm: 3_080, truth_mm: 3_000, error_mm: 80 });
  });

  it('pins the scores per fixture (a changed engine shows as a changed score)', () => {
    const pinned = report.results.map((r) => {
      const s = r.scores!;
      const c = s.clearance_violations;
      return [
        r.fixture_id,
        r.candidate?.strategy,
        `dim ${s.dimensional_error.median_mm}/${s.dimensional_error.p95_mm} n${s.dimensional_error.count}`,
        `room+openings p95 ${s.dimensional_error.by_kind.room.p95_mm}/${s.dimensional_error.by_kind.opening.p95_mm}`,
        `geo ${s.geometry_valid ? 'valid' : 'invalid'}`,
        `col ${s.collisions}`,
        `clr ${c.regulation}/${c.guideline}/${c.assumption}/${c.geometric}`,
        `h5 ${s.circulation_failures}`,
        `prov ${s.provenance_coverage}`,
        `defect ${s.defect.score} S1-4 ${s.defect.by_class.S1}/${s.defect.by_class.S2}/${s.defect.by_class.S3}/${s.defect.by_class.S4}`,
        `missing ${r.missing_brief_items.join(',') || '-'}`,
      ].join(' | ');
    });
    expect(pinned).toMatchInlineSnapshot(`
      [
        "fx-01-small-bedroom | bed_long_wall | dim 0/1559 n9 | room+openings p95 0/0 | geo valid | col 0 | clr 1/0/2/0 | h5 1 | prov 1 | defect 16 S1-4 1/0/3/0 | missing desk",
        "fx-02-small-bedroom-east-door | bed_long_wall | dim 0/152.1 n9 | room+openings p95 0/0 | geo valid | col 0 | clr 1/0/2/0 | h5 1 | prov 1 | defect 16 S1-4 1/0/3/0 | missing -",
        "fx-03-l-living-corner-column | sofa_long_wall | dim 0/3803 n10 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 1 | prov 1 | defect 2 S1-4 0/0/1/0 | missing -",
        "fx-04-l-bedroom-corner-column | bed_long_wall | dim 0/3023.3 n9 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 0 | prov null | defect 0 S1-4 0/0/0/0 | missing -",
        "fx-05-living-columns-beam-x | sofa_long_wall | dim 0/4124.6 n10 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 1 | prov 1 | defect 2 S1-4 0/0/1/0 | missing -",
        "fx-06-living-columns-beam-y | sofa_long_wall | dim 0/3600 n10 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 1 | prov 1 | defect 2 S1-4 0/0/1/0 | missing -",
        "fx-07-conflicting-brief | bed_long_wall | dim 0/2730.6 n9 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/2/0 | h5 2 | prov 1 | defect 8 S1-4 0/0/4/0 | missing desk",
        "fx-08-estimated-width | bed_long_wall | dim 0/2535.9 n9 | room+openings p95 80/0 | geo valid | col 0 | clr 0/0/2/0 | h5 1 | prov 1 | defect 6 S1-4 0/0/3/0 | missing -",
        "fx-09-sketch-living | sofa_long_wall | dim 25/3750 n10 | room+openings p95 50/0 | geo valid | col 0 | clr 0/0/0/0 | h5 1 | prov 1 | defect 2 S1-4 0/0/1/0 | missing -",
        "fx-10-master-bedroom | bed_long_wall | dim 0/3175.5 n11 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 0 | prov null | defect 0 S1-4 0/0/0/0 | missing -",
        "fx-11-living | sofa_long_wall | dim 0/3800 n10 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/0/0 | h5 1 | prov 1 | defect 2 S1-4 0/0/1/0 | missing -",
        "fx-12-kids-bedroom | bed_long_wall | dim 0/2779.1 n9 | room+openings p95 0/0 | geo valid | col 0 | clr 0/0/1/0 | h5 1 | prov 1 | defect 4 S1-4 0/0/2/0 | missing desk",
      ]
    `);
    const { time_to_first_valid_ms: _t, ...summary } = report.summary;
    expect(summary).toMatchInlineSnapshot(`
      {
        "circulation_failures_per_output": 0.917,
        "clearance_violations_per_output": {
          "assumption": 0.75,
          "geometric": 0,
          "guideline": 0,
          "regulation": 0.167,
          "total": 0.917,
        },
        "collisions_per_output": 0,
        "defect_score_mean": 5,
        "defect_score_total": 60,
        "defects_by_class": {
          "S1": 2,
          "S2": 0,
          "S3": 20,
          "S4": 0,
        },
        "dimensional_error": {
          "count": 115,
          "median_mm": 0,
          "p95_mm": 3600,
        },
        "dimensional_error_room_and_openings": {
          "count": 84,
          "median_mm": 0,
          "p95_mm": 0,
        },
        "fixtures": 12,
        "geometry_validity_share": 1,
        "placement_distance_from_reference": {
          "count": 31,
          "median_mm": 2730.6,
          "p95_mm": 3803,
        },
        "provenance_coverage": 1,
        "with_candidate": 12,
      }
    `);
  });

  it('writes a markdown report with every fixture and no em dash', () => {
    const md = benchmarkMarkdown(report);
    expect(md).toContain('# Benchmark report: fixture-v0');
    expect(md).toContain(`| Engine | ${ENGINE} |`);
    expect(md).toContain(`| Run date | ${RUN_DATE} |`);
    for (const r of report.results) expect(md).toContain(`| ${r.fixture_id} |`);
    expect(md).toContain('never added to it');
    expect(md).toContain('needs reviewer');
    expect(md).not.toContain(String.fromCharCode(0x2014));
  });
});
