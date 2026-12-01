import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const num = z.number().finite();

/**
 * G-13 (0.146.0, D-G-05 Option A, 09_CANVAS, API_PLAN section 5): Creative Canvas documents. Every
 * element is a row; writes are batches of ops against the document's version, merged field by field
 * (409 `CANVAS_VERSION_CONFLICT` only for the same field of the same element). Behind
 * `features.canvas_web` (404 FEATURE_OFF) and `projectAccess` (view to read, edit to write).
 */
export const CANVAS_ELEMENT_TYPES = [
  'image',
  'text',
  'shape',
  'line',
  'frame',
  'group',
  'sticky',
  'swatch',
  'product',
  'plan_snapshot',
  'video',
] as const;
export const CanvasElementType = z.enum(CANVAS_ELEMENT_TYPES);
export type CanvasElementType = z.infer<typeof CanvasElementType>;

/** Token names only: colours come from the design tokens, never free hex in props. */
export const CanvasColour = z.enum([
  'ink',
  'muted',
  'accent',
  'sage',
  'clay',
  'sand',
  'sky',
  'rose',
  'white',
  'none',
]);
const text = (max: number) => z.string().max(max);

/** G-14: where an imported element came from (for credit, Edit in Studio and the live rights re-check). */
export const CanvasSourceRef = z
  .object({
    kind: z.enum([
      'upload',
      'project_asset',
      'collection_item',
      'redesign_version',
      'board_item',
      'catalogue_product',
      'plan',
    ]),
    id,
    project_id: id.optional(),
  })
  .strict();
export type CanvasSourceRef = z.infer<typeof CanvasSourceRef>;

/** G-14 (002 spec 2.2): the four match labels a product card from a design carries. Never a price. */
export const CanvasMatchLabel = z.enum(['exact', 'similar', 'ai_approximation', 'custom_concept']);
export type CanvasMatchLabel = z.infer<typeof CanvasMatchLabel>;

/**
 * Scenario 2 W2.03: the marker on a Tatva AI room picture and its frame. The server writes it from the
 * run's own facts on import and checks it on every create and change (a client cannot set, change or
 * clear it); the editor renders it with the Tatva AI concept label and the Level 1 badge.
 */
export const CanvasGenerated = z
  .object({
    ai_run_output_id: id,
    run_id: id,
    brief_run_id: id,
    brief_version: z.number().int().min(1),
    element_ids: z.array(id).max(50),
    copied_reference: z.boolean(),
  })
  .strict();
export type CanvasGenerated = z.infer<typeof CanvasGenerated>;

