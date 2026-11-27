import { AI_RULE_NEXT_STATUS, AiRuleBasis, AiRuleSourceKind, AiRuleStatus } from './ai-rules';
import { z } from './zod';

/**
 * AI3-04 (TATVA-DOCS/43-TATVA-AI-3): the Tatva knowledge engine. Structured, sourced design
 * knowledge (`knowledge_items`, migration 0089, seed 094) that AI workflows retrieve by full-text
 * search with small filter boosts.
 *
 * * The body is Tatva wording only (never copied standard text).
 * * `basis` says how sure a row is (the rulebook's five words); seed rows are `assumption`.
 * * Review reuses the rulebook order (`AI_RULE_NEXT_STATUS`): draft, tested, approved, active,
 *   retired, one step at a time, one active version per (kind, key, region). There is no stored
 *   test table: `tested` means the content check below passes and a staff member read it.
 * * pgvector is not used. Trigger to add it: a retrieval eval over the knowledge (or catalogue)
 *   shows full-text search missing items a member's words should find.
 */

export const KnowledgeKind = z.enum([
  'material',
  'palette',
  'style',
  'lighting',
  'ceiling',
  'wall',
  'furniture_size',
  'principle',
]);
export type KnowledgeKind = z.infer<typeof KnowledgeKind>;

export const KnowledgeBasis = AiRuleBasis;
export type KnowledgeBasis = z.infer<typeof KnowledgeBasis>;

export const KnowledgeStatus = AiRuleStatus;
export type KnowledgeStatus = z.infer<typeof KnowledgeStatus>;

export const KnowledgeSourceKind = AiRuleSourceKind;
export type KnowledgeSourceKind = z.infer<typeof KnowledgeSourceKind>;

/** The qualitative budget band of the design knowledge (D-T2-02): no rupee figures. */
export const KnowledgeBudgetBand = z.enum(['economy', 'mid', 'premium']);
export type KnowledgeBudgetBand = z.infer<typeof KnowledgeBudgetBand>;

/** A key such as `oak`, `role.main` or `style.japandi`: lower case, digits, `.`, `_` and `-`. */
export const KnowledgeKey = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+([._-][a-z0-9]+)*$/);
export type KnowledgeKey = z.infer<typeof KnowledgeKey>;

/** `IN`, `IN-HR` and so on; null means general. */
export const KnowledgeRegion = z
  .string()
  .regex(/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/)
  .max(10);
export type KnowledgeRegion = z.infer<typeof KnowledgeRegion>;

const Tag = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9]+([_-][a-z0-9]+)*$/);
const Tags = z.array(Tag).max(24);

/** Wording a knowledge body must not carry: standard text, money, em dashes. */
const STANDARD_TEXT_RE = /\b(BIS|IS\s?:?\s?\d{3,5}|NBC\s?\d{4}|SP\s?7)\b/;
const MONEY_TEXT_RE = /(₹|\bRs\.?\s?\d|\bINR\b|\brupees?\b|\blakhs?\b|\bcrores?\b)/i;

export type KnowledgeContentProblem = 'standard_text' | 'money' | 'em_dash' | 'empty';

