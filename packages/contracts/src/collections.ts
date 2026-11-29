import { z } from './zod';

/**
 * G-05 (0.139.0): collections and the browse taxonomy (`docs/07_COLLECTIONS.md`, migration 0071).
 * Public reads only here; staff writes are G-06. Every item shown passed the one read rule
 * (`collection_items_visible`): a live collection inside its dates, a published design, a
 * displayable licence or an eligible idea, and the "Made with Tatva AI" mark on AI concepts.
 */
const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });
const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80);

export const TaxonomyKind = z.enum([
  'rooms',
  'modular',
  'surfaces',
  'homes',
  'styles',
  'colours',
  'materials',
  'budget',
  'guides',
]);
export type TaxonomyKind = z.infer<typeof TaxonomyKind>;

/** A child node (sub-collection); the tree is two levels deep (07 section 12). */
export const TaxonomyLeaf = z
  .object({
    id,
    kind: TaxonomyKind,
    slug,
    path: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    position: z.number().int(),
  })
  .strict();
export type TaxonomyLeaf = z.infer<typeof TaxonomyLeaf>;

/** One live top-level node with its live children. `path` is `kind/slug[/child]`. */
export const TaxonomyNode = TaxonomyLeaf.extend({ children: z.array(TaxonomyLeaf) }).strict();
export type TaxonomyNode = z.infer<typeof TaxonomyNode>;

/** `GET /taxonomy/nodes`: live nodes as a tree, and retired paths with their replacement (301). */
export const TaxonomyNodeTree = z
  .object({
    data: z.array(TaxonomyNode),
    retired: z.array(
      z.object({ path: z.string(), replacement_path: z.string().nullable() }).strict(),
    ),
  })
  .strict();
export type TaxonomyNodeTree = z.infer<typeof TaxonomyNodeTree>;

export const TaxonomyNodesQuery = z.object({ kind: TaxonomyKind.optional() }).strict();
export type TaxonomyNodesQuery = z.infer<typeof TaxonomyNodesQuery>;

export const CollectionKind = z.enum(['taxonomy', 'editorial', 'seasonal', 'smart']);
export type CollectionKind = z.infer<typeof CollectionKind>;

export const COLLECTION_PAGE = { default: 24, max: 48 } as const;

/** `GET /collections`: live collections, newest first, optionally under one node path. */
export const CollectionListQuery = z
  .object({
    node: z
      .string()
      .regex(/^[a-z]+\/[a-z0-9-]+(\/[a-z0-9-]+)?$/)
      .max(140)
      .optional(),
    kind: CollectionKind.optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(COLLECTION_PAGE.max).optional(),
  })
  .strict();
export type CollectionListQuery = z.infer<typeof CollectionListQuery>;

export const CollectionSummary = z
  .object({
    id,
    slug,
    title: z.string(),
    dek: z.string().nullable(),
    kind: CollectionKind,
    node_path: z.string().nullable(),
    cover_file_id: id.nullable(),
    /** Real count of items that may be shown now. */
    item_count: z.number().int().min(0),
    published_at: isoInstant,
  })
  .strict();
export type CollectionSummary = z.infer<typeof CollectionSummary>;

export const CollectionListResponse = z
  .object({ data: z.array(CollectionSummary), next_cursor: z.string().nullable() })
  .strict();
export type CollectionListResponse = z.infer<typeof CollectionListResponse>;

export const RoomSizeBand = z.enum(['small', 'medium', 'large']);
export const CollectionSort = z.enum(['recommended', 'newest', 'most_saved']);
export type CollectionSort = z.infer<typeof CollectionSort>;

const slugs = z
  .union([slug, z.array(slug)])
  .transform((v) => (Array.isArray(v) ? v : [v]))
  .pipe(z.array(slug).max(12));
const boolFlag = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * `GET /collections/{slug}/items` (07 section 6): `node` is a child of the collection's node (or any
 * node slug); style, colour and material are node slugs of those families. Never a price filter.
 */
export const CollectionItemsQuery = z
  .object({
    node: slug.optional(),
    style: slugs.optional(),
    colour: slugs.optional(),
    material: slugs.optional(),
    room_size: RoomSizeBand.optional(),
    bhk: slug.optional(),
    home_type: slug.optional(),
    real_projects_only: boolFlag.optional(),
    hide_ai: boolFlag.optional(),
    sort: CollectionSort.optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(COLLECTION_PAGE.max).optional(),
    /** G-07: numbered pages for crawlable unfiltered listings (07 section 7); not with a cursor. */
    page: z.coerce.number().int().min(1).max(500).optional(),
  })
  .strict();
export type CollectionItemsQuery = z.infer<typeof CollectionItemsQuery>;

export const SpecValueState = z.enum(['stated', 'staff', 'ai_read']);
export type SpecValueState = z.infer<typeof SpecValueState>;

