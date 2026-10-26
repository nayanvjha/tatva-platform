import type { RoomType } from '@tatva/contracts';
import type { schema } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';

/**
 * Ideas reads (MB-4). Every query selects from the `ideas` view (0017), which holds the whole
 * eligibility rule; nothing here re-implements it. Blocks are per viewer, so they are applied here
 * (P10 `blocks`, both ways, never saying who blocked whom).
 *
 * Order (21/08 B.1, Ideas study 7.4): main photo first, then each professional's newest
 * publication, then the project's publication, then id; never saves, views or anything personal.
 * The keyset is `(is_main, pro_newest, published_at, idea_id)`, all descending; the timestamps
 * travel in the cursor as PostgreSQL text so microseconds survive (a JavaScript Date would round).
 */

export interface IdeaFilters {
  rooms: readonly RoomType[];
  styles: readonly string[];
  category: string | null;
  localities: readonly string[];
  pairsOnly: boolean;
}

export interface FeedPosition {
  isMain: boolean;
  proNewest: string;
  publishedAt: string;
  id: string;
}

export interface IdeaRow {
  idea_id: string;
  project_id: string;
  project_title: string;
  professional_id: string;
  pro_slug: string;
  pro_name: string;
  room_type: RoomType | null;
  caption: string | null;
  is_main: boolean;
  pro_newest_k: string;
  published_k: string;
  published_at: string | Date;
  pair_role: 'before' | 'after' | null;
  pair_key: string | null;
  pair_with: string | null;
  file: { id: string; variants: schema.FileVariants; variants_meta: schema.FileVariantsMeta };
  file_updated_ms: string | number;
  placeholder_hash: string | null;
  width: number | null;
  height: number | null;
  styles: { slug: string; name: string }[] | null;
  total: string | number;
}

const list = (values: readonly string[]): SQL =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/** The filter and block conditions over the view alias `i`. */
export function ideaConditions(filters: IdeaFilters, viewer: string | null): SQL {
  const parts: SQL[] = [sql`TRUE`];
  if (filters.rooms.length > 0) parts.push(sql`i.room_type::text IN (${list(filters.rooms)})`);
  if (filters.styles.length > 0) {
    parts.push(sql`EXISTS (SELECT 1 FROM portfolio_project_styles ps
                             JOIN styles st ON st.id = ps.style_id
                            WHERE ps.project_id = i.project_id AND st.status = 'active'
                              AND st.slug::text IN (${list(filters.styles)}))`);
  }
  if (filters.category) {
    parts.push(
      sql`i.category_id = (SELECT c.id FROM categories c WHERE c.slug = ${filters.category})`,
    );
  }
  if (filters.localities.length > 0) {
    parts.push(
      sql`i.locality_id IN (SELECT l.id FROM localities l WHERE l.slug IN (${list(filters.localities)}))`,
    );
  }
  if (filters.pairsOnly) parts.push(sql`i.pair_role = 'after'`);
  if (viewer) parts.push(notBlocked(viewer));
  return sql.join(parts, sql` AND `);
}

/** Neither the viewer nor the photo's owner has blocked the other (SAFETY-003, both ways). */
export function notBlocked(viewer: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${viewer} AND b.blocked_user_id = i.owner_user_id)
                             OR (b.blocker_user_id = i.owner_user_id AND b.blocked_user_id = ${viewer}))`;
}

/** Columns every Ideas read returns, joined from the view alias `i`. */
const columns = sql`
  i.idea_id, i.project_id, pp.title AS project_title, i.professional_id,
  pr.slug AS pro_slug, pr.display_name AS pro_name,
  i.room_type, i.caption, i.is_main,
  i.pro_newest::text AS pro_newest_k, i.published_at::text AS published_k, i.published_at,
  i.pair_role, i.pair_key,
  (SELECT p2.id FROM portfolio_images p2
    WHERE i.pair_key IS NOT NULL AND p2.pair_key = i.pair_key AND p2.id <> i.idea_id LIMIT 1) AS pair_with,
  json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta) AS file,
  (extract(epoch FROM f.updated_at) * 1000)::bigint AS file_updated_ms,
  f.placeholder_hash, f.width, f.height,
  (SELECT json_agg(json_build_object('slug', st.slug::text, 'name', st.name) ORDER BY st.sort_order, st.name)
     FROM portfolio_project_styles ps JOIN styles st ON st.id = ps.style_id
    WHERE ps.project_id = i.project_id AND st.status = 'active') AS styles`;

const joins = sql`
  JOIN portfolio_projects pp ON pp.id = i.project_id
  JOIN professionals pr ON pr.id = i.professional_id
  JOIN files f ON f.id = i.file_id`;

/**
 * One feed page (limit + 1 rows, to know whether a next page exists). The page is cut inside the
 * CTE before any join, so only the returned rows are joined and decorated (EXPLAIN in
 * infra/load/explain-ideas.txt, D-MB4-08). Run it inside `withFeedMemory`.
 */
export function feedQuery(
  filters: IdeaFilters,
  viewer: string | null,
  after: FeedPosition | null,
  limit: number,
): SQL {
  const keyset = after
    ? sql`WHERE (i.is_main, i.pro_newest, i.published_at, i.idea_id)
               < (${after.isMain}, ${after.proNewest}::timestamptz, ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  return sql`
    WITH filtered AS (
      SELECT i.*, count(*) OVER () AS total FROM ideas i WHERE ${ideaConditions(filters, viewer)}
    ), page AS (
      SELECT * FROM filtered i ${keyset}
       ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC
       LIMIT ${limit + 1}
    )
    SELECT ${columns}, i.total
      FROM page i ${joins}
     ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC`;
}

/**
 * One idea for C-02, or nothing (ineligible, unknown or blocked all read as not found). The view is
 * evaluated once; the photo's place among the project's eligible photos comes from the same pass.
 */
export function detailQuery(id: string, viewer: string | null): SQL {
  const block = viewer ? sql`AND ${notBlocked(viewer)}` : sql``;
  return sql`
    WITH proj AS (
      SELECT i.*,
             count(*) OVER (PARTITION BY i.project_id) AS position_count,
             row_number() OVER (PARTITION BY i.project_id ORDER BY i.sort_order, i.idea_id) AS position_index
        FROM ideas i
       WHERE i.project_id = (SELECT pi0.project_id FROM portfolio_images pi0 WHERE pi0.id = ${id})
    )
    SELECT ${columns}, 1 AS total,
           c.id AS category_id_k, c.slug AS category_slug, c.name AS category_name,
           l.id AS locality_id_k, l.slug AS locality_slug, l.name AS locality_name,
           ff.dominant_colours, i.position_count, i.position_index
      FROM proj i ${joins}
      JOIN categories c ON c.id = i.category_id
      LEFT JOIN localities l ON l.id = i.locality_id
      LEFT JOIN file_features ff ON ff.file_id = i.file_id
     WHERE i.idea_id = ${id} ${block}`;
}

/**
 * Sort memory for the view's two windows (D-MB4-08): at the 10,000-profile seed the default 4 MB
 * spills to disk (feed page 317 ms); 8 MB keeps it in memory (124 ms). Local to the transaction.
 */
export const FEED_WORK_MEM = sql`SET LOCAL work_mem = '8MB'`;

/** At least one style is active (the style chips may show). */
export const stylesActiveQuery = sql`SELECT EXISTS (SELECT 1 FROM styles WHERE status = 'active') AS active`;
