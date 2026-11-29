import { ProfessionalCard, SearchText } from './discovery';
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

/** A query flag as text (`true` or `false`), so a URL carries no other value (TC-15). */
const RealProjectsFlag = z.enum(['true', 'false']).transform((v) => v === 'true');

/** GET /studio/designs. Filters are enums and slugs only (no free text in a URL, MVP-D-077). */
export const StudioDesignsQuery = z
  .object({
    category: slug.optional(),
    room: rooms,
    style: styles,
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(STUDIO_PAGE.max).optional(),
    /**
     * TC-15 (D-EV-03): "Real projects only" for this request. Absent: a signed-in member's
     * remembered choice (`GET /studio/preferences`), off for a guest.
     */
    real_projects_only: RealProjectsFlag.optional(),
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

/**
 * The one kind tag a library design carries (D-TC-48); "Sample" still wins on a seed design.
 * `ai_concept` (D-AIC-01, 28 Nov 2026): an image Tatva generated with AI under its own licence,
 * always shown as "Made with Tatva AI"; it wins over every other label.
 */
export const LibraryDesignLabel = z.enum([
  'licensed',
  'product_photo',
  'tatva_editorial',
  'ai_concept',
]);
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

/**
 * `studio.feed` setting (seed 018). `same_maker_limit` (seed 025, D-TC-86) is optional so a value
 * staged before the seed still parses; the reader falls back to 6.
 */
export const StudioFeedSetting = z
  .object({
    page_size: z.number().int().min(1).max(STUDIO_PAGE.max),
    related_limit: z.number().int().min(0).max(12),
    same_maker_limit: z.number().int().min(0).max(12).optional(),
  })
  .passthrough();
export type StudioFeedSetting = z.infer<typeof StudioFeedSetting>;

// ---------------------------------------------------------------------------------------------
// The detail page and content kinds (Track C Part 5, TC-5b; D-TC-76 to D-TC-86). New shapes on new
// routes only: every detail and feed shape above keeps its keys (D-FO-06). Each route answers for
// both design kinds and 404s exactly as the design's own detail route does.
// ---------------------------------------------------------------------------------------------

/** What a design is (D-TC-76), derived from facts by `contentKind` in `@tatva/core`; never stored. */
export const StudioContentKind = z.enum([
  'completed_project',
  'editorial',
  'product_photo',
  'designer_concept',
  'member_post',
  'ai_concept',
]);
export type StudioContentKind = z.infer<typeof StudioContentKind>;

/** The one tag a design's detail carries (D-TC-77); null for a completed project. */
export const StudioKindTag = z.enum([
  'sample',
  'licensed',
  'tatva_editorial',
  'product_photo',
  'concept',
  'ai_concept',
]);
export type StudioKindTag = z.infer<typeof StudioKindTag>;

/** Who made it (D-TC-79): a professional, a licensed source, or AI (never a person). */
export const StudioCredit = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('professional'),
      role: z.literal('photo'),
      name: z.string().min(1),
      slug: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('source'),
      source_name: z.string().min(1),
      /** The licence's attribution text, verbatim. */
      text: z.string().min(1),
      /** Only when the licence requires attribution and names a link (opened outside the app). */
      url: z.string().url().nullable(),
    })
    .strict(),
  z.object({ kind: z.literal('ai') }).strict(),
]);
export type StudioCredit = z.infer<typeof StudioCredit>;

/** `GET /studio/designs/{id}/attribution` (D-TC-78 to D-TC-81). */
export const StudioDesignAttribution = z
  .object({
    design_id: id,
    content_kind: StudioContentKind,
    tag: StudioKindTag.nullable(),
    credit: StudioCredit,
    /** From `studio.rights_line` (D-TC-80); null while it is off. */
    rights_line: z.string().min(1).max(120).nullable(),
    /** Each true only when its fact exists (D-TC-81); both false today. */
    badges: z.object({ reviewed: z.boolean(), site_verified_sizes: z.boolean() }).strict(),
  })
  .strict();
export type StudioDesignAttribution = z.infer<typeof StudioDesignAttribution>;

/**
 * `GET /studio/designs/{id}/community` (D-TC-82): `saved` is the viewer's own boards; the counts
 * and `liked` are constants until Phases 6 and 8 add their maintained columns.
 */
export const StudioDesignCommunity = z
  .object({
    likes_count: z.number().int().min(0),
    liked: z.boolean(),
    comments_count: z.number().int().min(0),
    saved: z.boolean(),
  })
  .strict();
export type StudioDesignCommunity = z.infer<typeof StudioDesignCommunity>;

/**
 * `GET /studio/designs/{id}/same-maker` (D-TC-86): other idea designs by the same professional, one
 * per project, at most `studio.feed.same_maker_limit` (the schema caps it at 12); each item exactly
 * as `GET /studio/designs` serves it. A library design answers an empty list.
 */
