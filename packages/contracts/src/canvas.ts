import { BoardItem } from './boards';
import { z } from './zod';

/**
 * A4 board canvas and export (Part 11; A4-PLAN section 5; design prompt 62). New routes only:
 * every existing board response is unchanged (D-FO-06). Page units are A4 points (842 by 595 in
 * landscape); the maths lives in `@tatva/core` canvas. Placements never carry personal data; label
 * text is the owner's own words and never reaches logs or analytics.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const unit = z.number().finite().min(-100_000).max(100_000);
const side = z.number().finite().min(1).max(100_000);

// ---------------------------------------------------------------------------------------------
// Settings

/** `features.board_export` (seed 017, D-A4-14): the PDF export switch, URL life and sweep age. */
export const BoardExportSetting = z
  .object({
    enabled: z.boolean(),
    url_ttl_seconds: z.number().int().min(60).max(3600),
    sweep_after_minutes: z.number().int().min(5).max(1440),
  })
  .strict();
export type BoardExportSetting = z.infer<typeof BoardExportSetting>;

// ---------------------------------------------------------------------------------------------
// The canvas document

export const CanvasOrientation = z.enum(['landscape', 'portrait']);
export type CanvasOrientation = z.infer<typeof CanvasOrientation>;
export const CanvasBackground = z.enum(['ivory', 'white', 'charcoal']);
export type CanvasBackground = z.infer<typeof CanvasBackground>;

/** Crop insets in fractions of the source image (D-A4-22). */
export const CropInsets = z
  .object({
    t: z.number().min(0).max(0.9),
    r: z.number().min(0).max(0.9),
    b: z.number().min(0).max(0.9),
    l: z.number().min(0).max(0.9),
  })
  .strict();
export type CropInsets = z.infer<typeof CropInsets>;

/** Client-made placement ids (D-A4-24). */
export const PlacementId = z.string().regex(/^p_[0-9a-z]{10}$/);

const box = { id: PlacementId, x: unit, y: unit, w: side, h: side, caption: z.boolean() };

export const ItemPlacement = z
  .object({
    ...box,
    kind: z.literal('item'),
    item_id: id,
    crop: CropInsets.nullable(),
    keep_proportions: z.boolean(),
  })
  .strict();
export type ItemPlacement = z.infer<typeof ItemPlacement>;

/** Canvas-only text label (D-A4-02): Spectral or IBM Plex Sans at the type-scale sizes. */
export const LabelPlacement = z
  .object({
    ...box,
    kind: z.literal('label'),
    text: z.string().trim().min(1).max(80),
    font: z.enum(['spectral', 'plex']),
    size: z.enum(['title', 'heading', 'body', 'caption', 'eyebrow']),
    colour: z.enum(['ink', 'graphite', 'bronze', 'ivory']),
    align: z.enum(['left', 'centre', 'right']),
  })
  .strict()
  .refine((l) => l.size !== 'eyebrow' || l.font === 'plex', {
    message: 'eyebrow is IBM Plex Sans only',
    path: ['size'],
  });
export type LabelPlacement = z.infer<typeof LabelPlacement>;

export const Placement = z.union([ItemPlacement, LabelPlacement]);
export type Placement = z.infer<typeof Placement>;

/** At most this many placements in one request body; the policy cap is lower (D-A4-06). */
export const MAX_PLACEMENTS_BODY = 200;

export const BoardCanvas = z
  .object({
    board_id: id,
    version: z.number().int().min(0),
    orientation: CanvasOrientation,
    background: CanvasBackground,
    placements: z.array(Placement).max(MAX_PLACEMENTS_BODY),
    /** Null until the first save. */
    updated_at: isoInstant.nullable(),
  })
  .strict();
export type BoardCanvas = z.infer<typeof BoardCanvas>;

export const CanvasLimits = z
  .object({
    placements: z.number().int().min(1),
    large_at: z.number().int().min(1),
    undo_steps: z.number().int().min(1),
  })
  .strict();
