import { SearchText } from './discovery';
import { Chip, Idea, IdeaColour, IdeaImage } from './ideas';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Design Studio Phase 1 Discovery (TATVA-DOCS/28-DESIGN-STUDIO docs 07 and 09). A studio design is a
 * curated card (title, summary, Studio category) over one eligible idea (DS-02); its photo, maker,
 * room and styles are the idea's own, in the `Idea` shape, so the app's tiles and the save sheet
 * work unchanged and a save is an `idea` board item (DS-04). Every route but `/studio/status`
 * answers 404 while `features.studio` is off.
 */

const id = z.uuid();
const slug = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const STUDIO_PAGE = {
  default: 20,
  max: 50,
  max_rooms: 13,
  max_styles: 2,
} as const;

const rooms = z
  .union([RoomType, z.array(RoomType)])
  .transform((v) => (Array.isArray(v) ? v : [v]))
  .pipe(z.array(RoomType).max(STUDIO_PAGE.max_rooms))
  .optional();
const styles = z
  .union([slug, z.array(slug)])
  .transform((v) => (Array.isArray(v) ? v : [v]))
  .pipe(z.array(slug).max(STUDIO_PAGE.max_styles))
  .optional();

/** GET /studio/status: kept apart from `AppFlags`, which installed builds parse strictly (DS-05). */
export const StudioStatus = z.object({ enabled: z.boolean() }).strict();
export type StudioStatus = z.infer<typeof StudioStatus>;

/** A Studio category chip (PROPOSED set, DS-08). */
export const StudioCategory = z
  .object({
    slug: z.string(),
    name: z.string(),
    descriptor: z.string().nullable(),
  })
  .strict();
export type StudioCategory = z.infer<typeof StudioCategory>;

export const StudioCategoryList = z.object({ data: z.array(StudioCategory) }).strict();
export type StudioCategoryList = z.infer<typeof StudioCategoryList>;

/** GET /studio/designs. Filters are enums and slugs only (no free text in a URL, MVP-D-077). */
export const StudioDesignsQuery = z
  .object({
    category: slug.optional(),
    room: rooms,
    style: styles,
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(STUDIO_PAGE.max).optional(),
  })
  .strict();
export type StudioDesignsQuery = z.infer<typeof StudioDesignsQuery>;

/** One card in the Studio feed. */
export const StudioDesign = z
  .object({
    /** `studio_designs.id`. */
    id,
    title: z.string().min(3).max(80),
    summary: z.string().max(280).nullable(),
    category: z.object({ slug: z.string(), name: z.string() }).strict(),
    /** Staging seed content (DS-07): the app shows the "Sample" tag. */
    is_seed: z.boolean(),
    published_at: z.iso.datetime({ offset: false }),
    /** The source photo in the Ideas shape; save it with `portfolio_image_id = idea.id`. */
    idea: Idea,
  })
  .strict();
export type StudioDesign = z.infer<typeof StudioDesign>;

export const StudioDesignList = z
  .object({ data: z.array(StudioDesign), next_cursor: z.string().nullable() })
  .strict();
export type StudioDesignList = z.infer<typeof StudioDesignList>;

/** GET /studio/designs/{id}: the design, its colours and more in the same category. */
export const StudioDesignDetail = StudioDesign.extend({
  colours: z.array(IdeaColour).max(6),
  related: z.array(StudioDesign).max(12),
}).strict();
export type StudioDesignDetail = z.infer<typeof StudioDesignDetail>;

// ---------------------------------------------------------------------------------------------
// The rights-first reader (Track C Part 3, TC3.3; D-TC-46 to D-TC-49). New shapes on new routes
// only: `GET /studio/designs`, its detail, `POST /studio/search` and `GET /canvas/feed` keep their
// idea-only shapes (D-FO-06). A library design has no maker and no portfolio photo; it carries its
// kind tag, its source's name and the licence's attribution line instead.
// ---------------------------------------------------------------------------------------------

/** The one kind tag a library design carries (D-TC-48); "Sample" still wins on a seed design. */
export const LibraryDesignLabel = z.enum(['licensed', 'product_photo', 'tatva_editorial']);
export type LibraryDesignLabel = z.infer<typeof LibraryDesignLabel>;

