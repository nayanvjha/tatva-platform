import { z } from './zod';

/**
 * IE-M4 (TATVA-INTELLIGENCE-ENGINE 15-IMPLEMENTATION-ROADMAP): typed design relations between
 * knowledge subjects (`knowledge_relations`, migration 0103, seed 103), such as "oak pairs with
 * cane" or "japandi avoids high gloss". Each relation keeps its source, its knowledge type and a
 * one-sentence explanation in Tatva wording.
 *
 * * Knowledge type: a design recommendation or a style preference, never a rule or a code.
 * * Review: every seed row is `unreviewed`. Only `approved` rows may enter a prompt.
 * * Use scope: `ai_retrieval` rows come from Tatva's own platform lists (a source under
 *   `packages/`); anything else, such as the Drive material library, is `internal_reference` and
 *   never enters a prompt (a database CHECK holds this too).
 * * Prompt use is behind `ai.workflows.context` field `relations` (absent or false means off).
 */

export const KnowledgeRelationPredicate = z.enum([
  'pairs_with',
  'avoid_when',
  'used_for',
  'finish',
  'local_look_alike',
  'budget_band',
  'suits_room',
  'uses_material',
  'avoids',
]);
export type KnowledgeRelationPredicate = z.infer<typeof KnowledgeRelationPredicate>;

/** What a relation end names: a material card, a style spec, or a room type. */
export const KnowledgeRelationEndKind = z.enum([
  'material',
  'style',
  'workspace_room_type',
  'room_type',
]);
export type KnowledgeRelationEndKind = z.infer<typeof KnowledgeRelationEndKind>;

export const KnowledgeRelationType = z.enum(['design_recommendation', 'style_preference']);
export type KnowledgeRelationType = z.infer<typeof KnowledgeRelationType>;

export const KnowledgeRelationReview = z.enum(['unreviewed', 'approved', 'rejected']);
export type KnowledgeRelationReview = z.infer<typeof KnowledgeRelationReview>;

export const KnowledgeRelationUseScope = z.enum(['ai_retrieval', 'internal_reference']);
export type KnowledgeRelationUseScope = z.infer<typeof KnowledgeRelationUseScope>;

const RelationKey = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+([._-][a-z0-9]+)*$/);

const isoInstant = z.iso.datetime({ offset: false });

/** One relation as staff read it (`GET /admin/ai/knowledge/relations`). */
export const AdminKnowledgeRelation = z
  .object({
    id: z.uuid(),
    subject_kind: KnowledgeRelationEndKind,
    subject_key: RelationKey,
    predicate: KnowledgeRelationPredicate,
    object_kind: KnowledgeRelationEndKind.nullable(),
    object_key: RelationKey.nullable(),
    object_text: z.string().max(300).nullable(),
    maps_to_kind: KnowledgeRelationEndKind.nullable(),
    maps_to_key: RelationKey.nullable(),
    knowledge_type: KnowledgeRelationType,
    condition: z.string().max(300).nullable(),
    explanation: z.string().min(1).max(400),
    source: z.string().min(1).max(200),
    use_scope: KnowledgeRelationUseScope,
    review_state: KnowledgeRelationReview,
    reviewed_by: z.uuid().nullable(),
    reviewed_at: isoInstant.nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type AdminKnowledgeRelation = z.infer<typeof AdminKnowledgeRelation>;

export const AdminKnowledgeRelationList = z
  .object({ data: z.array(AdminKnowledgeRelation) })
  .strict();
export type AdminKnowledgeRelationList = z.infer<typeof AdminKnowledgeRelationList>;

/** `GET /admin/ai/knowledge/relations`: filters, all optional; at most 500 rows. */
export const AdminKnowledgeRelationQuery = z
  .object({
    subject_kind: KnowledgeRelationEndKind.optional(),
    subject_key: RelationKey.optional(),
    predicate: KnowledgeRelationPredicate.optional(),
    review_state: KnowledgeRelationReview.optional(),
  })
  .strict();
export type AdminKnowledgeRelationQuery = z.infer<typeof AdminKnowledgeRelationQuery>;

/** `POST /admin/ai/knowledge/relations/:id/review` (Super admin; audited). */
export const KnowledgeRelationReviewRequest = z
  .object({ to: z.enum(['approved', 'rejected', 'unreviewed']) })
  .strict();
export type KnowledgeRelationReviewRequest = z.infer<typeof KnowledgeRelationReviewRequest>;