/** Props per element type (validated by the API; stored as `props` jsonb, 16 KB at most). */
export const CANVAS_PROPS = {
  image: z
    .object({
      file_id: id.nullable().optional(),
      alt: text(300).optional(),
      crop: z.unknown().optional(),
      made_with_ai: z.boolean().optional(),
      board_item_id: id.optional(),
      caption: z.boolean().optional(),
      status: z.enum(['uploading', 'ready', 'failed']).optional(),
      failure: text(120).optional(),
      credit: text(300).optional(),
      credit_locked: z.boolean().optional(),
      source: CanvasSourceRef.optional(),
      generated: CanvasGenerated.optional(),
    })
    .strict(),
  text: z
    .object({
      text: text(5000),
      font: z.enum(['body', 'display', 'mono']).optional(),
      size: z.string().max(8).optional(),
      colour: z.string().max(16).optional(),
      align: z.enum(['left', 'centre', 'center', 'right']).optional(),
    })
    .strict(),
  shape: z
    .object({
      shape: z.enum(['rectangle', 'ellipse']),
      fill: CanvasColour.optional(),
      stroke: CanvasColour.optional(),
      stroke_width: z.number().min(0).max(32).optional(),
    })
    .strict(),
  line: z
    .object({
      points: z.array(num).min(4).max(400),
      arrow: z.boolean().optional(),
      stroke: CanvasColour.optional(),
      stroke_width: z.number().min(0).max(32).optional(),
    })
    .strict(),
  frame: z
    .object({
      name: text(120).optional(),
      clip: z.boolean().optional(),
      fill: CanvasColour.optional(),
      generated: CanvasGenerated.optional(),
    })
    .strict(),
  group: z.object({ name: text(120).optional() }).strict(),
  sticky: z.object({ text: text(2000), colour: CanvasColour.optional() }).strict(),
  swatch: z
    .object({
      name: text(120),
      hex: z.string().regex(/^#[0-9a-f]{6}$/i),
      family: text(60).optional(),
      finish_id: id.optional(),
    })
    .strict(),
  product: z
    .object({
      product_id: id.optional(),
      file_id: id.nullable().optional(),
      board_item_id: id.optional(),
      crop: z.unknown().optional(),
      caption: z.boolean().optional(),
      name: text(120).optional(),
      /** G-14 gap: the maker's name, shown under the product name. */
      maker: text(120).optional(),
      size_line: text(120).optional(),
      match: CanvasMatchLabel.optional(),
      from: z.enum(['design', 'catalogue']).optional(),
    })
    .strict(),
  plan_snapshot: z
    .object({
      plan_id: id,
      version: z.number().int().min(0),
      file_id: id.optional(),
      title: text(120).optional(),
    })
    .strict(),
  video: z.object({ video_job_id: id }).strict(),
} as const;

const box = {
  x: num,
  y: num,
  w: z.number().min(0).max(1_000_000),
  h: z.number().min(0).max(1_000_000),
  rotation: z.number().min(-360).max(360),
};

export const CanvasElement = z
  .object({
    id,
    type: CanvasElementType,
    parent_id: id.nullable(),
    z: num,
    ...box,
    props: z.record(z.string(), z.unknown()),
    locked: z.boolean(),
    /** Hidden layer: not drawn, left out of exports and the shared viewer. Sent only when true. */
    hidden: z.boolean().optional(),
    version: z.number().int().min(1),
    file_id: id.nullable(),
  })
  .strict();
export type CanvasElement = z.infer<typeof CanvasElement>;

export const CanvasDocument = z
  .object({
    id,
    project_id: id.nullable(),
    title: z.string(),
    kind: z.enum(['infinite', 'board_a4']),
    source_board_id: id.nullable(),
    version: z.number().int().min(1),
    role: z.enum(['owner', 'editor', 'commenter', 'viewer']),
    element_count: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type CanvasDocument = z.infer<typeof CanvasDocument>;

/**
 * G-14 gap: product cards whose source changed after they were placed. `product_retired`: the
 * product left the catalogue ("No longer listed"); `picture_withdrawn`: the maker withdrew the
 * picture's permission ("Picture no longer available"). Worked out on every read; never stored.
 */
export const CanvasElementNotice = z
  .object({ element_id: id, reason: z.enum(['product_retired', 'picture_withdrawn']) })
  .strict();
export type CanvasElementNotice = z.infer<typeof CanvasElementNotice>;

export const CanvasDocumentFull = z
  .object({
    document: CanvasDocument,
    elements: z.array(CanvasElement),
    notices: z.array(CanvasElementNotice).optional(),
  })
  .strict();
export type CanvasDocumentFull = z.infer<typeof CanvasDocumentFull>;

export const CanvasDocumentList = z.object({ data: z.array(CanvasDocument) }).strict();
export type CanvasDocumentList = z.infer<typeof CanvasDocumentList>;

/** W0.03: every new canvas belongs to a home project (the client defaults to the current one). */
export const CanvasDocumentCreate = z
  .object({ title: z.string().trim().min(1).max(120), home_project_id: id })
  .strict();
export type CanvasDocumentCreate = z.infer<typeof CanvasDocumentCreate>;

/**
 * `PATCH /canvas/documents/{id}`: rename, and (Scenario 2 W2.01) move into a home project. Moving
 * needs the canvas owner who may edit the project; a project member without that gets 403.
 */
export const CanvasDocumentPatch = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    home_project_id: id.optional(),
  })
  .strict()
  .refine((b) => b.title !== undefined || b.home_project_id !== undefined, {
    message: 'Give a title or a home project',
  });
export type CanvasDocumentPatch = z.infer<typeof CanvasDocumentPatch>;

const elementCreate = z
  .object({
    id,
    type: CanvasElementType,
    parent_id: id.nullable(),
    z: num,
    ...box,
    props: z.record(z.string(), z.unknown()),
    locked: z.boolean(),
    hidden: z.boolean().optional(),
  })
  .strict();

export const CanvasOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), element: elementCreate }).strict(),
  z
    .object({
      op: z.literal('update'),
      id,
      fields: z
        .object({
          parent_id: id.nullable(),
          z: num,
          ...box,
          props: z.record(z.string(), z.unknown()),
          locked: z.boolean(),
          hidden: z.boolean(),
        })
        .partial()
        .strict()
        .refine((f) => Object.keys(f).length > 0, 'no_fields'),
    })
    .strict(),
  z.object({ op: z.literal('delete'), id }).strict(),
  z.object({ op: z.literal('reorder'), id, z: num }).strict(),
]);
export type CanvasOp = z.infer<typeof CanvasOp>;

