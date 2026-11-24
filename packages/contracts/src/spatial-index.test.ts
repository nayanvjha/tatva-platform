import { describe, expect, it } from 'vitest';
import {
  SPATIAL_BAND_THRESHOLDS,
  SPATIAL_CALIBRATION_DEFAULT,
  SPATIAL_DEFAULT_WEIGHTS,
  SpatialIndex,
  SpatialPillarKey,
  SpatialWeightsSetting,
  calibrationAllowsAssessment,
  spatialBandFor,
} from './spatial-index';

describe('spatial index contract', () => {
  it('default weights sum to 100 and cover every pillar', () => {
    const keys = Object.keys(SPATIAL_DEFAULT_WEIGHTS);
    expect(new Set(keys)).toEqual(new Set(SpatialPillarKey.options));
    expect(Object.values(SPATIAL_DEFAULT_WEIGHTS).reduce((s, v) => s + v, 0)).toBe(100);
  });

  it('bands follow the thresholds, highest first', () => {
    expect(spatialBandFor(9)).toBe('exceptional');
    expect(spatialBandFor(8.5)).toBe('exceptional');
    expect(spatialBandFor(7.2)).toBe('strong');
    expect(spatialBandFor(5)).toBe('workable');
    expect(spatialBandFor(3.1)).toBe('compromised');
    expect(spatialBandFor(1)).toBe('structurally_limited');
    expect(spatialBandFor(0)).toBe('structurally_limited');
    // thresholds are sorted descending
    const mins = SPATIAL_BAND_THRESHOLDS.map((t) => t.min);
    expect([...mins].sort((a, b) => b - a)).toEqual(mins);
  });

  it('parses a well-formed index and rejects an assessment claim', () => {
    const ok = SpatialIndex.safeParse({
      schema: 'spatial-index-1',
      overall: 6.4,
      band: 'workable',
      pillars: [
        {
          key: 'light_solar',
          label: 'Light and solar',
          status: 'assessed',
          value: 7,
          method: 'estimated',
          confidence: 'medium',
          reason: 'Most rooms get a few hours of direct sun.',
          provenance: 'tatva_assumption',
          weight: 18,
          needsProfessionalReview: false,
        },
      ],
      rooms: [],
      floors: [],
      weights: { light_solar: 18 },
      notes: [],
      uncalibrated: true,
      assessmentWordingAllowed: false,
      modelVersion: 'si-002-index-1',
    });
    expect(ok.success).toBe(true);
    // assessmentWordingAllowed must be the literal false in this phase.
    const bad = SpatialIndex.safeParse({
      ...(ok.success ? ok.data : {}),
      assessmentWordingAllowed: true,
    });
    expect(bad.success).toBe(false);
  });

  it('the weights setting accepts a partial record', () => {
    expect(
      SpatialWeightsSetting.safeParse({ weights: { light_solar: 20, vastu: 0 } }).success,
    ).toBe(true);
  });

  it('assessment wording needs both calibration and founder sign-off (SI-008)', () => {
    expect(calibrationAllowsAssessment(SPATIAL_CALIBRATION_DEFAULT)).toBe(false);
    expect(calibrationAllowsAssessment({ ...SPATIAL_CALIBRATION_DEFAULT, calibrated: true })).toBe(
      false,
    );
    expect(
      calibrationAllowsAssessment({
        ...SPATIAL_CALIBRATION_DEFAULT,
        calibrated: true,
        founderApproved: true,
        architectCount: 5,
        agreement: 0.8,
      }),
    ).toBe(true);
  });
});