/** One library design: a licensed, product or Tatva editorial photo published to the Studio. */
export const LibraryDesign = z
  .object({
    /** `studio_designs.id`. */
    id,
    title: z.string().min(3).max(80),
    summary: z.string().max(280).nullable(),
    category: z.object({ slug: z.string(), name: z.string() }).strict(),
    is_seed: z.boolean(),
    published_at: z.iso.datetime({ offset: false }),
    label: LibraryDesignLabel,
    /** The source's name, shown in place of a maker card ("{title}, from {source}"). */
    source_name: z.string(),
    /**
     * The licence's attribution text, verbatim; `url` only when the licence requires attribution
     * and names a link (opened outside the app, never loaded as an image).
     */
    attribution: z.object({ text: z.string(), url: z.string().url().nullable() }).strict(),
    room: RoomType.nullable(),
    /** Tatva's own public image addresses for the file; never an external URL. */
    image: IdeaImage,
  })
  .strict();
export type LibraryDesign = z.infer<typeof LibraryDesign>;

/** One item of the mixed Studio feed (`GET /studio/feed`). */
export const StudioFeedItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idea_design'), design: StudioDesign }).strict(),
  z.object({ kind: z.literal('library_design'), design: LibraryDesign }).strict(),
]);
export type StudioFeedItem = z.infer<typeof StudioFeedItem>;

/** `GET /studio/feed`: the query is `StudioDesignsQuery`; a style filter leaves library designs out. */
export const StudioFeedList = z
  .object({ data: z.array(StudioFeedItem), next_cursor: z.string().nullable() })
  .strict();
export type StudioFeedList = z.infer<typeof StudioFeedList>;

/** `GET /studio/library-designs/{id}`: the design, its colours and more in its category. */
export const LibraryDesignDetail = LibraryDesign.extend({
  colours: z.array(IdeaColour).max(6),
  related: z.array(StudioFeedItem).max(12),
}).strict();
export type LibraryDesignDetail = z.infer<typeof LibraryDesignDetail>;

/** `studio.feed` setting (seed 018). */
export const StudioFeedSetting = z
  .object({
    page_size: z.number().int().min(1).max(STUDIO_PAGE.max),
    related_limit: z.number().int().min(0).max(12),
  })
  .passthrough();
export type StudioFeedSetting = z.infer<typeof StudioFeedSetting>;

/** `POST /studio/search` filters (TC-2, D-TC-13): a Studio category, rooms and styles. */
export const StudioSearchFilters = z
  .object({
    category: slug.optional(),
    room: z.array(RoomType).max(STUDIO_PAGE.max_rooms).optional(),
    style: z.array(slug).max(STUDIO_PAGE.max_styles).optional(),
  })
  .strict();
export type StudioSearchFilters = z.infer<typeof StudioSearchFilters>;

/**
 * Body of `POST /studio/search` (ST-03). The text travels only in a body (MVP-D-077): 2 to 100
 * characters after normalisation, never six or more digits in a row. A later page sends the same
 * body with the cursor from the previous answer (the cursor is bound to the text and filters).
 */
export const StudioSearchBody = z
  .object({
    q: SearchText,
    filters: StudioSearchFilters.optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.number().int().min(1).max(STUDIO_PAGE.max).optional(),
  })
  .strict();
export type StudioSearchBody = z.infer<typeof StudioSearchBody>;

