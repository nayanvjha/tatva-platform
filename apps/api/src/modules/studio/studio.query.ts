import type { RoomType } from '@tatva/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  IDEA_COLUMNS,
  IDEA_JOINS,
  designNotHidden,
  ideaConditions,
  type IdeaRow,
} from '../ideas/ideas.query';
import { facetPredicate, type FacetFilter } from './facets.query';

/**
 * Design Studio reads (28-DESIGN-STUDIO doc 09). A design is published, of the `idea` kind (the only
 * kind Phase 1 reads, DS-02), in an active category, and its photo is eligible: the rule lives in the
 * `ideas_eligible` view (0028, D-TC-21) and is never repeated here (DS-03). Blocks are applied per
 * viewer with the Ideas condition (both ways). Order: newest publication first, then id; nothing
 * personal. The keyset is `(published_at, id)`, both descending; the timestamp travels as PostgreSQL
 * text so microseconds survive.
 *
 * Speed (TC2.1, D-TC-12, backlog C-BL-01): the page is chosen from `studio_designs` by its own
 * partial indexes, each candidate is checked against `ideas_eligible` by primary key, and only the
 * page's rows get `is_main` and `pro_newest` (the `ideas` view's two windows, computed here for those
 * rows alone with the view's own definitions). Joining the `ideas` view instead ranked every eligible
 * photo on each request, because a filter on one photo cannot pass a window function.
 */

export interface StudioFilters {
  category: string | null;
  rooms: readonly RoomType[];
  styles: readonly string[];
  /** Studio search only (TC2.3): a trade chip and area chips, applied to the source photo. */
  trade?: string | null;
  localities?: readonly string[];
  /**
   * TC-15 (D-EV-03): "Real projects only". Set only when on, so every other request's SQL and
   * cursor binding stay exactly as before.
   */
  realOnly?: boolean;
}

/**
 * "Real projects only" (TC-15, D-EV-03) inside the eligibility check (alias `i` for the photo, `d`
 * for the design): a completed project by a real professional, from the facts the label suite reads
 * (D-TC-117), never a stored label. Not a seed design, not a sample professional's photo, not an AI
 * output file and not from an AI-edited project (the view already leaves those out; it is repeated
 * so the rule stands on its own). Library designs are left out by the callers.
 */
const REAL_ONLY = sql`
  AND NOT d.is_seed AND NOT i.is_sample
  AND NOT EXISTS (SELECT 1 FROM files rf WHERE rf.id = i.file_id AND rf.source_kind = 'ai_output')
  AND NOT EXISTS (SELECT 1 FROM portfolio_projects rp WHERE rp.id = i.project_id AND rp.ai_edited)`;

export interface StudioPosition {
  publishedAt: string;
  id: string;
}

export type StudioRow = IdeaRow & {
  design_id: string;
  design_title: string;
  design_summary: string | null;
  design_is_seed: boolean;
  design_published_k: string;
  design_published_at: string | Date;
  category_slug: string;
  category_name: string;
};

export type StudioDetailRow = StudioRow & {
  category_id_k: string;
  dominant_colours: { hex: string; weight: number }[] | null;
};

const ORDER = sql.raw('ORDER BY i.design_published_at DESC, i.design_id DESC');

/**
 * Studio search only (TC-4b, D-TC-62, C-BL-03): a room chip also matches a design filed in a Studio
 * category for exactly that one room ("pooja" finds the Pooja corners). Feeds never widen.
 */
export interface CandidateOptions {
  widenRooms?: boolean;
  /** `POST /studio/find` only, while `features.studio_facets` is on (TC4.4, D-TC-69). */
  facets?: FacetFilter | null;
  /** TC-6a (D-TC-93): leave out what the viewer marked "Not for me" (discovery reads only). */
  hidden?: boolean;
}

/**
 * The widened room condition inside the eligibility check: the photo's room, or the design's
 * one-room category (alias `c`), as plan 5.1.
 */