/** `POST /canvas/documents/{id}/ops`: a batch against the version the client last saw. */
export const CanvasOpBatch = z
  .object({ base_version: z.number().int().min(1), ops: z.array(CanvasOp).min(1).max(500) })
  .strict();
export type CanvasOpBatch = z.infer<typeof CanvasOpBatch>;

export const CanvasOpResult = z
  .object({
    version: z.number().int().min(1),
    merged: z.boolean(),
    elements: z.array(CanvasElement),
  })
  .strict();
export type CanvasOpResult = z.infer<typeof CanvasOpResult>;

/** `POST /canvas/documents/{id}/import`: an uploaded file or a project asset becomes an image element. */
export const CanvasImport = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('file'),
      file_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('project_asset'),
      asset_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  // G-14 (`features.canvas_interior_tools`): the rest of the import panel.
  z
    .object({
      source: z.literal('collection_item'),
      item_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('redesign_version'),
      version_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('board_item'),
      item_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('catalogue_product'),
      product_id: id,
      match: CanvasMatchLabel.optional(),
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('catalogue_finish'),
      finish_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('plan_snapshot'),
      plan_id: id,
      file_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  // Scenario 2 W2.03: a Tatva AI room picture from this canvas's board brief, placed in a new frame.
  z
    .object({
      source: z.literal('ai_output'),
      output_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('palette'),
      file_id: id,
      x: num,
      y: num,
      parent_id: id.nullable().optional(),
    })
    .strict(),
]);

/** G-14: the import panel's lists (one page of each source the caller may use). */
export const CanvasImportCandidate = z
  .object({
    source: z.enum([
      'collection_item',
      'redesign_version',
      'board_item',
      'catalogue_product',
      'catalogue_finish',
      'plan',
      'project_asset',
      'upload',
    ]),
    id,
    title: z.string(),
    file_id: id.nullable(),
    hex: z.string().nullable(),
    credit: z.string().nullable(),
    made_with_ai: z.boolean(),
  })
  .strict();
export type CanvasImportCandidate = z.infer<typeof CanvasImportCandidate>;
/** G-14: `GET /canvas/documents/{id}/files/{fileId}?variant=`. */
export const CanvasFileVariant = z.enum(['display', 'thumb']).default('display');
export type CanvasFileVariant = z.infer<typeof CanvasFileVariant>;
export const CanvasImportTab = z.enum([
  'collections',
  'studio',
  'uploads',
  'catalogue',
  'plans',
  'project_assets',
  'boards',
]);
export type CanvasImportTab = z.infer<typeof CanvasImportTab>;
export const CanvasImportList = z
  .object({ tab: CanvasImportTab, data: z.array(CanvasImportCandidate) })
  .strict();
export type CanvasImportList = z.infer<typeof CanvasImportList>;
export type CanvasImport = z.infer<typeof CanvasImport>;

/** `canvas.limits` (seed 075, targets): elements per document, ops per batch, props bytes. */
export const CanvasLimitsSetting = z
  .object({
    elements_per_document: z.number().int().min(10).max(100_000),
    ops_per_batch: z.number().int().min(1).max(500),
    props_bytes: z.number().int().min(256).max(16_384),
  })
  .strict();
export type CanvasLimitsSetting = z.infer<typeof CanvasLimitsSetting>;
