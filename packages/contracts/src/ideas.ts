import { SearchText } from './discovery';
import { ImagePair, RoomType } from './portfolio';
import { z } from './zod';

/**
 * Ideas (MB-4, Batch A18 feed and detail, 21/08 C.1): published portfolio photos of verified
 * professionals in a published, non-personal order (Canvas rule 1, Ideas study 7.4). Search and
 * related ideas are MB-5. Every read selects from the `ideas` view (eligibility in one place).
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const slug = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const IDEAS_PAGE = {
  default: 20,
  max: 50,
  max_rooms: 13,
  max_styles: 2,
  max_localities: 5,
} as const;

/** One query value or a repeated one (`room=kitchen&room=living`) as an array. */
const rooms = z
  .union([RoomType, z.array(RoomType)])
  .transform((v) => (Array.isArray(v) ? v : [v]))
  .pipe(z.array(RoomType).max(IDEAS_PAGE.max_rooms))
  .optional();
const slugs = (max: number) =>
  z
    .union([slug, z.array(slug)])
    .transform((v) => (Array.isArray(v) ? v : [v]))
    .pipe(z.array(slug).max(max))
    .optional();

/** A style a professional may tag (GET /taxonomy/styles: active styles only). */
export const Style = z
  .object({
    id,
    slug: z.string(),
    name: z.string(),
    /** Tatva-written plain description (at most 200 characters), shown next to style chips. */
    descriptor: z.string().nullable(),
  })
  .strict();
export type Style = z.infer<typeof Style>;

export const StyleList = z.object({ data: z.array(Style) }).strict();
export type StyleList = z.infer<typeof StyleList>;

/** GET /ideas. Filters are enums and slugs only (no free text in a URL, MVP-D-077). */
export const IdeasQuery = z
  .object({
    room: rooms,
    style: slugs(IDEAS_PAGE.max_styles),
    category: slug.optional(),
    locality: slugs(IDEAS_PAGE.max_localities),
    pairs_only: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    /** Feed cursors are short; a cursor from a search also carries its filters and text (MB-5). */
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(IDEAS_PAGE.max).optional(),
    /**
     * MB-7: `1` asks for the homeowner's saved preferences as a soft filter (the client sends it
     * explicitly, the server never guesses). Ignored for guests, professionals and while
     * `features.canvas_prefs` is off. The published order is unchanged; only the candidate set is.
     * TC-6a (D-TC-94): `2` also applies the chosen materials and colour families (ST-05), only while
     * `features.community` is on, and adds `meta.interests`; installed builds never send it.
     */
    prefs: z.enum(['0', '1', '2']).optional(),
    /**
     * EC-007 tag filters: only Ideas whose project carries the tag match; an untagged project is
     * never guessed in (spec 12.2). Installed builds never send them.
     */
    home_type: z
      .enum(['1bhk', '2bhk', '3bhk', '4bhk_plus', 'independent_house', 'villa'])
      .optional(),
    budget: z.enum(['essential', 'comfort', 'premium', 'luxury']).optional(),
    room_size: z.enum(['compact', 'medium', 'spacious']).optional(),
  })
  .strict();
export type IdeasQuery = z.infer<typeof IdeasQuery>;

/** MB-7: the preferences a feed page was filtered by (OR between rooms and styles). */
export const FeedScope = z
  .object({ room_types: z.array(RoomType).max(3), style_ids: z.array(id).max(3) })
  .strict();
export type FeedScope = z.infer<typeof FeedScope>;

/**
 * A tile image on the immutable public route (MB-2, D-MB2-08): versioned absolute addresses for
 * each rung, never bucket keys. `w400` serves 1x and 2x tiles, `w800` 3x, tablets and detail.
 * A rung that has not been made yet is null (J-33 backfills it); `display` is always present.
 */
export const IdeaImage = z
  .object({
    file_id: id,
    display: z.string().min(1),
    thumb: z.string().nullable(),
    w400: z.string().nullable(),
    w800: z.string().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    placeholder_hash: z.string().nullable(),
    alt: z.string(),
  })
  .strict();
export type IdeaImage = z.infer<typeof IdeaImage>;

