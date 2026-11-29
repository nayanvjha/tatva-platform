import { CollectionKind, SpecValueState, TaxonomyKind } from './collections';
import { z } from './zod';

/**
 * G-06 (0.140.0): the staff side of collections (API_PLAN section 2, admin rows). Every write takes
 * `X-Action-Reason` and writes one audit row. The write guard on `collection_items` (0071) answers
 * `LICENCE_NOT_DISPLAYABLE`, `COLLECTION_ITEM_NOT_PUBLISHED`, `COLLECTION_ITEM_NOT_ALLOWED` or
 * `COLLECTION_ITEM_AI_LABEL`; the UI cannot bypass it.
 */
const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });
const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80);

export const NodeStatus = z.enum(['draft', 'live', 'retired']);
export const CollectionStatus = z.enum(['draft', 'scheduled', 'live', 'unpublished']);
export type CollectionStatus = z.infer<typeof CollectionStatus>;

export const AdminTaxonomyNode = z
  .object({
    id,
    kind: TaxonomyKind,
    slug,
    path: z.string(),
    parent_id: id.nullable(),
    title: z.string(),
    description: z.string().nullable(),
    seo_title: z.string().nullable(),
    seo_description: z.string().nullable(),
    position: z.number().int(),
    status: NodeStatus,
    replacement_id: id.nullable(),
    synonyms: z.array(z.string()),
    /** Items that may be shown now, filed under this node or a child. */
    live_items: z.number().int().min(0),
    /** Every item row filed under this node (shown or not). */
    filed_items: z.number().int().min(0),
    spec_field_count: z.number().int().min(0),
  })
  .strict();
export type AdminTaxonomyNode = z.infer<typeof AdminTaxonomyNode>;

export const AdminTaxonomyNodeList = z
  .object({ data: z.array(AdminTaxonomyNode), min_live_items: z.number().int() })
  .strict();
export type AdminTaxonomyNodeList = z.infer<typeof AdminTaxonomyNodeList>;

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const TaxonomyNodeCreate = z
  .object({
    kind: TaxonomyKind,
    slug,
    title: text(1, 80),
    parent_id: id.optional(),
    description: text(1, 400).optional(),
    position: z.number().int().min(0).max(999).optional(),
    synonyms: z.array(text(2, 40)).max(20).optional(),
  })
  .strict();
export type TaxonomyNodeCreate = z.infer<typeof TaxonomyNodeCreate>;

/** Status moves: draft to live (thin-page rule), live to draft, any to retired (needs a replacement if filed). */
export const TaxonomyNodePatch = z
  .object({
    title: text(1, 80).optional(),
    description: text(1, 400).nullable().optional(),
    seo_title: text(1, 60).nullable().optional(),
    seo_description: text(1, 160).nullable().optional(),
    position: z.number().int().min(0).max(999).optional(),
    synonyms: z.array(text(2, 40)).max(20).optional(),
    status: NodeStatus.optional(),
    replacement_id: id.nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'empty_patch');
export type TaxonomyNodePatch = z.infer<typeof TaxonomyNodePatch>;

export const SpecFieldType = z.enum([
  'text',
  'number_mm',
  'enum',
  'list',
  'size',
  'finish_ref',
  'product_ref',
]);
export const SpecField = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    label: text(1, 60),
    type: SpecFieldType,
    options: z.array(text(1, 60)).max(40),
  })
  .strict();
export type SpecField = z.infer<typeof SpecField>;
/** `GET` and `PUT /admin/taxonomy/nodes/{id}/spec-fields`: the ordered list (PUT replaces it). */
export const SpecFieldList = z.object({ data: z.array(SpecField).max(40) }).strict();
export type SpecFieldList = z.infer<typeof SpecFieldList>;