function widenedRooms(rooms: readonly RoomType[]): SQL {
  const list = sql.join(
    rooms.map((r) => sql`${r}`),
    sql`, `,
  );
  return sql`AND (i.room_type::text IN (${list})
                  OR (cardinality(c.room_types) = 1 AND c.room_types[1]::text IN (${list})))`;
}

/** Published designs in an active category whose photo is eligible and matches the filters. */
function candidates(
  filters: StudioFilters,
  viewer: string | null,
  designId: string | null = null,
  options: CandidateOptions = {},
): SQL {
  const category = filters.category ? sql`AND c.slug = ${filters.category}` : sql``;
  const one = designId ? sql`AND d.id = ${designId}::uuid` : sql``;
  // Without the widening the SQL text is exactly what the frozen routes have always run.
  const widen = options.widenRooms === true && filters.rooms.length > 0;
  return sql`
    SELECT d.id AS design_id, d.portfolio_image_id AS design_image_id, d.title AS design_title,
           d.summary AS design_summary, d.is_seed AS design_is_seed,
           d.published_at AS design_published_at, d.category_id AS design_category_id,
           c.slug::text AS category_slug, c.name AS category_name, d.search_text AS design_search_text
      FROM studio_designs d
      JOIN studio_categories c ON c.id = d.category_id AND c.status = 'active'
     WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
       ${category} ${one}
       AND EXISTS (SELECT 1 FROM ideas_eligible i
                    WHERE i.idea_id = d.portfolio_image_id
                      AND ${ideaConditions(
                        {
                          rooms: widen ? [] : filters.rooms,
                          styles: filters.styles,
                          category: filters.trade ?? null,
                          localities: filters.localities ?? [],
                          pairsOnly: false,
                        },
                        viewer,
                        null,
                        { hidden: options.hidden === true },
                      )} ${widen ? widenedRooms(filters.rooms) : sql``}
                      ${facetPredicate(options.facets, sql.raw('i.file_id'), sql.raw('d.search_text'))}
                      ${filters.realOnly === true ? REAL_ONLY : sql``})`;
}

/**
 * The page's rows with their photo, shaped like an `ideas` row: `is_main` and `pro_newest` are the
 * view's windows (0028) evaluated for these rows only, over the same eligible set. The photo is read
 * with a LATERAL lookup by primary key, kept per row by `LIMIT 1` (ids are unique, so it changes no
 * result): a plain join let the planner hash the whole eligible set for a one-row detail (TC2.1 load
 * run, 118 ms).
 */
function decorate(page: SQL): SQL {
  return sql`
    SELECT e.*, p.*,
           (e.idea_id = (SELECT e2.idea_id FROM ideas_eligible e2
                          WHERE e2.project_id = e.project_id
                          ORDER BY e2.is_cover DESC, e2.sort_order, e2.idea_id
                          LIMIT 1)) AS is_main,
           (SELECT max(e3.published_at) FROM ideas_eligible e3
             WHERE e3.professional_id = e.professional_id) AS pro_newest
      FROM (${page}) p
      CROSS JOIN LATERAL (SELECT * FROM ideas_eligible le WHERE le.idea_id = p.design_image_id LIMIT 1) e`;
}

const DESIGN_COLUMNS = sql`
  i.design_id, i.design_title, i.design_summary, i.design_is_seed,
  i.design_published_at::text AS design_published_k, i.design_published_at,
  i.category_slug, i.category_name`;

