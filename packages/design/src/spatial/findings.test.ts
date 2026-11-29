import type { SpatialIndex, SpatialPillar, SpatialPillarKey } from '@tatva/contracts';
import { SPATIAL_DEFAULT_WEIGHTS } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { selectFindings } from './findings';

/** SI-004: ranked findings from the index, capped, with structural marking and colour-plus-icon. */

function pillar(
  key: SpatialPillarKey,
  value: number | null,
  extra: Partial<SpatialPillar> = {},
): SpatialPillar {
  return {
    key,
    label: key,
    status: value === null ? 'pending' : 'assessed',
    value,
    method: 'measured',
    confidence: 'high',
    reason: `reason for ${key}`,
    provenance: 'tatva_assumption',
    weight: SPATIAL_DEFAULT_WEIGHTS[key],
    needsProfessionalReview: false,
    ...extra,
  };
}

function index(pillars: SpatialPillar[], rooms: SpatialIndex['rooms'] = []): SpatialIndex {
  return {
    schema: 'spatial-index-1',
    overall: 5,
    band: 'workable',
    pillars,
    rooms,
    floors: [],
    weights: SPATIAL_DEFAULT_WEIGHTS,
    notes: [],
    uncalibrated: true,
    assessmentWordingAllowed: false,
    modelVersion: 'test',
  };
}

describe('selectFindings', () => {
  it('ranks by weight x gap and caps at max', () => {
    const idx = index([
      pillar('functional_zoning', 2), // gap 8 x 16 = 128
      pillar('circulation_access', 9), // gap 1 x 14 = 14
      pillar('spatial_proportions', 5), // gap 5 x 10 = 50
      pillar('light_solar', 3, { method: 'estimated' }), // gap 7 x 18 = 126 (environmental)
    ]);
    const findings = selectFindings(idx, { max: 2, includeResolved: false });
    expect(findings.length).toBe(2);
    // The two worst by priority: zoning (128) and light_solar (126).
    expect(findings.map((f) => f.pillar)).toEqual(['functional_zoning', 'light_solar']);
    expect(findings[0]!.priority).toBeGreaterThan(findings[1]!.priority);
  });

  it('marks a critical geometry finding as needing professional review', () => {
    const idx = index([pillar('functional_zoning', 2)]);
    const f = selectFindings(idx, { includeResolved: false })[0]!;
    expect(f.severity).toBe('critical');
    expect(f.colour).toBe('red');
    expect(f.needsProfessionalReview).toBe(true);
    expect(f.icon.length).toBeGreaterThan(0); // colour is not the only signal
  });

  it('shows light and solar as environmental (blue), not a red defect', () => {
    const idx = index([pillar('light_solar', 3, { method: 'estimated' })]);
    const f = selectFindings(idx, { includeResolved: false })[0]!;
    expect(f.severity).toBe('environmental');
    expect(f.colour).toBe('blue');
    expect(f.needsProfessionalReview).toBe(false);
  });

  it('locates a light-and-solar finding on the worst room', () => {
    const idx = index(
      [pillar('light_solar', 3, { method: 'estimated' })],
      [
        {
          roomId: 'r1',
          roomName: 'Bedroom',
          levelId: 'L0',
          hasExteriorWall: true,
          directSunHoursEstimate: 5,
          heatExposure: 'low',
        },
        {
          roomId: 'r2',
          roomName: 'West room',
          levelId: 'L0',
          hasExteriorWall: true,
          directSunHoursEstimate: 2,
          heatExposure: 'high',
        },
      ],
    );
    const f = selectFindings(idx, { includeResolved: false })[0]!;
    expect(f.scope).toBe('room');
    expect(f.roomId).toBe('r2'); // the high-heat room
  });

  it('adds one green well-resolved highlight when a pillar scores very well', () => {
    const idx = index([pillar('circulation_access', 9.2), pillar('spatial_proportions', 6)]);
    const findings = selectFindings(idx, { includeResolved: true, min: 1, max: 1 });
    expect(findings.some((f) => f.severity === 'resolved' && f.colour === 'green')).toBe(true);
  });

  it('ignores pending pillars', () => {
    const idx = index([pillar('ventilation_comfort', null), pillar('spatial_proportions', 4)]);
    const findings = selectFindings(idx, { includeResolved: false });
    expect(findings.every((f) => f.pillar !== 'ventilation_comfort')).toBe(true);
  });
});
