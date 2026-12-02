import { z } from './zod';
import { FurnitureCategory, MeasurementState, WallSide } from './design';
import { DesignOutputStatus } from './design-status';
import {
  RedesignExportFailure,
  RedesignExportStage,
  RedesignExportStatus,
} from './redesign-export';

/**
 * AI3-08 (TATVA-DOCS/43-TATVA-AI-3): the dimensioned design specification of one workspace
 * project, a read view a professional can follow. Built by `buildDesignSpec` (`@tatva/design`)
 * from what the project already stores: the chosen concept's generation spec, the room made from
 * it (T2-7), catalogue matches (RR-7) and knowledge notes (AI3-04). It stores nothing of its own
 * (the PDF export keeps a snapshot of what it printed, as every export row does).
 *
 * Honest sizes (North Star P5, P8): every piece says where its size comes from.
 * - `measured`: a size measured on site. Room designer pieces carry no measured state today, so
 *   no piece is `measured` yet; the room's own sizes carry theirs in `room`.
 * - `catalogue`: the size of one catalogue product with one definite size (a verified library
 *   item placed in the room, or the one size of a matching product for a piece not in a room).
 * - `template_estimate`: a Tatva demo template size, or a size typed in the room designer that
 *   nothing confirms. Never a product's figure.
 * A piece with no size at all (the concept names something Tatva cannot size) has `size` null and
 * is listed in `open_items`; a size is never invented.
 *
 * `design_status` is the AI3-02 status the chips show for the same thing: the room's status when
 * a room was made from the concept, else the concept's (`visual_concept`).
 */

const id = z.uuid();
const mm = z.number().int().min(1).max(100_000);

export const DesignSpecSizeSource = z.enum(['measured', 'catalogue', 'template_estimate']);
export type DesignSpecSizeSource = z.infer<typeof DesignSpecSizeSource>;

/** The member's words for each size source. */
export const DESIGN_SPEC_SOURCE_LABELS: Readonly<Record<DesignSpecSizeSource, string>> = {
  measured: 'Measured',
  catalogue: 'Catalogue size',
  template_estimate: 'Template estimate',
};

export const DESIGN_SPEC_MAX_PIECES = 40;
export const DESIGN_SPEC_MAX_OPEN_ITEMS = 40;

export const DesignSpecSize = z.object({ width_mm: mm, depth_mm: mm, height_mm: mm }).strict();
export type DesignSpecSize = z.infer<typeof DesignSpecSize>;

/** One room size with the state it carries in the room (estimated, calibrated, site verified). */
export const DesignSpecMeasure = z.object({ value_mm: mm, state: MeasurementState }).strict();
export type DesignSpecMeasure = z.infer<typeof DesignSpecMeasure>;

export const DesignSpecPiece = z
  .object({
    /** The room object id (`bed-1`, `concept-0`), or the concept piece ref when not in a room. */
    ref: z.string().min(1).max(60),
    name: z.string().min(1).max(80),
    category: FurnitureCategory.nullable(),
    /** Null only when nothing can size it (then it is an open item). */
    size: DesignSpecSize.nullable(),
    source: DesignSpecSizeSource.nullable(),
    /** One short line on where the size comes from. */
    source_note: z.string().max(160),
    /** The catalogue product whose size this is (`catalogue` only). Never a price. */
    product: z
      .object({ id, name: z.string().max(200), brand: z.string().max(120) })
      .strict()
      .nullable(),
    /** True when the piece stands in the room made from the concept. */
    placed: z.boolean(),
  })
  .strict();
export type DesignSpecPiece = z.infer<typeof DesignSpecPiece>;

export const DesignSpecSurface = z.enum(['floor', 'walls', 'ceiling', 'furniture', 'not_set']);
export type DesignSpecSurface = z.infer<typeof DesignSpecSurface>;

export const DESIGN_SPEC_SURFACE_LABELS: Readonly<Record<DesignSpecSurface, string>> = {
  floor: 'Floor',
  walls: 'Walls',
  ceiling: 'Ceiling',
  furniture: 'Furniture',
  not_set: 'Surface not set',
};

/** A reviewed knowledge item about the material (AI3-04), cited by id. */
export const DesignSpecKnowledgeNote = z
  .object({ knowledge_id: id, title: z.string().max(200), text: z.string().max(240) })
  .strict();
export type DesignSpecKnowledgeNote = z.infer<typeof DesignSpecKnowledgeNote>;

