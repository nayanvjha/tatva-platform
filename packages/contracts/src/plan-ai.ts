import { BudgetBand, Facing, HomeKind, PlanBrief, PlanExtra, PlanPriority } from './plan';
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
 * DS-042 `p1` placeholder, kept only because seed 034's inactive `p1` prompt row stores its JSON
 * schema (a test keeps them equal). Superseded by `PlanBriefDraft` (DS-044, D-DS-230); no code reads
 * a model output with it.
 *
 * `plan_brief` output (p1): a draft of the fields a person can confirm in the brief form. A field the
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

// ---------------------------------------------------------------------------------------------
// DS-044 brief section (D-DS-230 to D-DS-233; proposals). DS-045 owns the edit section below.

/** The brief fields a reader can fill, in the order the wizard shows them. */
export const PlanBriefField = z.enum([
  'home',
  'plot',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'extras',
  'priorities',
  'vastu',
  'budget',
]);
export type PlanBriefField = z.infer<typeof PlanBriefField>;

/** A quote of the person's own words: a substring of what they typed, at most 120 characters. */
export const PlanBriefQuote = z.string().trim().min(1).max(120);

const quoted = <T extends z.ZodType>(value: T) =>
  z.object({ value: value.nullable(), quote: PlanBriefQuote.nullable() }).strict();

/**
 * The plot as the person wrote it: two numbers and a unit, with the quote. Unit conversion to
 * millimetres is done by engine code (`mergeBriefDraft`), never by the model. Wide bounds here so a
 * size outside the brief's range reaches the merge, which drops it and asks.
 */
export const PlanBriefDraftPlot = z
  .object({
    width: z.number().positive().max(100_000),
    depth: z.number().positive().max(100_000),
    unit: z.enum(['ft', 'm', 'yd']),
    quote: PlanBriefQuote,
  })
  .strict();
export type PlanBriefDraftPlot = z.infer<typeof PlanBriefDraftPlot>;

/** One short question back to the person about one field (plain words, no measurement). */
export const PlanBriefQuestion = z
  .object({ field: PlanBriefField, text: z.string().trim().min(1).max(140) })
  .strict();
export type PlanBriefQuestion = z.infer<typeof PlanBriefQuestion>;

export const PlanBriefLanguage = z.enum(['en', 'hi', 'hinglish', 'other']);
export type PlanBriefLanguage = z.infer<typeof PlanBriefLanguage>;

/**
 * `plan_brief` output (`p2`, DS-044): every brief field as `{ value, quote }`, where `quote` is the
 * person's own words that state it. A field with no quote is not from their words and the engine
 * keeps its form value. Extras and priorities carry one quote per item. Counts take 0 to 20 so an
 * out-of-range count reaches the merge, which drops it and asks. `.strict()`, no coordinate key.
 */
export const PlanBriefDraft = z
  .object({
    home: quoted(HomeKind),
    plot: PlanBriefDraftPlot.nullable(),
    facing: quoted(Facing),
    bedrooms: quoted(z.number().int().min(0).max(20)),
    bathrooms: quoted(z.number().int().min(0).max(20)),
    kitchen: quoted(z.enum(['closed', 'open'])),
    extras: z.array(z.object({ value: PlanExtra, quote: PlanBriefQuote }).strict()).max(6),
    priorities: z.array(z.object({ value: PlanPriority, quote: PlanBriefQuote }).strict()).max(6),
    vastu: quoted(z.boolean()),
    budget: quoted(BudgetBand),
    questions: z.array(PlanBriefQuestion).max(5),
    language: PlanBriefLanguage,
    flags,
  })
  .strict();
export type PlanBriefDraft = z.infer<typeof PlanBriefDraft>;

/** `POST /api/v1/plans/brief/read` body: the person's words, 1 to 2,000 characters after trim. */
export const PlanBriefReadRequest = z
  .object({ text: z.string().trim().min(1).max(2_000) })
  .strict();
export type PlanBriefReadRequest = z.infer<typeof PlanBriefReadRequest>;

/** Why the fixed reader answered instead of the model (D-DS-232). */
export const PlanBriefFallbackReason = z.enum([
  'ai_off',
  'consent_required',
  'limit_reached',
  'model_failed',
]);
export type PlanBriefFallbackReason = z.infer<typeof PlanBriefFallbackReason>;

/**
 * The read result (D-DS-233). `brief` is the form's starting brief with only the fields in
 * `from_words` changed; `needs` lists the fields the person must still give (plot, facing and
 * budget are never filled without a quote). Never a plan: the read route holds no geometry.
 */
export const PlanBriefReadResult = z
  .object({
    reader: z.enum(['model', 'grammar']),
    brief: PlanBrief,
    from_words: z.partialRecord(PlanBriefField, PlanBriefQuote),
    needs: z.array(PlanBriefField).max(10),
    questions: z.array(PlanBriefQuestion).max(5),
    language: PlanBriefLanguage,
    understood: z.array(z.string().max(200)).max(40).optional(),
    ignored: z.array(z.string().max(60)).max(40).optional(),
    run_id: z.uuid().optional(),
    fallback_reason: PlanBriefFallbackReason.optional(),
    /** With `limit_reached`: when AI reading resumes for this person. */
    paused_until: z.iso.datetime({ offset: false }).optional(),
  })
  .strict();
export type PlanBriefReadResult = z.infer<typeof PlanBriefReadResult>;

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
/** DS-044: the `p2` row's schema (seed 035; a test keeps them equal). */
export const PLAN_BRIEF_DRAFT_P2_JSON_SCHEMA = z.toJSONSchema(PlanBriefDraft);
export const PLAN_EDIT_STEP_JSON_SCHEMA = z.toJSONSchema(PlanEditStepOutput);
export const PLAN_EXPLANATION_JSON_SCHEMA = z.toJSONSchema(PlanExplanationOutput);
