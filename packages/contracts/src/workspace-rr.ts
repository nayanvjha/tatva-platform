import { CatalogueCategory } from './catalogue';
import { CatalogueCard, CataloguePriceDisplay } from './catalogue-browse';
import { WorkspaceBudgetBand } from './workspace';
import { z } from './zod';

/*
 * RR-7 and RR-8 (Room Redesign v2): data that travels on NEW routes only. `WorkspaceProject`,
 * `WorkspaceRun`, `WorkspaceConcept` and the versions payload are unchanged, because installed
 * phones parse them strictly.
 */

// ---- RR-8: room options (budget band and the wall's direction) ---------------------------------

/**
 * RR-8: which way the photographed wall faces, as the member says it (never read from the photo):
 * the eight directions, or "Not sure".
 */
export const VastuWallFacing = z.enum(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'unsure']);
export type VastuWallFacing = z.infer<typeof VastuWallFacing>;

/** RR-8: shown under every Vastu panel that uses the wall's direction. */
export const VASTU_INTERPRETATIONS_NOTE =
  'Vastu interpretations differ; this is guidance, not certification.';

/**
 * RR-8: the Vastu guidance for this room and wall. `lines` come from the shared Vastu rules in
 * `@tatva/design` (room placement, then the rules that name a direction for this wall); `note` is
 * always `VASTU_INTERPRETATIONS_NOTE`; `footer` is the shared `VASTU_GUIDANCE_LINE`.
 */
export const WorkspaceVastuGuidance = z
  .object({
    facing: VastuWallFacing.nullable(),
    lines: z.array(z.string().min(1).max(240)).max(12),
    note: z.string().max(200),
    footer: z.string().max(200),
  })
  .strict();
export type WorkspaceVastuGuidance = z.infer<typeof WorkspaceVastuGuidance>;

/**
 * RR-8: `GET` and `PATCH /workspace/projects/{id}/room-options`. `vastu` is null while the Vastu
 * switch (`settings.vastu`) is off.
 */
export const WorkspaceRoomOptions = z
  .object({
    budget_band: WorkspaceBudgetBand.nullable(),
    wall_facing: VastuWallFacing.nullable(),
    vastu: WorkspaceVastuGuidance.nullable(),
  })
  .strict();
export type WorkspaceRoomOptions = z.infer<typeof WorkspaceRoomOptions>;

/** RR-8: the `PATCH` body; null clears a choice. At least one key. */
export const UpdateWorkspaceRoomOptions = z
  .object({
    budget_band: WorkspaceBudgetBand.nullable().optional(),
    wall_facing: VastuWallFacing.nullable().optional(),
  })
  .strict()
  .refine((b) => b.budget_band !== undefined || b.wall_facing !== undefined, {
    message: 'nothing_to_change',
  });
export type UpdateWorkspaceRoomOptions = z.infer<typeof UpdateWorkspaceRoomOptions>;

// ---- RR-7: similar real products for one concept ----------------------------------------------

/** RR-7: at most this many similar products per concept. */
export const CONCEPT_SIMILAR_PRODUCTS_MAX = 6;

/** Why a product counts as similar: it shares the concept's style or one of its materials. */
export const ConceptSimilarReason = z.enum(['style', 'material']);
export type ConceptSimilarReason = z.infer<typeof ConceptSimilarReason>;

/**
 * RR-7: one listed catalogue product that resembles the concept. Always `similar`: the picture was
 * made by AI and never shows this exact item. No price (D-EC-0601).
 */
export const ConceptSimilarProduct = z
  .object({
    label: z.literal('similar'),
    category: CatalogueCategory,
    category_label: z.string().max(60),
    reasons: z.array(ConceptSimilarReason).min(1).max(2),
    product: CatalogueCard,
  })
  .strict();
export type ConceptSimilarProduct = z.infer<typeof ConceptSimilarProduct>;

/**
 * RR-7: `GET /workspace/projects/{id}/concepts/{outputId}/products`. Only approved, listed products
 * from a real maker (never the demo templates) with a photo under a permission in force. Empty when
 * nothing matches or product matching is off; the phone then shows nothing.
 */
export const ConceptSimilarProducts = z
  .object({
    output_id: z.uuid(),
    products: z.array(ConceptSimilarProduct).max(CONCEPT_SIMILAR_PRODUCTS_MAX),
    price_display: CataloguePriceDisplay,
  })
  .strict();
export type ConceptSimilarProducts = z.infer<typeof ConceptSimilarProducts>;