export const DesignSpecMaterial = z
  .object({
    surface: DesignSpecSurface,
    name: z.string().min(1).max(80),
    /** The room designer material id, when the room names one. */
    material_id: z.string().max(60).nullable(),
    /** `room`: set in the room made from the concept; `concept`: named by the concept only. */
    source: z.enum(['room', 'concept']),
    note: DesignSpecKnowledgeNote.nullable(),
  })
  .strict();
export type DesignSpecMaterial = z.infer<typeof DesignSpecMaterial>;

/** A switch board placed on a wall of the room (room designer services). */
export const DesignSpecLightingPoint = z
  .object({
    id: z.string().min(1).max(60),
    kind: z.literal('switch_board'),
    wall: WallSide,
    position: DesignSpecMeasure,
    height_mm: z.number().int().min(0).max(10_000),
  })
  .strict();
export type DesignSpecLightingPoint = z.infer<typeof DesignSpecLightingPoint>;

export const DesignSpecOpenItemKind = z.enum([
  'no_concept',
  'no_room',
  'room_not_measured',
  'piece_no_size',
  'piece_estimated',
]);
export type DesignSpecOpenItemKind = z.infer<typeof DesignSpecOpenItemKind>;

export const DesignSpecOpenItem = z
  .object({
    kind: DesignSpecOpenItemKind,
    /** The piece or room size it is about; null for the whole project. */
    ref: z.string().max(60).nullable(),
    text: z.string().min(1).max(200),
  })
  .strict();
export type DesignSpecOpenItem = z.infer<typeof DesignSpecOpenItem>;

export const DesignSpecOpening = z
  .object({
    id: z.string().min(1).max(60),
    kind: z.enum(['door', 'window']),
    wall: WallSide,
    width: DesignSpecMeasure,
    height_mm: z.number().int().min(1).max(10_000),
  })
  .strict();
export type DesignSpecOpening = z.infer<typeof DesignSpecOpening>;

export const DesignSpecRoom = z
  .object({
    design_project_id: id,
    title: z.string().max(200),
    width: DesignSpecMeasure,
    depth: DesignSpecMeasure,
    ceiling_height: DesignSpecMeasure,
    openings: z.array(DesignSpecOpening).max(20),
  })
  .strict();
export type DesignSpecRoom = z.infer<typeof DesignSpecRoom>;

/** 200 of `GET /workspace/projects/:id/spec`. */
export const DesignSpec = z
  .object({
    project_id: id,
    /** The concept the spec follows; null before any concept was made. */
    concept: z
      .object({ output_id: id, label: z.string().max(64).nullable() })
      .strict()
      .nullable(),
    /** The room made from that concept (T2-7); null when none was made. */
    room: DesignSpecRoom.nullable(),
    pieces: z.array(DesignSpecPiece).max(DESIGN_SPEC_MAX_PIECES),
    materials: z.array(DesignSpecMaterial).max(20),
    /** Switch boards placed in the room; empty when the room has none. */
    lighting_points: z.array(DesignSpecLightingPoint).max(40),
    /** The concept's lighting ideas, in words (no position, no size). */
    lighting_ideas: z.array(z.string().min(1).max(200)).max(3),
    open_items: z.array(DesignSpecOpenItem).max(DESIGN_SPEC_MAX_OPEN_ITEMS),
    design_status: DesignOutputStatus,
  })
  .strict();
export type DesignSpec = z.infer<typeof DesignSpec>;

/** `GET /workspace/projects/:id/spec` takes no query; an unknown key is 400. */
export const DesignSpecQuery = z.object({}).strict();
export type DesignSpecQuery = z.infer<typeof DesignSpecQuery>;

// ---- PDF export through the existing J-41 export job (`redesign_exports`, kind `spec_pdf`) ------

/** `POST /workspace/projects/:id/spec/exports` takes an empty body. */
export const CreateDesignSpecExport = z.object({}).strict();
export type CreateDesignSpecExport = z.infer<typeof CreateDesignSpecExport>;

/** A spec PDF export. The stages and failures are J-41's (the PDF skips `adding_mark`). */
export const DesignSpecExport = z
  .object({
    id,
    project_id: id,
    kind: z.literal('spec_pdf'),
    status: RedesignExportStatus,
    stage: RedesignExportStage,
    byte_size: z.number().int().min(0).nullable(),
    /** "Living room, design specification, Tatva.pdf". */
    file_name: z.string().min(1).max(260),
    /** Signed `application/pdf` link while ready; never a storage key. */
    url: z.string().url().nullable(),
    url_expires_at: z.iso.datetime({ offset: false }).nullable(),
    failure_reason: RedesignExportFailure.nullable(),
    created_at: z.iso.datetime({ offset: false }),
  })
  .strict();
export type DesignSpecExport = z.infer<typeof DesignSpecExport>;
