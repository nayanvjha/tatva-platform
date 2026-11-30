import { z } from './zod';
import { type DesignOutputStatus } from './design-status';

/**
 * Scenario 2 W1.01 (AD-S2-10): the five output levels every artefact shows, so a Tatva AI picture
 * is never read as a measured or checked design.
 *
 * The level is always derived here, from the artefact's own record. It is never accepted from a
 * client or from Tatva AI text, and no input can lift a Tatva AI picture above level 1.
 * Level 5 needs a handover record (a later wave), so `outputLevel` never returns it yet.
 */
export const OutputLevel = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
export type OutputLevel = z.infer<typeof OutputLevel>;

/** The words printed on screen, in PNG and PDF footers and on share pages. */
export const OUTPUT_LEVEL_LABELS: Readonly<Record<OutputLevel, string>> = {
  1: 'Level 1: Visual idea only',
  2: 'Level 2: Measured layout',
  3: 'Level 3: Editable model, checked',
  4: 'Level 4: Technical drawing, needs professional review',
  5: 'Level 5: Built and handed over',
};

/** One line on what the level proves and what it does not (the badge explanation). */
export const OUTPUT_LEVEL_HINTS: Readonly<Record<OutputLevel, string>> = {
  1: 'A picture to explore a look. Sizes and safety are not checked. Measure the room and make a plan before you buy or build.',
  2: 'A layout with sizes. Sizes may be estimates and nothing is checked yet.',
  3: 'Tatva checks passed on the model. Not a professional review.',
  4: 'A professional approval is recorded. Check the drawing with them before work starts.',
  5: 'Built on site and handed over.',
};

/** The reasons a read carries beside the level (plain words, shown in the explanation). */
export const OUTPUT_LEVEL_REASONS = {
  madeWithAi: 'Made with Tatva AI',
  visualConcept: 'Pictures only, no design',
  notChecked: 'Not checked',
  estimated: 'Sizes are estimates or not checked',
  checked: 'Tatva checks passed',
  noApproval: 'No professional approval recorded',
  approved: 'Professional approval recorded',
} as const;

/** `home_plan_versions.status` (0039_home_plans.sql). */
export const PlanVersionStatus = z.enum([
  'ai_generated',
  'user_edited',
  'rule_checked',
  'geometry_validated',
  'professionally_reviewed',
  'site_verified',
  'execution_approved',
]);
export type PlanVersionStatus = z.infer<typeof PlanVersionStatus>;

export interface OutputLevelInput {
  /** The artefact is a Tatva AI picture (`made_with_ai`). Always level 1. */
  madeWithAi?: boolean | null;
  /** AI3-02 status of a workspace output. */
  designStatus?: DesignOutputStatus | null;
  /** The plan version status. */
  planStatus?: string | null;
  /** An approvals row exists for this subject (W0.04). Needed for level 4. */
  hasApproval?: boolean | null;
}

export interface OutputLevelResult {
  output_level: OutputLevel;
  output_level_reason: string;
}

const PLAN_LEVEL: Readonly<Record<PlanVersionStatus, 2 | 3 | 4>> = {
  ai_generated: 2,
  user_edited: 2,
  rule_checked: 2,
  geometry_validated: 3,
  professionally_reviewed: 4,
  site_verified: 4,
  execution_approved: 4,
};

const DESIGN_LEVEL: Readonly<Record<DesignOutputStatus, 1 | 2 | 3 | 4>> = {
  visual_concept: 1,
  preliminary_design: 2,
  dimensioned_design: 2,
  auto_checked: 3,
  professionally_reviewed: 4,
  approved_for_production: 4,
};

const result = (level: OutputLevel, reason: string): OutputLevelResult => ({
  output_level: level,
  output_level_reason: reason,
});

/**
 * The one level rule (W1.01):
 * - `made_with_ai`, or a `visual_concept` status: 1, whatever else is said;
 * - preliminary or dimensioned designs, and plan statuses ai_generated, user_edited, rule_checked: 2;
 * - auto_checked, or a geometry_validated plan: 3;
 * - professionally reviewed, approved, site verified or execution approved: 4 only when an
 *   approvals row exists, otherwise 3 with the reason "No professional approval recorded";
 * - missing or unknown input: 1 "Not checked", never higher.
 * When a design status and a plan status are both given, the lower level wins.
 */
export function outputLevel(input: OutputLevelInput): OutputLevelResult {
  if (input.madeWithAi === true) return result(1, OUTPUT_LEVEL_REASONS.madeWithAi);
  const levels: (1 | 2 | 3 | 4)[] = [];
  if (input.designStatus != null) {
    const l = DESIGN_LEVEL[input.designStatus];
    if (l === undefined) return result(1, OUTPUT_LEVEL_REASONS.notChecked);
    levels.push(l);
  }
  if (input.planStatus != null) {
    const parsed = PlanVersionStatus.safeParse(input.planStatus);
    if (!parsed.success) return result(1, OUTPUT_LEVEL_REASONS.notChecked);
    levels.push(PLAN_LEVEL[parsed.data]);
  }
  if (levels.length === 0) return result(1, OUTPUT_LEVEL_REASONS.notChecked);
  const level = Math.min(...levels) as 1 | 2 | 3 | 4;
  if (level === 1) return result(1, OUTPUT_LEVEL_REASONS.visualConcept);
  if (level === 2) return result(2, OUTPUT_LEVEL_REASONS.estimated);
  if (level === 3) return result(3, OUTPUT_LEVEL_REASONS.checked);
  return input.hasApproval === true
    ? result(4, OUTPUT_LEVEL_REASONS.approved)
    : result(3, OUTPUT_LEVEL_REASONS.noApproval);
}

/** The level of a Tatva AI picture: always 1. */
export const AI_PICTURE_LEVEL: OutputLevelResult = result(1, OUTPUT_LEVEL_REASONS.madeWithAi);

/** The two read fields, for `.extend()` on read schemas. Never part of a request body. */
export const OutputLevelFields = {
  output_level: OutputLevel,
  output_level_reason: z.string(),
};

/** "Made with Tatva AI. Level 1: Visual idea only": the footer words of exports. */
export const AI_PICTURE_FOOTER = `Made with Tatva AI. ${OUTPUT_LEVEL_LABELS[1]}`;