export type CanvasLimits = z.infer<typeof CanvasLimits>;

/**
 * B-04: the canvas, the board's items (the B-02 item shape), the limits, whether export is on
 * and whether the owner may edit (a suspended owner reads only). `dropped` counts placements
 * removed because their item left the board elsewhere ("1 item was removed ...").
 */
export const BoardCanvasView = z
  .object({
    canvas: BoardCanvas,
    board_name: z.string().min(1).max(60),
    items: z.array(BoardItem),
    limits: CanvasLimits,
    export_enabled: z.boolean(),
    read_only: z.boolean(),
    dropped: z.number().int().min(0),
  })
  .strict();
export type BoardCanvasView = z.infer<typeof BoardCanvasView>;

/** `PUT /boards/{id}/canvas`: the whole document against the version it was based on. */
export const PutBoardCanvas = z
  .object({
    base_version: z.number().int().min(0),
    orientation: CanvasOrientation,
    background: CanvasBackground,
    placements: z.array(Placement).max(MAX_PLACEMENTS_BODY),
  })
  .strict();
export type PutBoardCanvas = z.infer<typeof PutBoardCanvas>;

/** 409 BOARD_CANVAS_CONFLICT details: the server's copy, so the phone can offer the three choices. */
export const BoardCanvasConflictDetails = z
  .object({ canvas: BoardCanvas, items: z.array(BoardItem) })
  .strict();
export type BoardCanvasConflictDetails = z.infer<typeof BoardCanvasConflictDetails>;

/** `POST /boards/{id}/copy` (conflict "Keep both", D-A4-17): optionally with this phone's canvas. */
export const CopyBoard = z
  .object({
    canvas: z
      .object({
        orientation: CanvasOrientation,
        background: CanvasBackground,
        placements: z.array(Placement).max(MAX_PLACEMENTS_BODY),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CopyBoard = z.infer<typeof CopyBoard>;

export const CopyBoardResult = z.object({ board_id: id, name: z.string().min(1).max(60) }).strict();
export type CopyBoardResult = z.infer<typeof CopyBoardResult>;

/** B-07 for a recipient (B-06 "View arrangement", D-A4-15): read-only, no export, owner short name. */
export const SharedBoardCanvas = z
  .object({
    canvas: BoardCanvas,
    board_name: z.string().min(1).max(60),
    items: z.array(BoardItem),
    owner_name: z.string().nullable(),
    read_only: z.literal(true),
  })
  .strict();
export type SharedBoardCanvas = z.infer<typeof SharedBoardCanvas>;

// ---------------------------------------------------------------------------------------------
// Export (B-07, J-25)

export const CreateBoardExport = z
  .object({ include_sources: z.boolean(), include_notes: z.boolean() })
  .strict();
export type CreateBoardExport = z.infer<typeof CreateBoardExport>;

export const BoardExportStatus = z.enum(['queued', 'preparing', 'ready', 'failed', 'cancelled']);
export type BoardExportStatus = z.infer<typeof BoardExportStatus>;

export const BoardExportFailure = z.enum(['images', 'render', 'expired']);
export type BoardExportFailure = z.infer<typeof BoardExportFailure>;

/** One export; `url` is a short-lived signed GET only while ready (D-A4-13). */
export const BoardExport = z
  .object({
    id,
    board_id: id,
    status: BoardExportStatus,
    progress_done: z.number().int().min(0),
    progress_total: z.number().int().min(0),
    page_count: z.number().int().min(1).nullable(),
    byte_size: z.number().int().min(0).nullable(),
    file_name: z.string().min(1).max(120),
    url: z.string().nullable(),
    url_expires_at: isoInstant.nullable(),
    failure_reason: BoardExportFailure.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type BoardExport = z.infer<typeof BoardExport>;

/** The J-25 job payload on the `exports` queue (D-A4-30). */
export const BoardExportJob = z.object({ export_id: id }).strict();
export type BoardExportJob = z.infer<typeof BoardExportJob>;
