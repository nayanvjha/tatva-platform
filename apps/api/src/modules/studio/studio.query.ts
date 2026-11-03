import type { RoomType } from '@tatva/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { IDEA_COLUMNS, IDEA_JOINS, ideaConditions, type IdeaRow } from '../ideas/ideas.query';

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
}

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

/** Published designs in an active category whose photo is eligible and matches the filters. */
function candidates(
  filters: StudioFilters,
  viewer: string | null,
  designId: string | null = null,
): SQL {
  const category = filters.category ? sql`AND c.slug = ${filters.category}` : sql``;
  const one = designId ? sql`AND d.id = ${designId}::uuid` : sql``;
  return sql`
    SELECT d.id AS design_id, d.portfolio_image_id AS design_image_id, d.title AS design_title,
           d.summary AS design_summary, d.is_seed AS design_is_seed,
           d.published_at AS design_published_at, d.category_id AS design_category_id,
           c.slug::text AS category_slug, c.name AS category_name
      FROM studio_designs d
      JOIN studio_categories c ON c.id = d.category_id AND c.status = 'active'
     WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
       ${category} ${one}
       AND EXISTS (SELECT 1 FROM ideas_eligible i
                    WHERE i.idea_id = d.portfolio_image_id
                      AND ${ideaConditions(
                        {
                          rooms: filters.rooms,
                          styles: filters.styles,
                          category: null,
                          localities: [],
                          pairsOnly: false,
                        },
                        viewer,
                      )})`;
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
    SELECT * FROM (${candidates(filters, viewer)}) d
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
