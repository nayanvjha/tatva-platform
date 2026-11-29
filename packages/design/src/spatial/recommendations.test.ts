import type { SpatialIndex, SpatialPillar, SpatialPillarKey } from '@tatva/contracts';
import { SPATIAL_DEFAULT_WEIGHTS } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { recommendationsForIndex, rescore } from './recommendations';

function pillar(key: SpatialPillarKey, value: number | null): SpatialPillar {
  return {
    key,
    label: key,
    status: value === null ? 'pending' : 'assessed',
    value,
    method: 'measured',
    confidence: 'high',
    reason: `reason ${key}`,
    provenance: 'tatva_assumption',
    weight: SPATIAL_DEFAULT_WEIGHTS[key],
    needsProfessionalReview: false,
  };
}

function index(pillars: SpatialPillar[], overall = 5): SpatialIndex {
  return {
    schema: 'spatial-index-1',
    overall,
    band: 'workable',
    pillars,
    rooms: [],
    floors: [],
    weights: SPATIAL_DEFAULT_WEIGHTS,
    notes: [],
    uncalibrated: true,
    assessmentWordingAllowed: false,
    modelVersion: 'test',
  };
}

describe('recommendationsForIndex', () => {
  it('ranks non-structural recommendations before structural ones', () => {
    const recs = recommendationsForIndex(
      index([pillar('circulation_access', 3), pillar('functional_zoning', 3)]),
      { includeResolved: false },
    );
    const firstStructural = recs.findIndex((r) => r.kind === 'structural');
    const lastNonStructural = recs.map((r) => r.kind !== 'structural').lastIndexOf(true);
    // Every non-structural comes before every structural.
    expect(firstStructural).toBeGreaterThan(lastNonStructural);
  });

  it('marks structural recommendations as needing professional review and never auto-applies', () => {
    const recs = recommendationsForIndex(index([pillar('circulation_access', 2)]), {
      includeResolved: false,
    });
    const structural = recs.find((r) => r.kind === 'structural')!;
    expect(structural.needsProfessionalReview).toBe(true);
    expect(recs.every((r) => r.autoApply === false)).toBe(true);
  });

  it('gives every recommendation an estimated impact and a feasibility', () => {
    const recs = recommendationsForIndex(index([pillar('light_solar', 3)]), {
      includeResolved: false,
    });
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      expect(r.estimatedImpact).toBeGreaterThan(0);
      expect(['easy', 'moderate', 'professional']).toContain(r.feasibility);
    }
  });
});

describe('rescore (before/after)', () => {
  it('reports the overall delta and per-pillar deltas', () => {
    const before = index([pillar('circulation_access', 4)], 5);
    const after = index([pillar('circulation_access', 7)], 6.2);
    const diff = rescore(before, after);
    expect(diff.overallBefore).toBe(5);
    expect(diff.overallAfter).toBe(6.2);
    expect(diff.overallDelta).toBe(1.2);
    const circ = diff.pillars.find((p) => p.key === 'circulation_access')!;
    expect(circ.delta).toBe(3);
  });

  it('leaves a delta null when a pillar is pending on either side', () => {
    const before = index([pillar('ventilation_comfort', null)]);
    const after = index([pillar('ventilation_comfort', 6)]);
    const diff = rescore(before, after);
    expect(diff.pillars.find((p) => p.key === 'ventilation_comfort')!.delta).toBeNull();
  });
});
