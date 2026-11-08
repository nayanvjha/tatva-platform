import { HomeKind, PlanPriority } from './plan';
import { z } from './zod';

/**
 * DS-042 (D-DS-200 to D-DS-203; proposals, confirm against current code in DS-044 to DS-048): the
 * Design Studio AI capabilities and the placeholder output shapes the fake adapter returns. Later
 * prompts refine each shape. Every shape is `.strict()` and holds no coordinate, size or rotation
 * key: a model never places or sizes anything. A length, facing or budget the person stated is kept
 * only as a quote of their own words (`told`), never converted into a number; the engine and the
 * person decide what it means. Gated by MVP-D-003, OD-02, OD-03 and OD-08; every switch is off.
 */

/** The four Studio capabilities (a subset of `AiCapability`). Never in `AiCapabilityLive`. */
export const PlanAiCapability = z.enum(['plan_brief', 'plan_edit', 'plan_explain', 'plan_render']);
export type PlanAiCapability = z.infer<typeof PlanAiCapability>;

/** The three that run inline in the API (D-DS-202); `plan_render` runs through J-30. */
export const PlanAiInlineCapability = z.enum(['plan_brief', 'plan_edit', 'plan_explain']);
export type PlanAiInlineCapability = z.infer<typeof PlanAiInlineCapability>;

const flags = z.object({ injection_suspected: z.boolean() }).strict();
/** A quote of the person's own words, never a converted value. */
const told = z.string().trim().min(1).max(200).nullable();
const slug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/);

/**
 * `plan_brief` output: a draft of the fields a person can confirm in the brief form. A field the
 * person did not state is null (or empty). Plot size, facing and budget are never filled: if the
 * person stated them, `told` holds their words for the form to show, and the person picks the value.
 */
export const PlanBriefDraftOutput = z
  .object({
    home: HomeKind.nullable(),
    bedrooms: z.number().int().min(1).max(4).nullable(),
    bathrooms: z.number().int().min(1).max(4).nullable(),
    kitchen: z.enum(['closed', 'open']).nullable(),
    extras: z.array(z.enum(['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'])).max(6),
    priorities: z.array(PlanPriority).max(6),
    vastu: z.boolean().nullable(),
    told: z.object({ plot: told, facing: told, budget: told }).strict(),
    /** Questions back to the person, plain words, no measurement. */
    questions: z.array(z.string().trim().min(1).max(160)).max(4),
    flags,
  })
  .strict();
export type PlanBriefDraftOutput = z.infer<typeof PlanBriefDraftOutput>;

/** One named engine tool a later prompt (DS-045) may run; arguments are ids, words and counts. */
export const PlanEditToolCall = z
  .object({
    name: slug,
    args: z.record(slug, z.union([z.string().max(200), z.number().int(), z.boolean()])),
  })
  .strict();
export type PlanEditToolCall = z.infer<typeof PlanEditToolCall>;

/** `plan_edit` output: one assistant step, a short reply and the tools to ask the engine for. */
export const PlanEditStepOutput = z
  .object({
    reply: z.string().trim().min(1).max(400),
    tools: z.array(PlanEditToolCall).max(8),
    flags,
  })
  .strict();
export type PlanEditStepOutput = z.infer<typeof PlanEditStepOutput>;

/** `plan_explain` output: plain-words explanations of findings, each citing a rule id it was given. */
export const PlanExplanationOutput = z
  .object({
    explanations: z
      .array(
        z
          .object({
            rule_id: z.string().min(1).max(80),
            text: z.string().trim().min(1).max(400),
          })
          .strict(),
      )
      .max(20),
    flags,
  })
  .strict();
export type PlanExplanationOutput = z.infer<typeof PlanExplanationOutput>;

/** Why a Studio capability is on or off for this member, in the gateway's refusal order. */
export const PlanAiStatusReason = z.enum([
  'on',
  'feature_off',
  'capability_off',
  'paused',
  'no_adapter',
  'consent_required',
]);
export type PlanAiStatusReason = z.infer<typeof PlanAiStatusReason>;

/** `GET /api/v1/plans/ai/status`: every Studio capability with its state. */
export const PlanAiStatus = z
  .object({
    capabilities: z
      .object({
        plan_brief: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_edit: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_explain: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_render: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
      })
      .strict(),
  })
  .strict();
export type PlanAiStatus = z.infer<typeof PlanAiStatus>;

/** JSON schemas stored in `ai_prompts.schema` for the three `p1` rows (seed 034; a test keeps them equal). */
export const PLAN_BRIEF_DRAFT_JSON_SCHEMA = z.toJSONSchema(PlanBriefDraftOutput);
export const PLAN_EDIT_STEP_JSON_SCHEMA = z.toJSONSchema(PlanEditStepOutput);
export const PLAN_EXPLANATION_JSON_SCHEMA = z.toJSONSchema(PlanExplanationOutput);