export const StudioSameMakerList = z.object({ data: z.array(StudioDesign).max(12) }).strict();
export type StudioSameMakerList = z.infer<typeof StudioSameMakerList>;

/** `studio.rights_line` setting (seed 025, D-TC-80): strings PROPOSED for counsel; off by default. */
export const StudioRightsLineSetting = z
  .object({
    enabled: z.boolean(),
    licensed: z.string().min(1).max(120),
    portfolio: z.string().min(1).max(120),
  })
  .passthrough();
export type StudioRightsLineSetting = z.infer<typeof StudioRightsLineSetting>;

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
    /** TC-15 (D-EV-03): as `StudioDesignsQuery.real_projects_only`. */
    real_projects_only: z.boolean().optional(),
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
// Search and discovery across the Studio (Track C Part 4, TC-4b; D-TC-60 to D-TC-73). New shapes on
// new routes only: `POST /studio/search` and every other existing route keep their shapes (D-FO-06).
// Search text travels only in a body; a chip in a query string is a dictionary key, never free text.
// ---------------------------------------------------------------------------------------------

/** The chip kinds of the search dictionary (as `Chip.kind`). */
export const ChipKind = z.enum([
  'room',
  'style',
  'trade',
  'area',
  'material',
  'furniture',
  'lighting',
  'feature',
  'theme',
  'colour_family',
]);
export type ChipKind = z.infer<typeof ChipKind>;

/**
 * A chip key `kind:slug` (D-TC-61), at most 60 characters. The pattern refuses a phone number, an
 * email, a URL and free text, so a key may travel in a query string and in an event.
 */
export const ChipKey = z
  .string()
  .max(60)
  .regex(
    /^(room|style|trade|area|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]{1,48}(?:[_-][a-z0-9]{1,48}){0,8}$/,
  );
export type ChipKey = z.infer<typeof ChipKey>;

/** A chip as the app sends it; the server re-validates it against the dictionary. */
export const ChipRef = z
  .object({
    kind: ChipKind,
    slug: z
      .string()
      .max(50)
      .regex(/^[a-z0-9]+([_-][a-z0-9]+)*$/),
  })
  .strict();
export type ChipRef = z.infer<typeof ChipRef>;

export const StudioFindScope = z.enum(['designs', 'people']);
export type StudioFindScope = z.infer<typeof StudioFindScope>;

/**
 * Body of `POST /studio/find` (D-TC-60): text, chips and a Studio category, at least one of them.
 * `scope` is `designs` (idea and library designs) or `people` (verified professionals by business
 * name; chips and category are ignored there). A later page sends the same body with the cursor.
 */