/** Why a title or body is refused, or null (pure; the seed test and the API both use it). */
export function knowledgeContentProblem(text: string): KnowledgeContentProblem | null {
  if (!text.trim()) return 'empty';
  if (text.includes('\u2014')) return 'em_dash';
  if (STANDARD_TEXT_RE.test(text)) return 'standard_text';
  if (MONEY_TEXT_RE.test(text)) return 'money';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Review order (pure)

export type KnowledgeTransitionProblem = 'not_next_step' | 'needs_reviewer' | 'content';

export interface KnowledgeTransitionInput {
  from: KnowledgeStatus;
  to: KnowledgeStatus;
  /** The staff member approving (required to reach `approved`). */
  reviewedBy: string | null;
  title: string;
  body: string;
}

/**
 * Why a status change is refused, or null when it is allowed. One step at a time (the rulebook
 * order); reaching `tested` or `approved` needs a title and body that pass the content check;
 * reaching `approved` needs a named staff reviewer.
 */
export function knowledgeTransitionProblem(
  i: KnowledgeTransitionInput,
): KnowledgeTransitionProblem | null {
  if (AI_RULE_NEXT_STATUS[i.from] !== i.to) return 'not_next_step';
  if (i.to === 'tested' || i.to === 'approved') {
    if (knowledgeContentProblem(i.title) || knowledgeContentProblem(i.body)) return 'content';
  }
  if (i.to === 'approved' && !i.reviewedBy) return 'needs_reviewer';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Retrieval (internal to AI workflows and staff)

export const KnowledgeSearchQuery = z
  .object({
    text: z.string().max(300).default(''),
    kind: KnowledgeKind.optional(),
    room_type: Tag.optional(),
    style: Tag.optional(),
    materials: z.array(Tag).max(8).optional(),
    budget_band: KnowledgeBudgetBand.optional(),
    region: KnowledgeRegion.optional(),
    limit: z.coerce.number().int().min(1).max(20).default(8),
  })
  .strict();
export type KnowledgeSearchQuery = z.input<typeof KnowledgeSearchQuery>;

/** One retrieved item: enough for a prompt block and a citation (`kind/key@vN`). */
export const KnowledgeItem = z
  .object({
    id: z.uuid(),
    kind: KnowledgeKind,
    key: KnowledgeKey,
    region: KnowledgeRegion.nullable(),
    version: z.number().int().min(1),
    title: z.string(),
    body: z.string(),
    value: z.record(z.string(), z.unknown()),
    basis: KnowledgeBasis,
    source_id: z.string().nullable(),
    tags: z.array(z.string()),
    room_types: z.array(z.string()),
    styles: z.array(z.string()),
    materials: z.array(z.string()),
    budget_band: KnowledgeBudgetBand.nullable(),
  })
  .strict();
export type KnowledgeItem = z.infer<typeof KnowledgeItem>;

export const KnowledgeSearchHit = KnowledgeItem.extend({ score: z.number() }).strict();
export type KnowledgeSearchHit = z.infer<typeof KnowledgeSearchHit>;

export const KnowledgeSearchResult = z.object({ data: z.array(KnowledgeSearchHit) }).strict();
export type KnowledgeSearchResult = z.infer<typeof KnowledgeSearchResult>;

// ---------------------------------------------------------------------------------------------
// Staff console: `/admin/ai/knowledge`

const isoInstant = z.iso.datetime({ offset: false });

export const AdminKnowledgeRow = KnowledgeItem.extend({
  status: KnowledgeStatus,
  source_kind: KnowledgeSourceKind,
  reviewed_by: z.uuid().nullable(),
  reviewed_at: isoInstant.nullable(),
  updated_at: isoInstant,
}).strict();
export type AdminKnowledgeRow = z.infer<typeof AdminKnowledgeRow>;

export const AdminKnowledgeList = z.object({ data: z.array(AdminKnowledgeRow) }).strict();
export type AdminKnowledgeList = z.infer<typeof AdminKnowledgeList>;

/** `GET /admin/ai/knowledge`: latest version per item unless a status is chosen. */
export const AdminKnowledgeQuery = z
  .object({
    kind: KnowledgeKind.optional(),
    status: KnowledgeStatus.optional(),
    key: KnowledgeKey.optional(),
  })
  .strict();
export type AdminKnowledgeQuery = z.infer<typeof AdminKnowledgeQuery>;

const Title = z.string().trim().min(1).max(120);
const Body = z.string().trim().min(1).max(1200);

/** `POST /admin/ai/knowledge/{kind}/{key}/versions`: a new draft version (the next number). */
export const CreateKnowledgeDraft = z
  .object({
    region: KnowledgeRegion.nullable().default(null),
    title: Title,
    body: Body,
    value: z.record(z.string(), z.unknown()).default({}),
    basis: KnowledgeBasis,
    source_id: z.string().trim().min(1).max(200).nullable().default(null),
    tags: Tags.default([]),
    room_types: Tags.default([]),
    styles: Tags.default([]),
    materials: Tags.default([]),
    budget_band: KnowledgeBudgetBand.nullable().default(null),
  })
  .strict();
export type CreateKnowledgeDraft = z.input<typeof CreateKnowledgeDraft>;

/** `PATCH /admin/ai/knowledge/items/{id}`: edits a draft in place (refused past draft). */
export const UpdateKnowledgeDraft = z
  .object({
    title: Title.optional(),
    body: Body.optional(),
    value: z.record(z.string(), z.unknown()).optional(),
    basis: KnowledgeBasis.optional(),
    source_id: z.string().trim().min(1).max(200).nullable().optional(),
    tags: Tags.optional(),
    room_types: Tags.optional(),
    styles: Tags.optional(),
    materials: Tags.optional(),
    budget_band: KnowledgeBudgetBand.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'nothing_to_change' });
export type UpdateKnowledgeDraft = z.infer<typeof UpdateKnowledgeDraft>;

/** `POST /admin/ai/knowledge/items/{id}/status`: one step forward. */
export const KnowledgeTransitionRequest = z
  .object({ to: z.enum(['tested', 'approved', 'active', 'retired']) })
  .strict();
export type KnowledgeTransitionRequest = z.infer<typeof KnowledgeTransitionRequest>;
