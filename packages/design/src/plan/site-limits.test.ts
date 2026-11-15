import type { PlanBrief, PlanSite } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generatePlansV2 } from './generate-v2';
import { isHardSiteFinding } from './hard-checks';
import { DEFAULT_BRIEF } from './language';
import { provenance } from './model';
import { buildableEnvelope, nationalRuleSet, rectSite, resolveSiteRules, siteArea } from './site';
import { allowedFootprint, openSpaceOf } from './site-limits';
import { siteFindings } from './site-checks';
import { NATIONAL_MBBL_2016_ROWS } from './site-rules';

/**
 * BF-042: the allowed footprint (coverage, FAR per floor, envelope), the open space a plan leaves,
 * and a property test that v2 never returns a layout over a plot limit on national rules.
 */

const road = (edge: number) => ({
  edge_index: edge,
  road_width_mm: { value_mm: 9_000, provenance: provenance('user', 9_000) },
});

const national = (
  w: number,
  d: number,
  setbacks = { front: 3_000, rear: 1_500, side: 1_000 },
): PlanSite => ({
  ...rectSite(w, d, 'user'),
  road_edges: [road(0)],
  entrance_edge: 0,
  rule_set: nationalRuleSet(setbacks),
});

const row = (id: string) => NATIONAL_MBBL_2016_ROWS.find((r) => r.rule_id === id)!;

describe('allowedFootprint (BF-042)', () => {
  it('a 300 m² plot uses the 55 per cent coverage row and is limited by coverage', () => {
    const site = national(15_000, 20_000);
    expect(siteArea(site)).toBe(300_000_000);
    const fp = allowedFootprint(site, null, 1);
    const env = buildableEnvelope(site);
    expect(fp.coverage?.rule_id).toBe('NAT-IN-MBBL16-PLOT-GC-05');
    expect(fp.coverage?.value).toBe(row('NAT-IN-MBBL16-PLOT-GC-05').value);
    expect(fp.coverage_mm2).toBe((fp.coverage!.value / 100) * 300_000_000);
    expect(fp.envelope_mm2).toBe(env.ok ? env.area_mm2 : -1);
    expect(fp.limiting).toBe('coverage');
    expect(fp.allowed_mm2).toBe(
      Math.min(fp.envelope_mm2, fp.coverage_mm2!, fp.far_per_floor_mm2 ?? Infinity),
    );
  });

  it('a 90 m² plot is limited by its buildable area (the envelope)', () => {
    const site = national(9_000, 10_000, { front: 1_500, rear: 1_000, side: 1_000 });
    const fp = allowedFootprint(site, null, 1);
    expect(fp.limiting).toBe('envelope');
    expect(fp.allowed_mm2).toBe(fp.envelope_mm2);
    expect(fp.coverage_mm2).not.toBeNull();
    expect(fp.allowed_mm2).toBeLessThan(fp.coverage_mm2!);
  });

  it('spreads FAR over the floors above the ground', () => {
    const site = national(15_000, 20_000);
    const one = allowedFootprint(site, null, 1);
    const two = allowedFootprint(site, null, 2);
    const far = resolveSiteRules(site).far!;
    expect(two.far_per_floor_mm2).toBe((far.value * 300_000_000) / 2);
    expect(one.far_per_floor_mm2).toBe(far.value * 300_000_000);
    expect(two.allowed_mm2).toBeLessThanOrEqual(one.allowed_mm2);
  });

  it('a custom FAR below the coverage cap on three floors limits by FAR', () => {
    const site: PlanSite = {
      ...rectSite(12_000, 15_000, 'user'),
      road_edges: [road(0)],
      entrance_edge: 0,
      rule_set: {
        kind: 'custom',
        setbacks_mm: { front: 0, rear: 0, side: 0 },
        ground_coverage_pct: 80,
        far: 1.5,
        max_height_mm: null,
        max_floors: null,
      },
    };
    const fp = allowedFootprint(site, null, 3);
    expect(fp.limiting).toBe('far');
    expect(fp.allowed_mm2).toBe((1.5 * 180_000_000) / 3);
    expect(fp.far?.basis).toBe('assumption');
  });

  it('skips an ambiguous limit and names it as not checked', () => {
    const site = national(15_000, 20_000);
    const r = resolveSiteRules(site);
    const amb = {
      ...r,
      ground_coverage_pct: null,
      ambiguities: [
        {
          parameter: 'ground_coverage_pct' as const,
          rows: [
            { rule_id: 'A', value: 50, source: 'a' },
            { rule_id: 'B', value: 60, source: 'b' },
          ],
        },
      ],
    };
    const fp = allowedFootprint(site, amb, 1);
    expect(fp.coverage).toBeNull();
    expect(fp.coverage_mm2).toBeNull();
    expect(fp.not_checked).toContain('coverage');
    expect(fp.limiting).not.toBe('coverage');
  });

  it('no rule set: only the envelope, coverage and FAR not checked', () => {
    const site: PlanSite = { ...national(10_000, 12_000), rule_set: null };
    const fp = allowedFootprint(site, null, 1);
    expect(fp.limiting).toBe('envelope');
    expect(fp.not_checked).toEqual(['coverage', 'far']);
  });
});

describe('openSpaceOf (BF-042)', () => {
  it('is the plot less the largest footprint, and null with no site', () => {
    const site = national(15_000, 20_000);
    const brief: PlanBrief = {
      ...DEFAULT_BRIEF,
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 2,
    };
    const res = generatePlansV2({ brief, site });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const scene = res.variants[0]!.scene;
    const o = openSpaceOf(scene)!;
    expect(o.plot_mm2).toBe(siteArea(site));
    expect(o.area_mm2).toBe(o.plot_mm2 - o.footprint_mm2);
    expect(o.footprints.length).toBeGreaterThan(0);
    // The capped footprint leaves at least the open space the coverage limit asks for.
    expect(o.footprint_mm2).toBeLessThanOrEqual(allowedFootprint(site).allowed_mm2 + 1);
    expect(openSpaceOf({ ...scene, site: null })).toBeNull();
  });
});

describe('property: v2 never returns a layout over a plot limit (BF-042)', () => {
  it('random rectangular plots 6 to 30 m a side on national rules', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 120, max: 600 }),
        fc.integer({ min: 120, max: 600 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        (w50, d50, beds, edge) => {
          const w = w50 * 50;
          const d = d50 * 50;
          const area = (w * d) / 1_000_000;
          const setbacks =
            area <= 150
              ? { front: 1_500, rear: 1_000, side: 0 }
              : area <= 300
                ? { front: 3_000, rear: 1_500, side: 1_000 }
                : { front: 4_500, rear: 2_000, side: 1_500 };
          const site: PlanSite = {
            ...rectSite(w, d, 'user'),
            road_edges: [road(edge)],
            entrance_edge: edge,
            rule_set: nationalRuleSet(setbacks),
          };
          const brief: PlanBrief = {
            ...DEFAULT_BRIEF,
            home: 'independent_house',
            bedrooms: beds,
            bathrooms: beds,
          };
          const res = generatePlansV2({ brief, site }, () => {}, { budget: 60 });
          if (!res.ok) return true;
          for (const v of res.variants)
            expect(siteFindings(v.scene).filter(isHardSiteFinding)).toEqual([]);
          return true;
        },
      ),
      { numRuns: 25, seed: 4242 },
    );
  }, 120_000);
});