export const StudioFindBody = z
  .object({
    q: SearchText.optional(),
    chips: z.array(ChipRef).max(12).optional(),
    category: slug.optional(),
    scope: StudioFindScope.default('designs'),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.number().int().min(1).max(STUDIO_PAGE.max).optional(),
    /** TC-15 (D-EV-03): as `StudioDesignsQuery.real_projects_only`; the people scope ignores it. */
    real_projects_only: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.q !== undefined || (b.chips?.length ?? 0) > 0 || b.category !== undefined, {
    message: 'empty',
  });
export type StudioFindBody = z.infer<typeof StudioFindBody>;

/** The designs scope answer: both design kinds, best text match first, then newest. */
export const StudioFindDesigns = z
  .object({
    scope: z.literal('designs'),
    data: z.array(StudioFeedItem),
    next_cursor: z.string().nullable(),
    meta: z
      .object({
        /** What the search used, in order (at most 12): chips from the text and the sent chips. */
        interpreted: z.array(Chip).max(12),
        /** The words left for text matching, normalised; empty for a chip-only search. */
        residual: z.string().max(100),
        result_count: z.number().int().min(0),
        truncated: z.boolean(),
        /** Sent chips the dictionary does not know (a count, never the values). */
        dropped_count: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();
export type StudioFindDesigns = z.infer<typeof StudioFindDesigns>;

/** The people scope answer: discovery's professional cards, nothing more (D-TC-64). */
export const StudioFindPeople = z
  .object({
    scope: z.literal('people'),
    data: z.array(ProfessionalCard),
    next_cursor: z.string().nullable(),
  })
  .strict();
export type StudioFindPeople = z.infer<typeof StudioFindPeople>;

export const StudioFindResult = z.discriminatedUnion('scope', [
  StudioFindDesigns,
  StudioFindPeople,
]);
export type StudioFindResult = z.infer<typeof StudioFindResult>;

/**
 * `GET /studio/search/suggest?q=` (D-TC-65): 1 to 40 letters, spaces and hyphens. Digits are
 * refused, so no phone number can be typed into a URL.
 */
export const StudioSuggestQuery = z
  .object({
    q: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[\p{L}\p{M} -]+$/u, { message: 'letters_spaces_hyphens_only' }),
  })
  .strict();
export type StudioSuggestQuery = z.infer<typeof StudioSuggestQuery>;

/** One suggestion: a dictionary chip, or a Studio category (which sets the category, not a chip). */
export const StudioSuggestion = z
  .object({
    kind: z.union([ChipKind, z.literal('studio_category')]),
    slug: z.string(),
    label: z.string(),
  })
  .strict();
export type StudioSuggestion = z.infer<typeof StudioSuggestion>;

export const StudioSuggestList = z.object({ data: z.array(StudioSuggestion).max(20) }).strict();
export type StudioSuggestList = z.infer<typeof StudioSuggestList>;

/** Popular and related searches (D-TC-66, D-TC-67): chips only, never counts, never text. */
export const StudioChipList = z.object({ data: z.array(Chip).max(12) }).strict();
export type StudioChipList = z.infer<typeof StudioChipList>;

/** `GET /studio/search/related?chips=`: 1 to 12 chip keys (repeat the parameter). */
export const StudioRelatedQuery = z
  .object({
    chips: z
      .union([ChipKey, z.array(ChipKey)])
      .transform((v) => (Array.isArray(v) ? v : [v]))
      .pipe(z.array(ChipKey).min(1).max(12)),
  })
  .strict();
export type StudioRelatedQuery = z.infer<typeof StudioRelatedQuery>;

/** `GET /studio/categories/{slug}` (ST-04, D-TC-68): the category page's header and room chips. */
export const StudioCategoryPage = z
  .object({
    id,
    slug: z.string(),
    name: z.string(),
    descriptor: z.string().nullable(),
    rooms: z.array(RoomType),
  })
  .strict();
export type StudioCategoryPage = z.infer<typeof StudioCategoryPage>;

/** `GET /studio/facets?category=` (D-TC-69): 404 while `features.studio_facets` is off. */
export const StudioFacetsQuery = z.object({ category: slug.optional() }).strict();
export type StudioFacetsQuery = z.infer<typeof StudioFacetsQuery>;

/**
 * Where an option comes from: a confirmed tag (`tagged`), a word in the description (`mentioned`,
 * only with the founder's yes, TC4-Q1) or the photo's measured colours (`measured`).
 */
export const FacetBasis = z.enum(['tagged', 'mentioned', 'measured']);
export type FacetBasis = z.infer<typeof FacetBasis>;

export const StudioFacets = z
  .object({
    groups: z
      .array(
        z
          .object({
            kind: z.enum(['material', 'colour']),
            options: z
              .array(z.object({ slug: z.string(), label: z.string(), basis: FacetBasis }).strict())
              .min(1),
          })
          .strict(),
      )
      .max(2),
  })
  .strict();
export type StudioFacets = z.infer<typeof StudioFacets>;

/** `studio.search` setting (seed 024). Values PROPOSED. */
export const StudioSearchSetting = z
  .object({
    suggest_limit: z.number().int().min(1).max(20),
    popular_limit: z.number().int().min(0).max(12),
    popular_window_days: z.number().int().min(1).max(365),
    min_count: z.number().int().min(1),
    related_limit: z.number().int().min(0).max(12),
  })
  .passthrough();
export type StudioSearchSetting = z.infer<typeof StudioSearchSetting>;

/** `studio.search.popular` (written by J-37): chip keys with counts rounded down to 10. */
export const StudioSearchPopularSetting = z
  .object({
    generated_at: z.string().nullable(),
    chips: z.array(z.object({ key: ChipKey, count: z.number().int().min(0) }).strict()).max(12),
  })
  .passthrough();
export type StudioSearchPopularSetting = z.infer<typeof StudioSearchPopularSetting>;

/** `studio.facets` (seed 024): the interim word list (off until TC4-Q1), measured colours. */
export const StudioFacetsSetting = z
  .object({
    material_words: z.boolean(),
    colour_derived: z.boolean(),
    colour_min_share: z.number().gt(0).max(1),
  })
  .passthrough();
export type StudioFacetsSetting = z.infer<typeof StudioFacetsSetting>;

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

/**
 * TC-15 (D-EV-03): a signed-in member's Studio choices, `GET` and `PUT /studio/preferences`.
 * "Real projects only" keeps to completed projects by real professionals, decided from facts (the
 * design's kind, the seed flag, the sample professional, the file's source, the project's AI edit),
 * never from a stored label: library designs (licensed, editorial, product photos, concepts) and AI
 * concepts are left out. Off by default.
 */
export const StudioPreferences = z.object({ real_projects_only: z.boolean() }).strict();
export type StudioPreferences = z.infer<typeof StudioPreferences>;
