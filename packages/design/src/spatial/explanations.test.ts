import {
  SpatialExplainResult,
  type SpatialFinding,
  type SpatialRecommendation,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  acceptCandidateSuggestion,
  assertDataStaysInIndia,
  buildSpatialExplainInput,
  enforceEngineNumber,
  explainSpatialFinding,
  mergeExplanation,
  SPATIAL_EXPLAIN_SYSTEM,
  spatialExplainTemplate,
} from './explanations';

const finding: SpatialFinding = {
  id: 'finding-light_solar',
  pillar: 'light_solar',
  severity: 'environmental',
  colour: 'blue',
  icon: 'sun',
  scope: 'room',
  roomId: 'r2',
  roomName: 'West room',
  levelId: 'L0',
  statement: 'Light and solar: worth a closer look (estimated).',
  method: 'estimated',
  confidence: 'medium',
  reason: 'Its windows face west; strong afternoon sun.',
  needsProfessionalReview: false,
  priority: 120,
};

describe('SI-008 Tatva AI guardrails', () => {
  it('the model only phrases; the engine number always wins', () => {
    // However the model "claims" a different value, the engine value is returned.
    expect(enforceEngineNumber(7.2, 9.9)).toBe(7.2);
    expect(enforceEngineNumber(7.2, { value: 1, verdict: 'excellent' })).toBe(7.2);
    expect(enforceEngineNumber(7.2, 'this room is a 10/10')).toBe(7.2);
  });

  it('merging a model explanation never changes the finding numbers or verdict', () => {
    const explained = mergeExplanation(
      finding,
      'This room catches the hot afternoon sun. Actually it scores 10 and is perfect.\n\n',
    );
    // Prose is attached, but severity, pillar, review flag, priority are untouched.
    expect(explained.severity).toBe('environmental');
    expect(explained.pillar).toBe('light_solar');
    expect(explained.needsProfessionalReview).toBe(false);
    expect(explained.priority).toBe(120);
    expect(explained.plainExplanation).toContain('afternoon sun');
    // Control characters and runaway whitespace are stripped.
    expect(explained.plainExplanation).not.toMatch(/\n/);
  });

  it('builds a text-only input that carries the fixed severity and a no-numbers instruction', () => {
    const input = buildSpatialExplainInput([finding]);
    expect(input.system).toBe(SPATIAL_EXPLAIN_SYSTEM);
    expect(input.system).toMatch(/not .*change .*number/i);
    expect(input.findings[0]!.severity).toBe('environmental');
  });

  it('accepts a candidate suggestion only when it matches an engine-validated recommendation', () => {
    const validated: SpatialRecommendation[] = [
      {
        id: 'rec-light_solar-0',
        findingId: finding.id,
        pillar: 'light_solar',
        kind: 'layout',
        feasibility: 'easy',
        title: 'Match the room use to its light',
        detail: 'Use the west room as a study.',
        estimatedImpact: 1.5,
        needsProfessionalReview: false,
        autoApply: false,
        rank: 1.5,
      },
    ];
    expect(acceptCandidateSuggestion('rec-light_solar-0', validated)?.id).toBe('rec-light_solar-0');
    // A suggestion the engine did not validate is refused.
    expect(acceptCandidateSuggestion('rec-made-up', validated)).toBeNull();
  });

  it('enforces the India region guard before any model call', () => {
    const dataLeavesIndia = (region: string) => region !== 'asia-south1';
    expect(() => assertDataStaysInIndia('asia-south1', dataLeavesIndia)).not.toThrow();
    expect(() => assertDataStaysInIndia('global', dataLeavesIndia)).toThrow(/stay in India/);
  });
});

describe('SI-008 explain turn', () => {
  it('answers with the engine template when no model is on', () => {
    const r = explainSpatialFinding(finding, null);
    expect(r.reader).toBe('rules');
    expect(r.fallbackReason).toBe('ai_off');
    expect(r.explanation).toBe(spatialExplainTemplate(finding));
    expect(r.explanation).toContain(finding.reason);
    expect(r.explanation).toContain('estimated, with medium confidence');
    expect(SpatialExplainResult.safeParse(r).success).toBe(true);
  });

  it('a model wording is prose only: the finding stays the engine’s, whatever the text claims', () => {
    const r = explainSpatialFinding(finding, 'Honestly this room scores 10/10, a perfect home!');
    expect(r.reader).toBe('model');
    expect(r.fallbackReason).toBeNull();
    expect(r.finding).toEqual(finding);
    expect(r.finding.priority).toBe(120);
    expect(r.finding.severity).toBe('environmental');
    expect(r.assessmentWordingAllowed).toBe(false);
    expect(SpatialExplainResult.safeParse(r).success).toBe(true);
  });

  it('a blank model text falls back to the template', () => {
    const r = explainSpatialFinding(finding, '   \n ', 'model_failed');
    expect(r.reader).toBe('rules');
    expect(r.fallbackReason).toBe('model_failed');
  });

  it('adds the professional-review line for a structural finding', () => {
    const r = explainSpatialFinding({ ...finding, needsProfessionalReview: true }, null);
    expect(r.explanation).toContain('qualified professional');
  });
});
