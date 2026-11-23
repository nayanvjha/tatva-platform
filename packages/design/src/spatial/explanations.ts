/**
 * SI-008: the assistive-AI guardrails. The deterministic engine decides every score, dimension and
 * verdict; the model only phrases them in plain language and may propose candidate corrections that
 * the engine then validates. This module enforces that boundary: a merged explanation never changes
 * a computed number, a model's claimed number is discarded in favour of the engine's, and a model's
 * candidate suggestion is shown only when it matches a deterministic, validated recommendation.
 *
 * All real model calls go through the `packages/ai` gateway with the India region guard
 * (`dataLeavesIndia`); `assertDataStaysInIndia` takes that predicate so this module stays free of
 * the AI package while still enforcing the rule. Pure and deterministic.
 */

import type { SpatialFinding, SpatialRecommendation } from '@tatva/contracts';

/** The fixed instruction for the model: phrase the engine's findings, never set a number. */
export const SPATIAL_EXPLAIN_SYSTEM =
  'You rewrite the given findings in warm, plain language for a homeowner. You must not invent, ' +
  'change or add any number, score, severity or verdict. Use only the facts given. If you are ' +
  'unsure, say less, never more.';

/** The text-only input sent to the model: the engine's numbers are fixed and labelled. */
export interface SpatialExplainInput {
  system: string;
  findings: {
    id: string;
    pillar: string;
    severity: string;
    statement: string;
    reason: string;
  }[];
}

export function buildSpatialExplainInput(findings: readonly SpatialFinding[]): SpatialExplainInput {
  return {
    system: SPATIAL_EXPLAIN_SYSTEM,
    findings: findings.map((f) => ({
      id: f.id,
      pillar: f.pillar,
      severity: f.severity,
      statement: f.statement,
      reason: f.reason,
    })),
  };
}

/** A finding with the model's plain-language phrasing attached. The numbers are the engine's. */
export interface ExplainedFinding extends SpatialFinding {
  plainExplanation: string;
}

/**
 * Attach a model's plain-language text to a finding WITHOUT changing any engine number. Whatever the
 * model returns is treated as prose only: the severity, pillar, location and review flag stay
 * exactly as the engine set them.
 */
export function mergeExplanation(finding: SpatialFinding, modelText: string): ExplainedFinding {
  return { ...finding, plainExplanation: sanitiseText(modelText) };
}

/**
 * The guardrail: the engine's number always wins. Given the engine value and whatever a model
 * claimed, this returns the engine value. A test proves the model can never override it.
 */
export function enforceEngineNumber(engineValue: number, _modelClaimedValue: unknown): number {
  return engineValue;
}

/**
 * A model may propose candidate corrections, but one is shown only when it matches a deterministic,
 * engine-validated recommendation (by id). The engine's recommendation, not the model's text, is
 * what is shown.
 */
export function acceptCandidateSuggestion(
  modelSuggestionId: string,
  validated: readonly SpatialRecommendation[],
): SpatialRecommendation | null {
  return validated.find((r) => r.id === modelSuggestionId) ?? null;
}

/**
 * Enforce the India region guard before any model call. `dataLeavesIndia` is injected (from
 * `@tatva/ai`) so this module does not depend on the AI package. Throws when the region is outside
 * India.
 */
export function assertDataStaysInIndia(
  region: string,
  dataLeavesIndia: (region: string) => boolean,
): void {
  if (dataLeavesIndia(region))
    throw new Error(`Spatial explanations must stay in India; region "${region}" does not.`);
}

/** Trim the model's text and drop control characters; prose only, never markup or code. */
function sanitiseText(text: string): string {
  const noControl = Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : ch;
  }).join('');
  return noControl.replace(/\s+/g, ' ').trim().slice(0, 600);
}
