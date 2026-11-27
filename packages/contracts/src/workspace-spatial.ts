import { z } from './zod';
import { FurnitureCategory } from './design';

/**
 * T2-7 (TATVA-DOCS/AI-ROOM-DESIGN-ENGINE/09-TATVA-2/T2-7-SPATIAL-PLAN.md): "Plan this room in 3D"
 * from an AI concept. Three small read routes, so no payload an installed phone parses strictly
 * (`ApproximateSceneResult`, `WorkspaceProject`) gains a field:
 * - `GET /workspace/projects/:id/scene-sizes`: the sizes the member typed for the newest room made
 *   from this project, to prefill the sizes sheet (never a size read from a photo);
 * - `GET /workspace/projects/:id/scenes/:designId/check`: the concept's pieces in that room and up to
 *   three clearance lines, each an estimate while the sizes are approximate;
 * - `GET /workspace/from-design?board_id=|design_project_id=`: the 3D rooms and moodboards made from
 *   the same concept ("From this design").
 */

const id = z.uuid();
const mm = z.number().int();

/** 200 of `GET /workspace/projects/:id/scene-sizes`. `sizes` is null before any room was made. */
export const WorkspaceSceneSizes = z
  .object({
    sizes: z
      .object({
        width_mm: mm.min(1),
        depth_mm: mm.min(1),
        ceiling_height_mm: mm.min(1),
        on_site_confirmed: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type WorkspaceSceneSizes = z.infer<typeof WorkspaceSceneSizes>;

/** One piece of the concept: placed in the room now, or not (no fit, kept yours, nothing to place). */
export const SceneConceptPiece = z
  .object({
    /** Scene object id in the room designer (`concept-0`). */
    ref: z.string().regex(/^concept-\d{1,2}$/),
    /** The concept's own words for it. */
    words: z.string().min(1).max(60),
    category: FurnitureCategory.nullable(),
    state: z.enum(['placed', 'not_placed']),
    /** Every concept piece is sized from a template, never a verified product size. */
    size: z.literal('estimated'),
  })
  .strict();
export type SceneConceptPiece = z.infer<typeof SceneConceptPiece>;

/**
 * One clearance line. `measured_mm` (rounded down to 50 mm) comes from the member's sizes and the
 * template sizes. No standard figure is sent (the rule values are unverified assumptions), and not
 * the rule's source text either, because it quotes the figure; `rule_id` names the rule, whose cited
 * source is in `@tatva/design` rules.
 */
export const SceneClearanceLine = z
  .object({
    kind: z.enum(['walkway', 'bed_side', 'bed_foot', 'front', 'sofa_table']),
    category: FurnitureCategory.nullable(),
    measured_mm: mm.min(0).nullable(),
    at_least: z.boolean(),
    verdict: z.enum(['fine', 'tight']),
    estimate: z.boolean(),
    rule_id: z.string().max(20),
  })
  .strict();
export type SceneClearanceLine = z.infer<typeof SceneClearanceLine>;

/** 200 of `GET /workspace/projects/:id/scenes/:designId/check`. */
export const ApproximateSceneCheck = z
  .object({
    design_project_id: id,
    /** The concept the room was made from; null for a room made from the reading only. */
    source_output_id: id.nullable(),
    pieces: z.array(SceneConceptPiece).max(6),
    lines: z.array(SceneClearanceLine).max(3),
    labels: z.object({ estimate: z.boolean() }).strict(),
  })
  .strict();
export type ApproximateSceneCheck = z.infer<typeof ApproximateSceneCheck>;

/** `GET /workspace/from-design`: exactly one of the two. */
export const FromThisDesignQuery = z
  .object({ board_id: id.optional(), design_project_id: id.optional() })
  .strict()
  .refine((q) => (q.board_id === undefined) !== (q.design_project_id === undefined), {
    message: 'Give board_id or design_project_id',
  });
export type FromThisDesignQuery = z.infer<typeof FromThisDesignQuery>;

/** 200 of `GET /workspace/from-design`; 404 when the board or room is not from a concept. */
export const FromThisDesign = z
  .object({
    output_id: id,
    workspace_project_id: id,
    rooms: z.array(z.object({ id, title: z.string().min(1).max(80) }).strict()).max(20),
    moodboards: z.array(z.object({ id, name: z.string().min(1).max(80) }).strict()).max(20),
  })
  .strict();
export type FromThisDesign = z.infer<typeof FromThisDesign>;
