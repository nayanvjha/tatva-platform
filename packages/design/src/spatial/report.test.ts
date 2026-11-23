import type { SpatialIndex, SpatialPillar, SpatialPillarKey } from '@tatva/contracts';
import { SPATIAL_DEFAULT_WEIGHTS, SpatialSnapshotReport } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { assembleSnapshotReport } from './report';

function pillar(key: SpatialPillarKey, value: number | null): SpatialPillar {
  return {
    key,
    label: key,
    status: value === null ? 'pending' : 'assessed',
    value,
    method: key === 'light_solar' ? 'estimated' : 'measured',
    confidence: 'high',
    reason: `reason ${key}`,
    provenance: 'tatva_assumption',
    weight: SPATIAL_DEFAULT_WEIGHTS[key],
    needsProfessionalReview: false,
  };
}

const index: SpatialIndex = {
  schema: 'spatial-index-1',
  overall: 5.2,
  band: 'workable',
  pillars: [
    pillar('circulation_access', 3),
    pillar('light_solar', 4),
    pillar('ventilation_comfort', null),
  ],
  rooms: [],
  floors: [],
  weights: SPATIAL_DEFAULT_WEIGHTS,
  notes: [],
  uncalibrated: true,
  assessmentWordingAllowed: false,
  modelVersion: 'test',
};

describe('assembleSnapshotReport', () => {
  const report = assembleSnapshotReport(index, {
    planTitle: 'My home',
    generatedAt: '2026-11-23T00:00:00.000Z',
  });

  it('is a valid snapshot report, uncalibrated and never an assessment', () => {
    expect(SpatialSnapshotReport.safeParse(report).success).toBe(true);
    expect(report.uncalibrated).toBe(true);
    expect(report.assessmentWordingAllowed).toBe(false);
  });

  it('carries the overall, band, findings and one non-structural correction', () => {
    expect(report.overall).toBe(5.2);
    expect(report.band).toBe('workable');
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.correction).not.toBeNull();
    expect(report.correction!.kind).not.toBe('structural');
  });

  it('lists pending pillars, never faking them', () => {
    expect(report.pendingPillars).toContain('ventilation_comfort');
    expect(report.pillars.every((p) => p.status === 'assessed')).toBe(true);
  });

  it('always carries the honest limitations note', () => {
    expect(report.limitationsNote).toContain('not a professional assessment');
    expect(report.limitationsNote).toContain('modelled, not measured');
  });

  it('is deterministic (same inputs, same report)', () => {
    const again = assembleSnapshotReport(index, {
      planTitle: 'My home',
      generatedAt: '2026-11-23T00:00:00.000Z',
    });
    expect(again).toEqual(report);
  });
});