/** One card (07 section 5): never a price or a rating. */
export const CollectionItemCard = z
  .object({
    id,
    design_id: id,
    title: z.string(),
    file_id: id,
    made_with_ai: z.boolean(),
    /** "Photo: {credit}" source line for licensed and professional items; null for AI originals. */
    credit: z.string().nullable(),
    source: z.enum(['professional', 'library', 'ai_concept']),
    pinned: z.boolean(),
    /** G-07: the address slug from the title (`/designs/{id}/{slug}`). */
    slug: z.string(),
    /** G-07: up to two chips (07 section 5): room size with its label, and style. */
    chips: z.array(z.string()).max(2),
    /** G-08: the Ideas photo behind a professional's design (what a board saves), else null. */
    portfolio_image_id: z.uuid().nullable(),
  })
  .strict();
export type CollectionItemCard = z.infer<typeof CollectionItemCard>;

export const FacetOption = z
  .object({ slug, title: z.string(), count: z.number().int().min(1) })
  .strict();
/** Counts by SQL over live items; an option with no item is left out, never shown as 0. */
export const CollectionFacets = z
  .object({
    nodes: z.array(FacetOption),
    style: z.array(FacetOption),
    colour: z.array(FacetOption),
    material: z.array(FacetOption),
  })
  .strict();
export type CollectionFacets = z.infer<typeof CollectionFacets>;

export const CollectionItemsResponse = z
  .object({
    data: z.array(CollectionItemCard),
    next_cursor: z.string().nullable(),
    facets: CollectionFacets,
    /** G-07: with `page`, the number of pages of the unfiltered listing. */
    page_count: z.number().int().min(0).nullable(),
  })
  .strict();
export type CollectionItemsResponse = z.infer<typeof CollectionItemsResponse>;

/** `GET /collections/{slug}`: the collection and its first page (same filters as items). */
export const CollectionDetailResponse = z
  .object({
    collection: CollectionSummary,
    items: CollectionItemsResponse,
  })
  .strict();
export type CollectionDetailResponse = z.infer<typeof CollectionDetailResponse>;

export const SpecValue = z
  .object({ key: z.string(), label: z.string(), value: z.string(), state: SpecValueState })
  .strict();

/** `GET /collections/items/{id}` (07 section 8): spec block with states, source, similar by facets. */
export const CollectionItemDetail = z
  .object({
    item: CollectionItemCard,
    summary: z.string().nullable(),
    collection: z.object({ slug, title: z.string() }).strict(),
    nodes: z.array(z.object({ path: z.string(), title: z.string() }).strict()),
    /** Only values a person stated or staff entered; AI-read values wait for staff (G-06). */
    spec: z.array(SpecValue),
    /** "Made with Tatva AI" for AI concepts, else the licence or professional credit. */
    label: z.string(),
    similar: z.array(CollectionItemCard).max(12),
  })
  .strict();
export type CollectionItemDetail = z.infer<typeof CollectionItemDetail>;

/** Settings (seed 068); both numbers are targets. */
export const CollectionsSettings = z.number().int().min(1).max(200);

// ---------------------------------------------------------------------------------------------
// G-07 (0.141.0): the collections home, design views and save

export const HomeSectionKey = z.enum([
  'featured',
  'trending',
  'recent',
  /** 29 Nov 2026: tiles for the live editorial collections (for example the Tatva AI room sets). */
  'collections',
  'editors_picks',
  'popular_rooms',
  'styles',
  'colours',
  'materials',
  'space_saving',
  'luxury',
  'seasonal',
]);
export type HomeSectionKey = z.infer<typeof HomeSectionKey>;

/** A node tile with its real count of live items. */
export const NodeTile = z
  .object({ path: z.string(), title: z.string(), item_count: z.number().int().min(1) })
  .strict();

/** `GET /collections/home`: only sections that meet their minimum (07 section 4); none is padded. */
export const CollectionsHome = z
  .object({
    sections: z.array(
      z
        .object({
          key: HomeSectionKey,
          title: z.string(),
          items: z.array(CollectionItemCard),
          tiles: z.array(NodeTile),
          href: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type CollectionsHome = z.infer<typeof CollectionsHome>;

/** `POST /collections/items/{id}/views`: a random id the browser made for this visit (never an IP). */
export const DesignViewRequest = z
  .object({
    session_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,64}$/)
      .optional(),
  })
  .strict();
export type DesignViewRequest = z.infer<typeof DesignViewRequest>;

/** `POST /collections/items/{id}/save`: to a board the member owns, or a new board by name. */
export const SaveToBoardRequest = z
  .object({
    board_id: z.uuid().optional(),
    new_board_name: z.string().trim().min(1).max(60).optional(),
  })
  .strict()
  .refine((b) => (b.board_id ? 1 : 0) + (b.new_board_name ? 1 : 0) <= 1, 'one_board');
export type SaveToBoardRequest = z.infer<typeof SaveToBoardRequest>;

export const SaveToBoardResult = z
  .object({ board_id: z.uuid(), already_present: z.boolean() })
  .strict();
export type SaveToBoardResult = z.infer<typeof SaveToBoardResult>;

export const TrendingSetting = z
  .object({
    window_days: z.number().int().min(1).max(60),
    min_activity: z.number().int().min(1),
    min_items: z.number().int().min(1),
  })
  .strict();
/** Partial: a stored value that names only some sections stays valid when a section is added. */
export const HomeMinimumsSetting = z.partialRecord(
  HomeSectionKey,
  z.number().int().min(1).max(100),
);

/** A slug from a title for the design address (lower case, hyphens, at most 60 characters). */
export function designSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'design'
  );
}
