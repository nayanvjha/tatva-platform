import type { PlanScene, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../commands';
import { createBlankPlan } from '../model';
import { nationalRuleSet, rectSite } from '../site';
import { validatePlan } from '../validate';
import {
  emptySiteTally,
  multiFloorFixtures,
  planFixtures,
  runMultiFloorBenchmark,
  runPlanBenchmark,
  SITE_LIMIT_BASELINE,
  tallySiteFindings,
} from './index';

/**
 * BF-040: plot limit findings (PL-SITE-01 to PL-SITE-04) per returned layout may not grow past
 * the measured baseline (a ceiling, D-BF-0402; BF-042 lowered every value to 0, D-BF-0422). One test per fixture keeps
 * each well under the 30 s limit. Output hashes are asserted by `benchmark.test.ts`.
 */

const siteFixtures = planFixtures().filter((f) => f.site);
const mfSiteFixtures = multiFloorFixtures().filter((f) => f.site);

describe('plot limit baseline (BF-040)', () => {
  it('is 0 for every v1, v2 and multi-floor fixture after BF-042 and BF-043', () => {
    expect(Object.values(SITE_LIMIT_BASELINE.v1).every((n) => n === 0)).toBe(true);
    expect(Object.values(SITE_LIMIT_BASELINE.v2).every((n) => n === 0)).toBe(true);
    expect(Object.values(SITE_LIMIT_BASELINE.multifloor).every((n) => n === 0)).toBe(true);
  });

  it('covers every fixture with a plot and no others', () => {
    expect(Object.keys(SITE_LIMIT_BASELINE.v2).sort()).toEqual(
      siteFixtures.map((f) => f.id).sort(),
    );
    expect(Object.keys(SITE_LIMIT_BASELINE.v1).sort()).toEqual(
      siteFixtures.map((f) => f.id).sort(),
    );
    expect(Object.isFrozen(SITE_LIMIT_BASELINE.v1)).toBe(true);
    expect(Object.keys(SITE_LIMIT_BASELINE.multifloor).sort()).toEqual(
      mfSiteFixtures.map((f) => f.id).sort(),
    );
    expect(Object.isFrozen(SITE_LIMIT_BASELINE.v2)).toBe(true);
    expect(Object.isFrozen(SITE_LIMIT_BASELINE.multifloor)).toBe(true);
  });
});

describe('v1 and v2 plot limit findings within the baseline (BF-040, BF-043)', () => {
  it.each(siteFixtures.map((f) => [f.id]))('%s', (id) => {
    const r = runPlanBenchmark({ only: [id], repeat: false }).results[0]!;
    expect(r.site_limits).not.toBeNull();
    expect(r.v2.variants_with_site_limit).toBeLessThanOrEqual(SITE_LIMIT_BASELINE.v2[id]!);
    expect(r.v2.variants_with_site_limit).toBeLessThanOrEqual(r.v2.variants);
    // BF-043: v1 (through generateHome) is held to the same baseline.
    expect(r.v1.variants_with_site_limit).toBeLessThanOrEqual(SITE_LIMIT_BASELINE.v1[id]!);
  });
});

describe('multi-floor plot limit findings within the baseline (BF-040)', () => {
  it.each(mfSiteFixtures.map((f) => [f.id]))('%s', (id) => {
    const r = runMultiFloorBenchmark({ only: [id], repeat: false }).results[0]!;
    expect(r.variants_with_site_limit).toBeLessThanOrEqual(SITE_LIMIT_BASELINE.multifloor[id]!);
  });
});

/** A 20 m by 20 m plot on the national bands, setbacks 3, 1.5 and 1 m (envelope 18 by 15.5 m). */
const site: PlanSite = {
  ...rectSite(20_000, 20_000, 'user'),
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
  rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
};
const withRoom = (x: number, y: number, w: number, h: number): PlanScene =>
  applyPlanCommands(createBlankPlan('Test'), [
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

describe('site finding tally (BF-040)', () => {
  it('counts a footprint over the coverage limit as PL-SITE-02', () => {
    // 400 m² plot: the national band allows 55 per cent (220 m²); a room of 17.4 by 14.9 m (centre lines) inside the envelope is about 266 m².
    const t = emptySiteTally();
    tallySiteFindings(t, validatePlan(withRoom(1_300, 3_300, 17_400, 14_900)));
    expect(t.site_findings.site02).toBe(1);
    expect(t.site_findings.site01).toBe(0);
    expect(t.variants_with_site_limit).toBe(1);
    expect(t.site_ambiguous).toBe(0);
  });

  it('counts nothing for a footprint inside every limit', () => {
    const t = emptySiteTally();
    tallySiteFindings(t, validatePlan(withRoom(3_000, 4_000, 8_000, 8_000)));
    expect(t.site_findings).toEqual({ site01: 0, site02: 0, site03: 0, site04: 0 });
    expect(t.variants_with_site_limit).toBe(0);
  });

  it('counts an ambiguity apart from the limits', () => {
    const t = emptySiteTally();
    tallySiteFindings(t, [
      {
        rule_id: 'PL-SITE-02',
        severity: 'info',
        basis: 'guideline',
        message: 'Two rules could apply here.',
        element_ids: [],
        source: null,
      },
    ]);
    expect(t.variants_with_site_limit).toBe(0);
    expect(t.site_findings.site02).toBe(0);
    expect(t.site_ambiguous).toBe(1);
  });
});
