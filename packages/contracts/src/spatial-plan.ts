import { z } from './zod';
import { ImageAspect } from './ai';
import { WallSide } from './design';
import { DesignOutputStatus } from './design-status';
import { AiImageRun } from './image-engine';
import { RoomType } from './portfolio';
import { SpatialExplainFallback, SpatialExplainReader } from './spatial-index';
import { APPROXIMATE_ROOM_BOUNDS, EnteredUnit } from './workspace';
import { SceneClearanceLine, SceneConceptPiece } from './workspace-spatial';

/**
 * AI3-11 (TATVA-DOCS/43-TATVA-AI-3, "Dimensions-first spatial flow"): `POST /workspace/spatial-plans`.
 * The member types the room's sizes and names the furniture; no photo is needed. The API runs the
 * `spatial_plan` workflow: the room from the typed sizes (the ARD 11 typed-room builder), the named
 * pieces from demo templates, up to three clearance lines, the engine's explanation (reworded by
 * Tatva AI only where `spatial_explain` is on), the layout in words from the scene positions, and
 * optionally one `image_generate` concept whose words carry that layout. Behind
 * `features.spatial_plan`. Every size is typed or a template estimate, never measured.
 */

const id = z.uuid();
const words = (max: number) => z.string().trim().min(1).max(max);
const boundedMm = (b: { min: number; max: number }) => z.number().int().min(b.min).max(b.max);

export const SPATIAL_PLAN_PIECES_MAX = 6;
export const SPATIAL_PLAN_OPENINGS_MAX = 6;
export const SPATIAL_PLAN_LAYOUT_LINES_MAX = 12;

/** A door or window the member places on a wall (centred on it; slid apart when two share a wall). */
export const SpatialPlanOpening = z
  .object({ kind: z.enum(['door', 'window']), wall: WallSide })
  .strict();
export type SpatialPlanOpening = z.infer<typeof SpatialPlanOpening>;

/** The brief: the furniture in the member's words, one piece a line, and the look. */
export const SpatialPlanBrief = z
  .object({
    furniture: z.array(words(80)).min(1).max(SPATIAL_PLAN_PIECES_MAX),
    style: words(60).optional(),
    materials: z.array(words(40)).max(5).optional(),
    colours: z.array(words(40)).max(5).optional(),
    notes: words(500).optional(),
  })
  .strict();
export type SpatialPlanBrief = z.infer<typeof SpatialPlanBrief>;

export const SpatialPlanRequest = z
  .object({
    /** Optional: a workspace photo project of this member to file the room under (404 when not theirs). */
    workspace_project_id: id.optional(),
    /** Optional: the home project the concept run is filed under (the image routes' rule). */
    home_project_id: id.optional(),
    room_type: RoomType,
    name: words(80),
    dimensions: z
      .object({
        width_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.width_mm),
        depth_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.depth_mm),
        ceiling_height_mm: boundedMm(APPROXIMATE_ROOM_BOUNDS.ceiling_height_mm),
      })
      .strict(),
    entered_unit: EnteredUnit,
    on_site_confirmed: z.boolean().default(false),
    openings: z.array(SpatialPlanOpening).max(SPATIAL_PLAN_OPENINGS_MAX).default([]),
    brief: SpatialPlanBrief,
    /** Ask for a concept picture of the planned room (needs an Idempotency-Key header). */
    concept: z
      .object({
        count: z.number().int().min(1).max(4),
        aspect: ImageAspect.exclude(['auto']).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SpatialPlanRequest = z.infer<typeof SpatialPlanRequest>;
export type SpatialPlanRequestInput = z.input<typeof SpatialPlanRequest>;

/** The engine's explanation of one clearance line; Tatva AI may only reword it. */
export const SpatialPlanExplanation = z
  .object({
    reader: SpatialExplainReader,
    fallback_reason: SpatialExplainFallback.nullable(),
    items: z
      .array(
        z
          .object({ finding_id: z.string().min(1).max(60), text: z.string().min(1).max(400) })
          .strict(),
      )
      .max(3),
  })
  .strict();
export type SpatialPlanExplanation = z.infer<typeof SpatialPlanExplanation>;

/**
 * Why no concept run started: not asked for, the picture route is off or not set up, the member has
 * not agreed to Tatva AI, or the member's picture limit is reached.
 */
export const SpatialPlanConceptReason = z.enum([
  'not_requested',
  'off',
  'not_set_up',
  'consent_required',
  'limit_reached',
]);
export type SpatialPlanConceptReason = z.infer<typeof SpatialPlanConceptReason>;

export const SpatialPlanResult = z
  .object({
    workflow: z.literal('spatial_plan'),
    /** The room designer project made from the typed sizes (open it in the room designer). */
    design_project_id: id,
    readiness: z.enum(['concept_only', 'needs_site_verification', 'ready_for_review']),
    design_status: DesignOutputStatus,
    pieces: z.array(SceneConceptPiece).max(SPATIAL_PLAN_PIECES_MAX),
    lines: z.array(SceneClearanceLine).max(3),
    /** `tight` when any line is tight, `fine` when every line is fine, `none` with no line. */
    clearances: z.enum(['fine', 'tight', 'none']),
    layout: z
      .object({
        /** The wall the viewer of the layout words faces (standing at the door when there is one). */
        facing: WallSide,
        lines: z.array(z.string().min(1).max(200)).max(SPATIAL_PLAN_LAYOUT_LINES_MAX),
      })
      .strict(),
    explanation: SpatialPlanExplanation,
    concept: z
      .object({
        status: z.enum(['started', 'not_started']),
        reason: SpatialPlanConceptReason.nullable(),
        run: AiImageRun.nullable(),
      })
      .strict(),
    labels: z.object({ estimate: z.boolean() }).strict(),
  })
  .strict();
export type SpatialPlanResult = z.infer<typeof SpatialPlanResult>;