/** Designs that match, best text match first, then newest; what the search understood. */
export const StudioSearchResult = z
  .object({
    data: z.array(StudioDesign),
    next_cursor: z.string().nullable(),
    meta: z
      .object({
        /** What the search understood, in order (at most 12). */
        interpreted: z.array(Chip).max(12),
        /** The words left for text matching, normalised; empty for a chip-only search. */
        residual: z.string().max(100),
        result_count: z.number().int().min(0),
        /** True only when the count could not finish in time (never a partial list as complete). */
        truncated: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type StudioSearchResult = z.infer<typeof StudioSearchResult>;

// ---------------------------------------------------------------------------------------------
// Staff curation (TC-2, TC2.4; D-TC-14, D-TC-22 to D-TC-25). Admin realm only. Lists page by
// number with a total, as the staff Ideas list does (D-TC-22). Every write needs X-Action-Reason.
// ---------------------------------------------------------------------------------------------

const isoInstant = z.iso.datetime({ offset: false });
const page = z.coerce.number().int().min(1).max(1000).default(1);

export const StudioDesignStatus = z.enum(['draft', 'published', 'hidden']);
export type StudioDesignStatus = z.infer<typeof StudioDesignStatus>;
/** The `style_status` values a Studio category moves through: draft, active, retired. */
export const StudioCategoryStatus = z.enum(['draft', 'active', 'inactive']);
export type StudioCategoryStatus = z.infer<typeof StudioCategoryStatus>;

/** One design in the console: its card, its category, whether its photo is still in Ideas. */
export const AdminStudioDesign = z
  .object({
    id,
    status: StudioDesignStatus,
    title: z.string(),
    summary: z.string().nullable(),
    category: z
      .object({ id, slug: z.string(), name: z.string(), status: StudioCategoryStatus })
      .strict(),
    portfolio_image_id: id,
    /** False when the photo has left Ideas; members then never see the design (D-TC-21). */
    eligible: z.boolean(),
    project_title: z.string(),
    professional_name: z.string().nullable(),
    room_type: RoomType.nullable(),
    is_seed: z.boolean(),
    /** Set on the first publish only; a re-publish after a hide keeps its place. */
    published_at: isoInstant.nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type AdminStudioDesign = z.infer<typeof AdminStudioDesign>;

export const AdminStudioDesignsQuery = z
  .object({ status: StudioDesignStatus.optional(), category: slug.optional(), page })
  .strict();
export type AdminStudioDesignsQuery = z.infer<typeof AdminStudioDesignsQuery>;

export const AdminStudioDesignList = z
  .object({
    data: z.array(AdminStudioDesign),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    /** Designs in each status, under the category filter only (for the tab counts). */
    counts: z
      .object({
        draft: z.number().int().min(0),
        published: z.number().int().min(0),
        hidden: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();
export type AdminStudioDesignList = z.infer<typeof AdminStudioDesignList>;

/** A photo in Ideas with no design yet: what "Add from Ideas" offers. */
export const AdminStudioCandidate = z
  .object({
    portfolio_image_id: id,
    project_title: z.string(),
    professional_name: z.string().nullable(),
    room_type: RoomType.nullable(),
    caption: z.string().nullable(),
    published_at: isoInstant,
  })
  .strict();
export type AdminStudioCandidate = z.infer<typeof AdminStudioCandidate>;

export const AdminStudioCandidatesQuery = z.object({ room: RoomType.optional(), page }).strict();
export type AdminStudioCandidatesQuery = z.infer<typeof AdminStudioCandidatesQuery>;

export const AdminStudioCandidateList = z
  .object({
    data: z.array(AdminStudioCandidate),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
  })
  .strict();
export type AdminStudioCandidateList = z.infer<typeof AdminStudioCandidateList>;

const designTitle = z.string().trim().min(3).max(80);
const designSummary = z.string().trim().min(1).max(280).nullable();

/** `POST /admin/studio/designs`: a draft over one photo in Ideas. */
export const CreateStudioDesign = z
  .object({
    portfolio_image_id: id,
    title: designTitle,
    summary: designSummary.optional(),
    category_slug: slug,
  })
  .strict();
export type CreateStudioDesign = z.infer<typeof CreateStudioDesign>;

/** `PATCH /admin/studio/designs/{id}`: at least one field. */
export const UpdateStudioDesign = z
  .object({ title: designTitle, summary: designSummary, category_slug: slug })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });
export type UpdateStudioDesign = z.infer<typeof UpdateStudioDesign>;

/** One category in the console, with how many designs use it. */
export const AdminStudioCategory = z
  .object({
    id,
    slug: z.string(),
    name: z.string(),
    descriptor: z.string().nullable(),
    room_types: z.array(RoomType),
    status: StudioCategoryStatus,
    sort_order: z.number().int(),
    designs_count: z.number().int().min(0),
    published_count: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type AdminStudioCategory = z.infer<typeof AdminStudioCategory>;

export const AdminStudioCategoryList = z.object({ data: z.array(AdminStudioCategory) }).strict();
export type AdminStudioCategoryList = z.infer<typeof AdminStudioCategoryList>;

const categoryName = z.string().trim().min(2).max(40);
const categoryDescriptor = z.string().trim().min(1).max(200).nullable();
const categoryRooms = z.array(RoomType).max(STUDIO_PAGE.max_rooms);
const sortOrder = z.number().int().min(0).max(10_000);

/** `POST /admin/studio/categories`: a draft; members see it only once a Super admin publishes it. */
export const CreateStudioCategory = z
  .object({
    slug: slug.max(60),
    name: categoryName,
    descriptor: categoryDescriptor.optional(),
    room_types: categoryRooms.default([]),
    sort_order: sortOrder.optional(),
  })
  .strict();
export type CreateStudioCategory = z.infer<typeof CreateStudioCategory>;

/** `PATCH /admin/studio/categories/{id}`: at least one field. */
export const UpdateStudioCategory = z
  .object({
    name: categoryName,
    descriptor: categoryDescriptor,
    room_types: categoryRooms,
    sort_order: sortOrder,
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });
export type UpdateStudioCategory = z.infer<typeof UpdateStudioCategory>;
