import type { SpatialSnapshotReport } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { renderSpatialSnapshotPdf } from './snapshot';

/** SI-006: the Snapshot PDF renderer is pure and returns valid PDF bytes from a report. */

const report: SpatialSnapshotReport = {
  schema: 'spatial-snapshot-1',
  planTitle: 'Test plan',
  generatedAt: '2026-11-23T00:00:00.000Z',
  overall: 6.4,
  band: 'workable',
  pillars: [
    {
      key: 'light_solar',
      label: 'Light and solar',
      status: 'assessed',
      value: 7.2,
      method: 'estimated',
      confidence: 'medium',
      reason: 'Most rooms with an outside wall get a few hours of direct sun.',
      provenance: 'tatva_assumption',
      weight: 18,
      needsProfessionalReview: false,
    },
  ],
  pendingPillars: ['furniture_storage'],
  findings: [
    {
      id: 'finding-light_solar',
      pillar: 'light_solar',
      severity: 'improvement',
      colour: 'amber',
      icon: 'wrench',
      scope: 'plan',
      roomId: null,
      roomName: null,
      levelId: null,
      statement: 'Light and solar: room to improve.',
      method: 'estimated',
      confidence: 'medium',
      reason: 'Few rooms get much direct sun.',
      needsProfessionalReview: false,
      priority: 50,
    },
  ],
  correction: {
    id: 'rec-light_solar-0',
    findingId: 'finding-light_solar',
    pillar: 'light_solar',
    kind: 'layout',
    feasibility: 'moderate',
    title: 'Swap the study and the store',
    detail: 'Move the room that needs light to the sunnier side.',
    estimatedImpact: 1.2,
    needsProfessionalReview: false,
    autoApply: false,
    rank: 1,
  },
  rescore: null,
  professionalReviewNeeded: false,
  limitationsNote:
    'This is an estimate from the plan, not a professional assessment or a site survey.',
  uncalibrated: true,
  assessmentWordingAllowed: false,
};

describe('renderSpatialSnapshotPdf (SI-006)', () => {
  it('returns a non-empty PDF document', async () => {
    const bytes = await renderSpatialSnapshotPdf(report);
    expect(bytes.byteLength).toBeGreaterThan(500);
    // PDF files start with the "%PDF-" magic header.
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('renders a report with no overall (nothing assessed) without throwing', async () => {
    const empty: SpatialSnapshotReport = {
      ...report,
      overall: null,
      band: null,
      pillars: [],
      findings: [],
      correction: null,
    };
    const bytes = await renderSpatialSnapshotPdf(empty);
    expect(bytes.byteLength).toBeGreaterThan(500);
  });
});