/** One feed page (limit + 1 rows, to know whether a next page exists); `exclude` drops one design. */
export function studioFeedQuery(
  filters: StudioFilters,
  viewer: string | null,
  after: StudioPosition | null,
  limit: number,
  exclude: string | null = null,
): SQL {
  const keyset = after
    ? sql`AND (d.design_published_at, d.design_id) < (${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  const without = exclude ? sql`AND d.design_id <> ${exclude}::uuid` : sql``;
  const page = sql`
    SELECT * FROM (${candidates(filters, viewer, null, { hidden: true })}) d
     WHERE TRUE ${keyset} ${without}
     ORDER BY d.design_published_at DESC, d.design_id DESC
     LIMIT ${limit + 1}`;
  return sql`
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}
      FROM (${decorate(page)}) i ${IDEA_JOINS}
     ${ORDER}`;
}

/** One design with its colours, or nothing (unknown, unpublished, ineligible or blocked alike). */
export function studioDetailQuery(id: string, viewer: string | null): SQL {
  const one = candidates({ category: null, rooms: [], styles: [] }, viewer, id);
  return sql`
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}, i.design_category_id AS category_id_k, ff.dominant_colours
      FROM (${decorate(one)}) i ${IDEA_JOINS}
      LEFT JOIN file_features ff ON ff.file_id = i.file_id`;
}

export interface StudioSearchPosition {
  /** The text score as PostgreSQL numeric text (exact, so the keyset never skips or repeats). */
  score: string;
  publishedAt: string;
  id: string;
}

/**
 * One Studio search page (TC2.3, D-TC-13): the eligible, filtered designs whose search text matches
 * `text` by word similarity (`<%`, threshold set by the caller for the transaction, as MB-5), best
 * score first (rounded to six places), then newest, then id. A chip-only search scores 0 everywhere,
 * so it is the Studio feed order. `total` counts every match. Room chips widen to one-room Studio
 * categories (TC-4b, D-TC-62); the shape is unchanged.
 */
export function studioSearchQuery(
  filters: StudioFilters,
  viewer: string | null,
  text: string,
  after: StudioSearchPosition | null,
  limit: number,
): SQL {
  const hasText = text.length > 0;
  const score = hasText
    ? sql`round(word_similarity(${text}, c.design_search_text)::numeric, 6)`
    : sql`0::numeric`;
  const match = hasText ? sql`AND ${text} <% c.design_search_text` : sql``;
  const keyset = after
    ? sql`AND (s.score, s.design_published_at, s.design_id)
              < (${after.score}::numeric, ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  const page = sql`
    SELECT * FROM matched s WHERE TRUE ${keyset}
     ORDER BY s.score DESC, s.design_published_at DESC, s.design_id DESC
     LIMIT ${limit + 1}`;
  return sql`
    WITH matched AS (
      SELECT c.*, ${score} AS score, count(*) OVER () AS total
        FROM (${candidates(filters, viewer, null, { widenRooms: true, hidden: true })}) c
       WHERE TRUE ${match}
    )
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}, i.total, i.score::text AS score_k
      FROM (${decorate(page)}) i ${IDEA_JOINS}
     ORDER BY i.score DESC, i.design_published_at DESC, i.design_id DESC`;
}

/**
 * The published `idea` designs (in active categories) over a page of photos, for the one Canvas feed
 * (D-TC-10). At most one per photo (`studio_designs_image_uq`). The photos are already eligible and
 * already pass the viewer's blocks: they come from the Ideas feed page.
 */
export function designsForPhotosQuery(photoIds: readonly string[]): SQL {
  return sql`
    SELECT d.portfolio_image_id AS design_image_id, d.id AS design_id, d.title AS design_title,
           d.summary AS design_summary, d.is_seed AS design_is_seed,
           d.published_at AS design_published_at, d.published_at::text AS design_published_k,
           c.slug::text AS category_slug, c.name AS category_name
      FROM studio_designs d
      JOIN studio_categories c ON c.id = d.category_id AND c.status = 'active'
     WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
       AND d.portfolio_image_id IN (${sql.join(
         photoIds.map((id) => sql`${id}::uuid`),
         sql`, `,
       )})`;
}

export type DesignForPhotoRow = Pick<
  StudioRow,
  | 'design_id'
  | 'design_title'
  | 'design_summary'
  | 'design_is_seed'
  | 'design_published_at'
  | 'design_published_k'
  | 'category_slug'
  | 'category_name'
> & { design_image_id: string };

/** Active categories in their order. */
export const studioCategoriesQuery = sql`
  SELECT slug::text AS slug, name, descriptor FROM studio_categories
   WHERE status = 'active' ORDER BY sort_order, name`;

/** Whether an active category has this slug (an unknown slug is a 400, not an empty feed). */
export function studioCategoryExistsQuery(slug: string): SQL {
  return sql`SELECT 1 AS ok FROM studio_categories WHERE slug = ${slug} AND status = 'active'`;
}

