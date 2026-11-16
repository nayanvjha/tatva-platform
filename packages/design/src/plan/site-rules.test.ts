import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rectSite, resolveSiteRules, nationalRuleSet } from './site';
import {
  CITY_RULE_SETS,
  NATIONAL_MBBL_2016_ROWS,
  NATIONAL_RULE_SET,
  SITE_RULES_VERSION,
  type SiteRuleSetData,
} from './site-rules';

const roadSite = (w: number, d: number, roadMm = 9_000) => ({
  ...rectSite(w, d, 'user'),
  road_edges: [
    {
      edge_index: 0,
      road_width_mm: {
        value_mm: roadMm,
        provenance: { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null },
      },
    },
  ],
  rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
});

describe('site rule data (DS-018)', () => {
  it('every encoded row has a URL, a read date, a clause and a re-read date', () => {
    expect(NATIONAL_MBBL_2016_ROWS).toHaveLength(62);
    for (const r of NATIONAL_MBBL_2016_ROWS) {
      expect(r.url).toMatch(/^https:\/\//);
      expect(r.accessed_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.review_due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.clause.length).toBeGreaterThan(0);
      expect(r.source_title.length).toBeGreaterThan(0);
    }
    expect(new Set(NATIONAL_MBBL_2016_ROWS.map((r) => r.rule_id)).size).toBe(62);
  });

  it('only VERIFIED rows are present; the only city is Gurugram (SD-03 option A, BF-197)', () => {
    expect(NATIONAL_MBBL_2016_ROWS.every((r) => r.verification === 'VERIFIED')).toBe(true);
    expect(CITY_RULE_SETS.map((s) => s.id)).toEqual(['in-hr-gurugram-hbc-2017']);
    expect(CITY_RULE_SETS.every((s) => s.rows.every((r) => r.verification === 'VERIFIED'))).toBe(
      true,
    );
    const text = readFileSync(join(__dirname, 'site-rules', 'national-mbbl-2016.ts'), 'utf8');
    expect(text).not.toMatch(/verification: ['"](SECONDARY|UNVERIFIED)['"]/);
    expect(text.match(/verification: ['"]VERIFIED['"]/g)).toHaveLength(62);
    expect(SITE_RULES_VERSION).toMatch(/^site-rules-\d{4}\.\d{2}-v\d+$/);
    expect(NATIONAL_RULE_SET.sources_read_on).toBe('2026-11-08');
  });

  it('resolves coverage, FAR and height by plot area band (bands are above min, up to max)', () => {
    // 9 m by 12 m = 108 m²: Table 3.3 row 4 (above 100 up to 250).
    const r = resolveSiteRules(roadSite(9_000, 12_000));
    expect(r.ground_coverage_pct).toMatchObject({
      value: 65,
      basis: 'guideline',
      rule_id: 'NAT-IN-MBBL16-PLOT-GC-04',
    });
    expect(r.far).toMatchObject({ value: 1.8, rule_id: 'NAT-IN-MBBL16-PLOT-FAR-04' });
    expect(r.max_height_mm).toMatchObject({ value: 12_000 });
    expect(r.ground_coverage_pct!.source).toMatch(
      /Model Building Bye-Laws 2016, clause 3.4.3, Table 3.3 row 4, p.35, read 8 Nov 2026/,
    );
    expect(r.ground_coverage_pct!.source).toMatch(/national guidance/);
    // Exactly 100 m² stays in row 3 (up to 100).
    expect(resolveSiteRules(roadSite(10_000, 10_000)).far!.rule_id).toBe(
      'NAT-IN-MBBL16-PLOT-FAR-03',
    );
    // 25 m by 25 m = 625 m²: row 6.
    expect(resolveSiteRules(roadSite(25_000, 25_000)).ground_coverage_pct!.value).toBe(45);
  });

  it('a plot outside every band gets a note and no limit', () => {
    const r = resolveSiteRules(roadSite(60_000, 60_000));
    expect(r.ground_coverage_pct).toBeNull();
    expect(r.notes.join(' ')).toMatch(
      /No National guidance: Model Building Bye-Laws 2016 row covers the ground coverage/,
    );
  });

  it('resolves by road width band, and reports two matching rows instead of choosing', () => {
    const row = NATIONAL_MBBL_2016_ROWS.find((x) => x.rule_id === 'NAT-IN-MBBL16-PLOT-GC-04')!;
    const synthetic: SiteRuleSetData = {
      ...NATIONAL_RULE_SET,
      rows: [
        {
          ...row,
          rule_id: 'TEST-GC-NARROW',
          value: 60,
          applies_to: {
            ...row.applies_to,
            road_width_m: { min_exclusive: null, max_inclusive: 9 },
          },
        },
        {
          ...row,
          rule_id: 'TEST-GC-WIDE',
          value: 70,
          applies_to: {
            ...row.applies_to,
            road_width_m: { min_exclusive: 9, max_inclusive: null },
          },
        },
        { ...row, rule_id: 'TEST-FAR-A', parameter: 'far', value: 150 },
        { ...row, rule_id: 'TEST-FAR-B', parameter: 'far', value: 175 },
      ],
    };
    expect(
      resolveSiteRules(roadSite(9_000, 12_000, 9_000), synthetic).ground_coverage_pct!.rule_id,
    ).toBe('TEST-GC-NARROW');
    expect(
      resolveSiteRules(roadSite(9_000, 12_000, 12_000), synthetic).ground_coverage_pct!.rule_id,
    ).toBe('TEST-GC-WIDE');
    const r = resolveSiteRules(roadSite(9_000, 12_000), synthetic);
    expect(r.far).toBeNull();
    expect(r.ambiguities).toHaveLength(1);
    expect(r.ambiguities[0]!.rows.map((x) => x.rule_id)).toEqual(['TEST-FAR-A', 'TEST-FAR-B']);
  });

  it('a city id Tatva does not have is unavailable, with nothing checked', () => {
    const r = resolveSiteRules({
      ...roadSite(9_000, 12_000),
      rule_set: { kind: 'city', id: 'gurugram', version: SITE_RULES_VERSION },
    });
    expect(r.unavailable).toMatch(/No verified rules for this city/);
    expect(r.ground_coverage_pct).toBeNull();
    expect(r.setbacks.front).toBeNull();
  });
});
