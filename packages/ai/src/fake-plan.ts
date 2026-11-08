import { createHash } from 'node:crypto';
import type {
  ImageConcept,
  ImageEditRequest,
  PlanBriefDraftOutput,
  PlanEditStepOutput,
  PlanExplanationOutput,
} from '@tatva/contracts';
import { solidPng } from './png';

/**
 * DS-042 (D-DS-200 to D-DS-203): deterministic fake behaviour for the four Design Studio
 * capabilities. Outputs depend only on the input, so the same input gives the same output. The
 * fake never fills plot size, facing or budget, never writes a coordinate or a size, and cites only
 * rule ids it was given. Every Studio switch is off (MVP-D-003; OD-02, OD-03, OD-08 open).
 */

/**
 * The fixed phrase that makes the brief fake fill its sample fields (home, bedrooms, bathrooms,
 * kitchen). Without it every field is null or empty. Plot size, facing and budget stay null even
 * with it: the fake never states them, so an evaluation can prove the path keeps them unset.
 */
export const FAKE_PLAN_BRIEF_MARKER = '[[fake:plan-brief]]';

/** Makes the render fake drift away from its input image (for DS-048's consistency check tests). */
export const FAKE_PLAN_DRIFT_MARKER = '[[fake:drift]]';

/** The fixed reply of the edit fake (no tools: DS-045 decides how tools are called). */
export const FAKE_PLAN_EDIT_REPLY =
  'I cannot change the plan yet. Use the editor tools, or say what you would like and I will note it.';

const NO_FLAGS = { injection_suspected: false } as const;

export function fakePlanBriefDraft(text: string): PlanBriefDraftOutput {
  const sample = text.includes(FAKE_PLAN_BRIEF_MARKER);
  return {
    home: sample ? 'independent_house' : null,
    bedrooms: sample ? 3 : null,
    bathrooms: sample ? 2 : null,
    kitchen: sample ? 'closed' : null,
    extras: [],
    priorities: [],
    vastu: null,
    told: { plot: null, facing: null, budget: null },
    questions: sample ? [] : ['Which kind of home is it, an apartment or an independent house?'],
    flags: { ...NO_FLAGS },
  };
}

export function fakePlanEditStep(_text: string): PlanEditStepOutput {
  return { reply: FAKE_PLAN_EDIT_REPLY, tools: [], flags: { ...NO_FLAGS } };
}

/** Rule ids the caller lists on a line `Rules: a, b, c` in the user text (the explain request format). */
export function planRuleIdsFromText(text: string): string[] {
  const line = /^Rules:[ \t]*(.*)$/m.exec(text)?.[1] ?? '';
  return [
    ...new Set(
      line
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[a-z][a-z0-9_.-]{0,79}$/.test(s)),
    ),
  ].slice(0, 20);
}

export function fakePlanExplanation(ruleIds: readonly string[]): PlanExplanationOutput {
  return {
    explanations: ruleIds.slice(0, 20).map((rule_id) => ({
      rule_id,
      text: `The plan checker raised ${rule_id}. Open the finding to see what it refers to.`,
    })),
    flags: { ...NO_FLAGS },
  };
}

/**
 * Render concepts on the fake (D-DS-203). An adapter receives only a signed URL for each input,
 * never the bytes, and the fake makes no network call, so it cannot recolour the pixels. Instead
 * each concept keeps the first input's aspect ratio (long edge 320) and takes its colour from that
 * input's sha256, so the same input image gives the same concepts whatever the instruction. With
 * `[[fake:drift]]` in the instruction the colour comes from the instruction instead (a drifted
 * render, for consistency-check tests).
 */
export function fakePlanRenderConcepts(req: ImageEditRequest): ImageConcept[] {
  const first = req.images[0]!;
  const long = 320;
  const scale = long / Math.max(first.width, first.height);
  const width = Math.max(1, Math.round(first.width * scale));
  const height = Math.max(1, Math.round(first.height * scale));
  const drift = req.instruction.includes(FAKE_PLAN_DRIFT_MARKER);
  const seed = createHash('sha256')
    .update(drift ? `drift:${req.instruction}` : `input:${first.sha256}`)
    .digest();
  return Array.from({ length: req.concepts }, (_, i) => ({
    bytes: solidPng(width, height, [seed[i % 32]!, seed[(i + 7) % 32]!, seed[(i + 13) % 32]!]),
    mime: 'image/png' as const,
    width,
    height,
  }));
}