// ---------------------------------------------------------------------------------------------
// The mixed Studio feed (TC3.3, D-TC-46). Nothing above changes: the frozen routes keep their
// idea-only queries. The new feed pages over two branches at once: the idea branch is
// `candidates()` as it stands (so an idea design here is exactly the one `GET /studio/designs`
// serves), the library branch is the library module's reader (`library_designs_eligible`). Each
// branch yields `(design_id, design_published_at)`; ids are unique across both because both are
// `studio_designs` rows, so the keyset `(published_at, id)` never repeats or skips.
// ---------------------------------------------------------------------------------------------

export type MixedKind = 'idea' | 'library';

/** TC-6a (D-TC-93): a library design the viewer marked "Not for me" leaves the library branch. */
function libraryNotHidden(viewer: string | null): SQL {
  return viewer ? sql`WHERE ${designNotHidden(viewer, sql.raw('l.design_id'))}` : sql``;
}

export interface MixedRow {
  kind: MixedKind;
  design_id: string;
  design_published_k: string;
}

/**
 * One page of the mixed feed (limit + 1 rows): which designs, of which kind, in published order.
 * `library` null leaves the library branch out (a style filter, D-TC-46). `exclude` drops one design.
 */
export function studioMixedPageQuery(
  filters: StudioFilters,
  viewer: string | null,
  library: SQL | null,
  after: StudioPosition | null,
  limit: number,
  exclude: string | null = null,
): SQL {
  const keyset = after
    ? sql`AND (u.design_published_at, u.design_id) < (${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  const without = exclude ? sql`AND u.design_id <> ${exclude}::uuid` : sql``;
  const libraryBranch = library
    ? sql`UNION ALL
          SELECT 'library'::text AS kind, l.design_id, l.design_published_at FROM (${library}) l
           ${libraryNotHidden(viewer)}`
    : sql``;
  return sql`
    SELECT u.kind, u.design_id, u.design_published_at::text AS design_published_k
      FROM (SELECT 'idea'::text AS kind, c.design_id, c.design_published_at
              FROM (${candidates(filters, viewer, null, { hidden: true })}) c
            ${libraryBranch}) u
     WHERE TRUE ${keyset} ${without}
     ORDER BY u.design_published_at DESC, u.design_id DESC
     LIMIT ${limit + 1}`;
}

/** The idea designs with these ids, shaped exactly as the Studio feed shapes them (any order). */
export function studioIdeaDesignsQuery(ids: readonly string[], viewer: string | null): SQL {
  const page = sql`
    SELECT * FROM (${candidates({ category: null, rooms: [], styles: [] }, viewer)}) d
     WHERE d.design_id IN (${sql.join(
       ids.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})`;
  return sql`
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}
      FROM (${decorate(page)}) i ${IDEA_JOINS}`;
}

// ---------------------------------------------------------------------------------------------
// One search over both design kinds (TC-4b, D-TC-60, D-TC-63). The idea branch is `candidates()`
// with the room widening, scored exactly as `studioSearchQuery` scores it; the library branch comes
// from `LibraryReader.search` (null when a style, trade or area chip is present: library designs
// have none). Each branch yields `(kind, design_id, design_published_at, score)`; the keyset is
// `(score, published_at, id)`, all descending, and `total` counts every match before the keyset.
// Facet predicates (TC4.4) join both branches, inside each kind's eligibility.
// ---------------------------------------------------------------------------------------------

export interface FindRow extends MixedRow {
  score_k: string;
  total: string | number;
}

/** The text score of one search text column, as `studioSearchQuery` computes it. */
export function textScore(text: string, column: SQL): SQL {
  return text.length > 0
    ? sql`round(word_similarity(${text}, ${column})::numeric, 6)`
    : sql`0::numeric`;
}

/** The text match on one search text column (empty for a chip-only search). */
export function textMatch(text: string, column: SQL): SQL {
  return text.length > 0 ? sql`AND ${text} <% ${column}` : sql``;
}

/** One page of `POST /studio/find` (limit + 1 rows), both kinds, best score first. */
export function studioFindQuery(
  filters: StudioFilters,
  viewer: string | null,
  library: SQL | null,
  text: string,
  after: StudioSearchPosition | null,
  limit: number,
  facets: FacetFilter | null = null,
): SQL {
  const column = sql.raw('c.design_search_text');
  const libraryBranch = library
    ? sql`UNION ALL
          SELECT 'library'::text AS kind, l.design_id, l.design_published_at, l.score FROM (${library}) l
           ${libraryNotHidden(viewer)}`
    : sql``;
  const keyset = after
    ? sql`AND (u.score, u.design_published_at, u.design_id)
              < (${after.score}::numeric, ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  return sql`
    WITH u AS (
      SELECT x.*, count(*) OVER () AS total
        FROM (SELECT 'idea'::text AS kind, c.design_id, c.design_published_at,
                     ${textScore(text, column)} AS score
                FROM (${candidates(filters, viewer, null, { widenRooms: true, facets, hidden: true })}) c
               WHERE TRUE ${textMatch(text, column)}
              ${libraryBranch}) x
    )
    SELECT u.kind, u.design_id, u.design_published_at::text AS design_published_k,
           u.score::text AS score_k, u.total
      FROM u
     WHERE TRUE ${keyset}
     ORDER BY u.score DESC, u.design_published_at DESC, u.design_id DESC
     LIMIT ${limit + 1}`;
}

/** One active Studio category with its rooms, for ST-04 (D-TC-68). */
export function studioCategoryPageQuery(slug: string): SQL {
  return sql`
    SELECT id, slug::text AS slug, name, descriptor, to_json(room_types::text[]) AS rooms
      FROM studio_categories WHERE slug = ${slug} AND status = 'active'`;
}

/**
 * The files and search texts of every eligible design of both kinds (TC4.4, D-TC-69), for the facet
 * options: the idea branch is `candidates()` (with the viewer's blocks), the library branch the
 * reader's `files(category)`. Rows `(file_id, text)`.
 */
export function studioEligibleFilesQuery(
  category: string | null,
  viewer: string | null,
  library: SQL,
): SQL {
  return sql`
    SELECT ei.file_id, c.design_search_text AS text
      FROM (${candidates({ category, rooms: [], styles: [] }, viewer)}) c
      JOIN ideas_eligible ei ON ei.idea_id = c.design_image_id
    UNION ALL
    SELECT l.file_id, l.text FROM (${library}) l`;
}

// ---------------------------------------------------------------------------------------------
// The detail page (Track C Part 5, TC-5b; D-TC-76, D-TC-82, D-TC-86). Nothing above changes, so the
// frozen routes' SQL text is unchanged; the new reads call `candidates()` without the widening.
// ---------------------------------------------------------------------------------------------

/** The provenance of one idea design's photo: its file's source kind and its project's AI flag. */
export interface StudioKindRow {
  file_source_kind: 'user_upload' | 'ai_output' | 'licensed' | 'tatva_owned';
  ai_edited: boolean;
}

/** The facts `contentKind` reads for an idea design (the caller has already proved it visible). */
export function studioDesignKindQuery(id: string): SQL {
  return sql`
    SELECT f.source_kind::text AS file_source_kind, pp.ai_edited
      FROM studio_designs d
      JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
      JOIN portfolio_projects pp ON pp.id = pi.project_id
      JOIN files f ON f.id = pi.file_id
     WHERE d.id = ${id}::uuid AND d.source_kind = 'idea'`;
}

/**
 * Whether the viewer has this photo on any of their own live boards: the rule of
 * `GET /boards/saved-in` (`BoardsService.savedIn`), as one EXISTS.
 */
export function studioSavedQuery(viewer: string, portfolioImageId: string): SQL {
  return sql`
    SELECT EXISTS (SELECT 1 FROM board_items bi JOIN boards b ON b.id = bi.board_id
                    WHERE b.owner_user_id = ${viewer}::uuid AND b.deleted_at IS NULL
                      AND bi.portfolio_image_id = ${portfolioImageId}::uuid) AS saved`;
}

/** TC-15 (D-EV-02): the same rule for a library design on any of the viewer's live boards. */
export function studioLibrarySavedQuery(viewer: string, designId: string): SQL {
  return sql`
    SELECT EXISTS (SELECT 1 FROM board_items bi JOIN boards b ON b.id = bi.board_id
                    WHERE b.owner_user_id = ${viewer}::uuid AND b.deleted_at IS NULL
                      AND bi.studio_design_id = ${designId}::uuid) AS saved`;
}

/**
 * "From {first}" (D-TC-86, TC5-PLAN 5.3): other published idea designs by the design's professional,
 * never from its own project, at most `perProject` per project, in tiers (0 same room, 1 a shared
 * active style, 2 same trade, 3 same area, 4 the rest of the maker's work), then published order.
 * Rows are shaped as `studioFeedQuery` shapes them, so each item is what `GET /studio/designs`
 * serves. Blocks apply through `candidates()`; the maker's designs are filtered before `decorate`,
 * driven from the maker's projects and photos (tables, by index, with the base row's ids as
 * parameters), so only the maker's rows are checked against `ideas_eligible`; tiers and the
 * per-project rank read the eligible row by primary key, and only the page (at most `limit` rows)
 * gets `decorate`'s window lookups; the base row is read by primary key with a LATERAL lookup, as `decorate` does
 * (TC5.5: a plain join to the view hashed the whole eligible set, 62 ms of a 100 ms plan).
 */
export function studioSameMakerQuery(
  id: string,
  viewer: string | null,
  caps: { perProject: number; limit: number },
): SQL {
  const all = { category: null, rooms: [], styles: [] };
  return sql`
    WITH base AS (
      SELECT p.design_id, e.professional_id, e.project_id, e.room_type, e.category_id, e.locality_id
        FROM (${candidates(all, viewer, id)}) p
        CROSS JOIN LATERAL (SELECT * FROM ideas_eligible be
                             WHERE be.idea_id = p.design_image_id LIMIT 1) e
    ),
    mine AS (
      SELECT c.* FROM (${candidates(all, viewer, null, { hidden: true })}) c
       WHERE c.design_image_id IN (
               SELECT mi.id FROM portfolio_projects mp
                 JOIN portfolio_images mi ON mi.project_id = mp.id
                WHERE mp.professional_id = (SELECT professional_id FROM base)
                  AND mp.id <> (SELECT project_id FROM base))
         AND c.design_id <> (SELECT design_id FROM base)
    ),
    cand AS (
      SELECT m.*, e.project_id AS rank_project_id,
             CASE WHEN b.room_type IS NOT NULL AND e.room_type = b.room_type THEN 0
                  WHEN EXISTS (SELECT 1 FROM portfolio_project_styles s1
                                 JOIN portfolio_project_styles s2 ON s2.style_id = s1.style_id
                                 JOIN styles st ON st.id = s1.style_id AND st.status = 'active'
                                WHERE s1.project_id = e.project_id AND s2.project_id = b.project_id) THEN 1
                  WHEN e.category_id = b.category_id THEN 2
                  WHEN b.locality_id IS NOT NULL AND e.locality_id = b.locality_id THEN 3
                  ELSE 4 END AS tier
        FROM mine m
        CROSS JOIN LATERAL (SELECT * FROM ideas_eligible le
                             WHERE le.idea_id = m.design_image_id LIMIT 1) e
        CROSS JOIN base b
    ),
    ranked AS (
      SELECT c.*, row_number() OVER (PARTITION BY c.rank_project_id
                                     ORDER BY c.tier, c.design_published_at DESC, c.design_id DESC) AS rn
        FROM cand c
    ),
    page AS (
      SELECT * FROM ranked r WHERE r.rn <= ${caps.perProject}
       ORDER BY r.tier, r.design_published_at DESC, r.design_id DESC
       LIMIT ${caps.limit}
    )
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}
      FROM (${decorate(sql`SELECT * FROM page`)}) i ${IDEA_JOINS}
     ORDER BY i.tier, i.design_published_at DESC, i.design_id DESC`;
}
