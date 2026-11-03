import { SearchText } from './discovery';
import { Chip, Idea, IdeaColour } from './ideas';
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