/** One colour of the photo, with its colour-family name (never hex only, prompt 05 section 9). */
export const IdeaColour = z
  .object({
    hex: z.string().regex(/^#[0-9a-f]{6}$/),
    weight: z.number(),
    name: z.string().nullable(),
  })
  .strict();
export type IdeaColour = z.infer<typeof IdeaColour>;

export const Idea = z
  .object({
    /** `portfolio_images.id`: the photo is the unit (Ideas study). */
    id,
    project_id: id,
    project_title: z.string(),
    professional: z
      .object({ id, slug: z.string(), display_name: z.string(), verified: z.literal(true) })
      .strict(),
    image: IdeaImage,
    room_type: RoomType.nullable(),
    styles: z.array(z.object({ slug: z.string(), name: z.string() }).strict()).max(2),
    caption: z.string().max(300).nullable(),
    is_main: z.boolean(),
    pair: ImagePair.nullable(),
    published_at: isoInstant,
    /** First-open (0.33.0, D-FO-01): a labelled staging sample; the app and web show "Sample". */
    is_sample: z.boolean(),
  })
  .strict();
export type Idea = z.infer<typeof Idea>;

export const IdeaList = z
  .object({
    data: z.array(Idea),
    next_cursor: z.string().nullable(),
    meta: z
      .object({
        /** Fewer eligible photos than the threshold: notice shown, style filter hidden (60.8). */
        thin_supply: z.boolean(),
        /** At least one style is active: the style chips may show. */
        styles_active: z.boolean(),
        /**
         * MB-7: the preferences applied, or null when none were (not asked, none saved, or not a
         * homeowner). Still set when `widened` is true, so the app can name what was too thin.
         */
        scope: FeedScope.nullable(),
        /** MB-7: the filtered first page was too thin, so this is the whole feed (page 1 only). */
        widened: z.boolean(),
        /**
         * TC-6a (D-TC-94): the chosen materials and colour families applied with `scope`, present
         * only when the request sent `prefs=2` (null when none applied), so installed builds that
         * parse this shape strictly never receive the key.
         */
        interests: z
          .object({
            material_ids: z.array(id).max(20),
            colour_family_ids: z.array(id).max(20),
          })
          .strict()
          .nullable()
          .optional(),
      })
      .strict(),
  })
  .strict();
export type IdeaList = z.infer<typeof IdeaList>;

/** GET /ideas/{id}: the idea plus its colours and the photo's place in the project (C-02). */
export const IdeaDetail = Idea.extend({
  colours: z.array(IdeaColour).max(6),
  position: z.object({ index: z.number().int().min(1), count: z.number().int().min(1) }).strict(),
  category: z.object({ id, slug: z.string(), name: z.string() }).strict(),
  locality: z.object({ id, slug: z.string(), name: z.string() }).strict().nullable(),
}).strict();
export type IdeaDetail = z.infer<typeof IdeaDetail>;

/** `ideas.feed` setting (prompt 05 section 8.2). */
export const IdeasFeedSetting = z
  .object({
    page_size: z.number().int().min(1).max(IDEAS_PAGE.max),
    prefetch_screens: z.number().int().min(1),
    thin_supply_min_per_room: z.number().int().min(0),
  })
  .passthrough();
export type IdeasFeedSetting = z.infer<typeof IdeasFeedSetting>;

// ---------------------------------------------------------------------------------------------
// MB-5 search and related ideas (prompt 06 section 8.3; 21/08 B.2, B.3, C.1)

/** Filters sent with a search, as JSON (the same set as `IdeasQuery`, without paging). */
export const IdeasSearchFilters = z
  .object({
    room: z.array(RoomType).max(IDEAS_PAGE.max_rooms).optional(),
    style: z.array(slug).max(IDEAS_PAGE.max_styles).optional(),
    category: slug.optional(),
    locality: z.array(slug).max(IDEAS_PAGE.max_localities).optional(),
    pairs_only: z.boolean().optional(),
  })
  .strict();
export type IdeasSearchFilters = z.infer<typeof IdeasSearchFilters>;

/**
 * Body of `POST /ideas/search`. The text travels only in a body (MVP-D-077): 2 to 100 characters
 * after normalisation, never six or more digits in a row. A later page sends the same body with the
 * cursor from the previous answer (the cursor is bound to the text and filters).
 */
export const IdeasSearchBody = z
  .object({
    q: SearchText,
    filters: IdeasSearchFilters.optional(),
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.number().int().min(1).max(IDEAS_PAGE.max).optional(),
  })
  .strict();
export type IdeasSearchBody = z.infer<typeof IdeasSearchBody>;

/** A word or phrase the search recognised and used as a filter or a better text term. */
export const Chip = z
  .object({
    kind: z.enum([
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
    ]),
    slug: z.string(),
    label: z.string(),
    source: z.enum(['exact', 'synonym']),
  })
  .strict();
export type Chip = z.infer<typeof Chip>;

export const IdeasSearchResult = z
  .object({
    data: z.array(Idea),
    next_cursor: z.string().nullable(),
    meta: z
      .object({
        thin_supply: z.boolean(),
        styles_active: z.boolean(),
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
export type IdeasSearchResult = z.infer<typeof IdeasSearchResult>;

/** `GET /ideas/{id}/related`: at most 8 ideas in tier order (same room, styles, trade, area). */
export const RelatedIdeas = z
  .object({
    data: z.array(Idea).max(8),
    seed_id: id,
    tiers_used: z.array(z.number().int().min(0).max(3)),
  })
  .strict();
export type RelatedIdeas = z.infer<typeof RelatedIdeas>;

/** `ideas.search` setting (prompt 06 section 8.2). */
export const IdeasSearchSetting = z
  .object({
    min_chars: z.number().int().min(1),
    max_chars: z.number().int().min(2).max(100),
    similarity_threshold: z.number().min(0).max(1),
    word_similarity_threshold: z.number().min(0).max(1),
    statement_timeout_ms: z.number().int().min(100).max(30_000),
  })
  .passthrough();
export type IdeasSearchSetting = z.infer<typeof IdeasSearchSetting>;

/** `ideas.related` setting (prompt 06 section 8.2); `enabled` is the rail's kill switch. */
export const IdeasRelatedSetting = z
  .object({
    per_project: z.number().int().min(1),
    per_professional: z.number().int().min(1),
    page: z.number().int().min(1).max(8),
    enabled: z.boolean(),
  })
  .passthrough();
export type IdeasRelatedSetting = z.infer<typeof IdeasRelatedSetting>;
