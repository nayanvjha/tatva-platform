import type { RoomType } from '@tatva/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { IDEA_COLUMNS, IDEA_JOINS, ideaConditions, type IdeaRow } from '../ideas/ideas.query';

/**
 * Design Studio reads (28-DESIGN-STUDIO doc 09). A design is published, of the `idea` kind (the only
 * kind Phase 1 reads, DS-02), in an active category, and its photo is in the `ideas` view: the
 * eligibility rule is the view's and is never repeated here (DS-03). Blocks are applied per viewer
 * with the Ideas condition (both ways). Order: newest publication first, then id; nothing personal.
 * The keyset is `(published_at, id)`, both descending; the timestamp travels as PostgreSQL text so
 * microseconds survive.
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

/** The design part of every Studio read, over the view alias `i` (the Ideas conditions use it). */
function designBase(filters: StudioFilters, viewer: string | null): SQL {
  const category = filters.category ? sql`AND c.slug = ${filters.category}` : sql``;
  return sql`
    SELECT i.*, d.id AS design_id, d.title AS design_title, d.summary AS design_summary,
           d.is_seed AS design_is_seed, d.published_at AS design_published_at,
           d.category_id AS design_category_id, c.slug::text AS category_slug, c.name AS category_name
      FROM studio_designs d
      JOIN studio_categories c ON c.id = d.category_id AND c.status = 'active'
      JOIN ideas i ON i.idea_id = d.portfolio_image_id
     WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
       AND ${ideaConditions(
         {
           rooms: filters.rooms,
           styles: filters.styles,
           category: null,
           localities: [],
           pairsOnly: false,
         },
         viewer,
       )}
       ${category}`;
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
    ? sql`WHERE (i.design_published_at, i.design_id) < (${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  const without = exclude
    ? after
      ? sql`AND i.design_id <> ${exclude}::uuid`
      : sql`WHERE i.design_id <> ${exclude}::uuid`
    : sql``;
  return sql`
    WITH base AS (${designBase(filters, viewer)}),
    page AS (
      SELECT * FROM base i ${keyset} ${without}
       ${ORDER}
       LIMIT ${limit + 1}
    )
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}
      FROM page i ${IDEA_JOINS}
     ${ORDER}`;
}

/** One design with its colours, or nothing (unknown, unpublished, ineligible or blocked alike). */
export function studioDetailQuery(id: string, viewer: string | null): SQL {
  return sql`
    WITH base AS (${designBase({ category: null, rooms: [], styles: [] }, viewer)} AND d.id = ${id}::uuid)
    SELECT ${IDEA_COLUMNS}, ${DESIGN_COLUMNS}, i.design_category_id AS category_id_k, ff.dominant_colours
      FROM base i ${IDEA_JOINS}
      LEFT JOIN file_features ff ON ff.file_id = i.file_id`;
}

/** Active categories in their order. */
export const studioCategoriesQuery = sql`
  SELECT slug::text AS slug, name, descriptor FROM studio_categories
   WHERE status = 'active' ORDER BY sort_order, name`;

/** Whether an active category has this slug (an unknown slug is a 400, not an empty feed). */
export function studioCategoryExistsQuery(slug: string): SQL {
  return sql`SELECT 1 AS ok FROM studio_categories WHERE slug = ${slug} AND status = 'active'`;
}