export const AdminCollection = z
  .object({
    id,
    slug,
    title: z.string(),
    dek: z.string().nullable(),
    kind: CollectionKind,
    status: CollectionStatus,
    primary_node_id: id.nullable(),
    cover_file_id: id.nullable(),
    rule: z.record(z.string(), z.unknown()).nullable(),
    starts_at: isoInstant.nullable(),
    ends_at: isoInstant.nullable(),
    published_at: isoInstant.nullable(),
    unpublished_at: isoInstant.nullable(),
    item_count: z.number().int().min(0),
    visible_count: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type AdminCollection = z.infer<typeof AdminCollection>;

export const AdminCollectionListQuery = z.object({ status: CollectionStatus.optional() }).strict();
export type AdminCollectionListQuery = z.infer<typeof AdminCollectionListQuery>;

export const AdminCollectionList = z
  .object({ data: z.array(AdminCollection), min_live_items: z.number().int() })
  .strict();
export type AdminCollectionList = z.infer<typeof AdminCollectionList>;

export const CollectionCreate = z
  .object({
    slug,
    title: text(3, 80),
    dek: text(1, 280).optional(),
    kind: CollectionKind.default('editorial'),
    primary_node_id: id.optional(),
    starts_at: isoInstant.optional(),
    ends_at: isoInstant.optional(),
    rule: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CollectionCreate = z.infer<typeof CollectionCreate>;

/**
 * Edits and scheduling: `status: 'scheduled'` with `published_at` (and optionally
 * `unpublished_at`) lets J-49 publish and unpublish on time. `expected_updated_at` guards against
 * two staff editing at once (409 `COLLECTION_STALE` with the current row).
 */
export const CollectionPatch = z
  .object({
    title: text(3, 80).optional(),
    dek: text(1, 280).nullable().optional(),
    primary_node_id: id.nullable().optional(),
    cover_file_id: id.nullable().optional(),
    starts_at: isoInstant.nullable().optional(),
    ends_at: isoInstant.nullable().optional(),
    rule: z.record(z.string(), z.unknown()).nullable().optional(),
    status: z.enum(['draft', 'scheduled']).optional(),
    published_at: isoInstant.optional(),
    unpublished_at: isoInstant.nullable().optional(),
    expected_updated_at: isoInstant.optional(),
  })
  .strict()
  .refine(
    (b) => Object.keys(b).filter((k) => k !== 'expected_updated_at').length > 0,
    'empty_patch',
  );
export type CollectionPatch = z.infer<typeof CollectionPatch>;

export const SpecValueInput = z
  .object({
    value: text(1, 200),
    state: SpecValueState,
    band: z.enum(['small', 'medium', 'large']).optional(),
  })
  .strict();
export const SpecInput = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  SpecValueInput.nullable(),
);

export const CollectionItemAdd = z
  .object({
    studio_design_id: id.optional(),
    library_asset_id: id.optional(),
    made_with_ai: z.boolean().optional(),
    pinned: z.boolean().optional(),
    node_ids: z.array(id).max(20).optional(),
    spec: SpecInput.optional(),
  })
  .strict()
  .refine(
    (b) => (b.studio_design_id ? 1 : 0) + (b.library_asset_id ? 1 : 0) === 1,
    'exactly_one_source',
  );
export type CollectionItemAdd = z.infer<typeof CollectionItemAdd>;

/** A null spec value removes that field; `node_ids` replaces the item's nodes. */
export const CollectionItemPatch = z
  .object({
    pinned: z.boolean().optional(),
    made_with_ai: z.boolean().optional(),
    node_ids: z.array(id).max(20).optional(),
    spec: SpecInput.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'empty_patch');
export type CollectionItemPatch = z.infer<typeof CollectionItemPatch>;

/** The full new order. `expected` is the order the screen showed; a different stored order is 409. */
export const ReorderRequest = z
  .object({ item_ids: z.array(id).min(1).max(500), expected: z.array(id).max(500).optional() })
  .strict();
export type ReorderRequest = z.infer<typeof ReorderRequest>;

export const AdminCollectionItem = z
  .object({
    id,
    position: z.number().int(),
    pinned: z.boolean(),
    made_with_ai: z.boolean(),
    studio_design_id: id.nullable(),
    library_asset_id: id.nullable(),
    design_id: id.nullable(),
    title: z.string().nullable(),
    file_id: id.nullable(),
    /** False when the read rule hides it now (expired licence, hidden design, ...). */
    visible: z.boolean(),
    node_ids: z.array(id),
    spec: z.record(
      z.string(),
      z.object({ value: z.string(), state: SpecValueState, band: z.string().optional() }),
    ),
  })
  .strict();
export type AdminCollectionItem = z.infer<typeof AdminCollectionItem>;

export const AdminCollectionDetail = z
  .object({ collection: AdminCollection, items: z.array(AdminCollectionItem) })
  .strict();
export type AdminCollectionDetail = z.infer<typeof AdminCollectionDetail>;

/** One tag suggestion from `ai-tag-suggest`: a suggestion only, never applied by itself. */
export const TagSuggestion = z
  .object({ slug: z.string(), confidence: z.number().min(0).max(1).nullable() })
  .strict();

export const TaggingQueueItem = z
  .object({
    item_id: id,
    collection_id: id,
    collection_title: z.string(),
    title: z.string().nullable(),
    file_id: id.nullable(),
    node_ids: z.array(id),
    /** Keys whose value is AI-read and waits for staff. */
    ai_read_keys: z.array(z.string()),
    /** Those values, for the confirm step. */
    ai_read_values: z.array(
      z.object({ key: z.string(), value: z.string(), band: z.string().optional() }).strict(),
    ),
    suggestions: z.array(TagSuggestion),
  })
  .strict();
export const TaggingQueue = z
  .object({
    data: z.array(TaggingQueueItem),
    /** "Suggestions not set up yet" when the tagging capability is off or has no real model. */
    suggestions: z.enum(['available', 'not_set_up']),
  })
  .strict();
export type TaggingQueue = z.infer<typeof TaggingQueue>;

export const ExpiryRow = z
  .object({
    item_id: id,
    collection_id: id,
    collection_title: z.string(),
    title: z.string().nullable(),
    expires_at: isoInstant.nullable(),
    state: z.enum(['expiring', 'hidden']),
  })
  .strict();
export const ExpiryList = z
  .object({ data: z.array(ExpiryRow), warning_days: z.number().int() })
  .strict();
export type ExpiryList = z.infer<typeof ExpiryList>;

/** Sources the ingestion view can start a library import from (registered, active, with a licence). */
export const IngestionSource = z
  .object({
    id,
    name: z.string(),
    channel: z.string(),
    status: z.string(),
    licences: z.number().int().min(0),
    assets_total: z.number().int().min(0),
    assets_published: z.number().int().min(0),
    last_import_at: isoInstant.nullable(),
  })
  .strict();
export const IngestionOverview = z
  .object({
    sources: z.array(IngestionSource),
    /** Only FixtureProvider and staff upload exist until a licensed provider is on file. */
    provider: z.enum(['fixture_only', 'licensed']),
    imports_allowed: z.boolean(),
  })
  .strict();
export type IngestionOverview = z.infer<typeof IngestionOverview>;

export const ExpiryWarningDaysSetting = z.number().int().min(1).max(365);
