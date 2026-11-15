import type { FeedScope, RoomType } from '@tatva/contracts';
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
  /**
   * TC-2 one feed only (D-TC-11): photos with a published `idea` design in this active Studio
   * category. `GET /ideas` never sets it, so its SQL is unchanged.
   */
  studioCategory?: string | null;
  /**
   * EC-007 tag filters: only photos whose project carries the tag. An untagged project never
   * matches (spec 12.2). Unset everywhere but `GET /ideas` and the Canvas feed.
   */
  homeType?: string | null;
  budget?: string | null;
  roomSize?: string | null;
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
  is_sample: boolean;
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

/**
 * TC-6a (D-TC-94): the chosen materials and colour families (ST-05) that join MB-7's scope when the
 * app asks with `prefs=2`. Tag ids only; a confirmed photo tag (never a model's guess), and for
 * colours also the measured colour family at the facets' share floor when measured colours are on.
 */
export interface InterestScope {
  material_ids: readonly string[];
  colour_family_ids: readonly string[];
  colour_min_share: number | null;
}

/** MB-7's scope, optionally widened by TC-6a's chosen interests (OR across every axis). */
export type FeedScopeWithInterests = FeedScope & { interests?: InterestScope | null };

const uuids = (values: readonly string[]): SQL =>
  sql.join(
    values.map((v) => sql`${v}::uuid`),
    sql`, `,
  );

function confirmedPhotoTag(tagIds: readonly string[]): SQL {
  return sql`EXISTS (SELECT 1 FROM file_tags ft
                      WHERE ft.file_id = i.file_id AND ft.tag_id IN (${uuids(tagIds)})
                        AND ft.source <> 'model_suggested')`;
}

/**
 * MB-7 soft filter (prompt 08 section 5.2): a photo of one of the preferred rooms OR a project with
 * one of the preferred styles. It only narrows the candidate set; the ORDER BY is untouched. TC-6a
 * adds OR a confirmed material or colour family tag the member chose (D-TC-94).
 */
export function scopeCondition(scope: FeedScopeWithInterests): SQL {
  const groups: SQL[] = [];
  if (scope.room_types.length > 0) {
    groups.push(sql`i.room_type::text IN (${list(scope.room_types)})`);
  }
  if (scope.style_ids.length > 0) {
    groups.push(sql`EXISTS (SELECT 1 FROM portfolio_project_styles ps
                             WHERE ps.project_id = i.project_id
                               AND ps.style_id IN (${sql.join(
                                 scope.style_ids.map((v) => sql`${v}::uuid`),
                                 sql`, `,
                               )}))`);
  }
  const interests = scope.interests;
  if (interests && interests.material_ids.length > 0) {
    groups.push(confirmedPhotoTag(interests.material_ids));
  }
  if (interests && interests.colour_family_ids.length > 0) {
    groups.push(confirmedPhotoTag(interests.colour_family_ids));
    if (interests.colour_min_share !== null) {
      groups.push(sql`EXISTS (SELECT 1 FROM file_colour_families fc
                               WHERE fc.file_id = i.file_id
                                 AND fc.tag_id IN (${uuids(interests.colour_family_ids)})
                                 AND fc.share >= ${interests.colour_min_share})`);
    }
  }
  return groups.length > 0 ? sql`(${sql.join(groups, sql` OR `)})` : sql`TRUE`;
}

/**
 * TC-6a "Not for me" (D-TC-93): the viewer has not hidden this photo, nor the Studio design made
 * from it. Discovery reads only (feeds, search, related rails); a detail stays readable. Applied
 * beside eligibility and blocks, never instead of them, so a hide can only remove a row.
 */
export function notHidden(viewer: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM studio_hidden h
                          WHERE h.user_id = ${viewer} AND h.item_kind = 'idea' AND h.item_id = i.idea_id)
         AND NOT EXISTS (SELECT 1 FROM studio_hidden h JOIN studio_designs hd ON hd.id = h.item_id
                          WHERE h.user_id = ${viewer} AND h.item_kind = 'design'
                            AND hd.portfolio_image_id = i.idea_id)`;
}

/** TC-6a (D-TC-93): the viewer has not hidden this design (any kind), by the design id column. */
export function designNotHidden(viewer: string, designId: SQL): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM studio_hidden h
                          WHERE h.user_id = ${viewer} AND h.item_kind = 'design' AND h.item_id = ${designId})`;
}

/** The filter and block conditions over the view alias `i`. */
export function ideaConditions(
  filters: IdeaFilters,
  viewer: string | null,
  scope: FeedScopeWithInterests | null = null,
  options: { hidden?: boolean } = {},
): SQL {
  const parts: SQL[] = [sql`TRUE`];
  if (scope) parts.push(scopeCondition(scope));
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
  // EC-007: tag filters read the project's own tag; NULL (untagged) never matches.
  const band = (column: string, value: string | null | undefined) => {
    if (value)
      parts.push(sql`EXISTS (SELECT 1 FROM portfolio_projects bp
                              WHERE bp.id = i.project_id AND bp.${sql.raw(column)}::text = ${value})`);
  };
  band('home_type_band', filters.homeType);
  band('budget_band', filters.budget);
  band('room_size_band', filters.roomSize);
  if (filters.studioCategory) {
    parts.push(sql`EXISTS (SELECT 1 FROM studio_designs sd
                             JOIN studio_categories sc ON sc.id = sd.category_id AND sc.status = 'active'
                            WHERE sd.portfolio_image_id = i.idea_id AND sd.status = 'published'
                              AND sd.source_kind = 'idea' AND sd.published_at IS NOT NULL
                              AND sc.slug = ${filters.studioCategory})`);
  }
  if (viewer) parts.push(notBlocked(viewer));
  if (viewer && options.hidden === true) parts.push(notHidden(viewer));
  return sql.join(parts, sql` AND `);
}

/** Neither the viewer nor the photo's owner has blocked the other (SAFETY-003, both ways). */
export function notBlocked(viewer: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM blocks b
                          WHERE (b.blocker_user_id = ${viewer} AND b.blocked_user_id = i.owner_user_id)
                             OR (b.blocker_user_id = i.owner_user_id AND b.blocked_user_id = ${viewer}))`;
}

/** Columns every Ideas read returns, joined from the view alias `i` (the Studio reads reuse them). */
export const IDEA_COLUMNS = sql`
  i.idea_id, i.project_id, pp.title AS project_title, i.professional_id,
  pr.slug AS pro_slug, pr.display_name AS pro_name, pr.is_sample,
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

export const IDEA_JOINS = sql`
  JOIN portfolio_projects pp ON pp.id = i.project_id
  JOIN professionals pr ON pr.id = i.professional_id
  JOIN files f ON f.id = i.file_id`;

/**
 * One feed page (limit + 1 rows, to know whether a next page exists). The page is cut inside the
 * CTE before any join, so only the returned rows are joined and decorated (EXPLAIN in
 * infra/load/explain-ideas.txt, D-MB4-08). Run it inside `withFeedMemory`.
 */
/**
 * The one published feed order (Ideas study 7.4). Shared by the filtered and the unfiltered feed,
 * so preferences can never reorder (prompt 08 section 7; asserted in ideas.query.test.ts).
 */
export const FEED_ORDER = sql.raw(
  'ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC',
);

export function feedQuery(
  filters: IdeaFilters,
  viewer: string | null,
  after: FeedPosition | null,
  limit: number,
  scope: FeedScopeWithInterests | null = null,
): SQL {
  const keyset = after
    ? sql`WHERE (i.is_main, i.pro_newest, i.published_at, i.idea_id)
               < (${after.isMain}, ${after.proNewest}::timestamptz, ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  return sql`
    WITH filtered AS (
      SELECT i.*, count(*) OVER () AS total FROM ideas i
       WHERE ${ideaConditions(filters, viewer, scope, { hidden: true })}
    ), page AS (
      SELECT * FROM filtered i ${keyset}
       ${FEED_ORDER}
       LIMIT ${limit + 1}
    )
    SELECT ${IDEA_COLUMNS}, i.total
      FROM page i ${IDEA_JOINS}
     ${FEED_ORDER}`;
}

/**
 * J-23 (TC14.3, D-TC-106): the same page as `feedQuery`, paged from the materialised order keys
 * (`ideas_feed_order`, 0035) by its sort index. Every candidate is re-checked live: its photo is read
 * from `ideas_eligible` by primary key (a LATERAL lookup, so a photo that stopped being eligible is
 * never returned), and the filters, scope, blocks and hides apply to that live row, exactly as in
 * `feedQuery`. Only the order keys (is_main, pro_newest, published_at) come from the set, so a newly
 * published photo waits for the next refresh and nothing removed is ever shown. No `total` window:
 * the service derives it (`total` only decides `thin_supply` on a first page).
 */
export function feedOrderQuery(
  filters: IdeaFilters,
  viewer: string | null,
  after: FeedPosition | null,
  limit: number,
  scope: FeedScopeWithInterests | null = null,
): SQL {
  const keyset = after
    ? sql`AND (o.is_main, o.pro_newest, o.published_at, o.idea_id)
               < (${after.isMain}, ${after.proNewest}::timestamptz, ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  return sql`
    WITH page AS (
      SELECT i.* FROM ideas_feed_order o
       CROSS JOIN LATERAL (
         SELECT e.idea_id, e.file_id, e.project_id, e.professional_id, e.owner_user_id, e.category_id,
                e.locality_id, e.room_type, e.caption, e.sort_order, e.pair_role, e.pair_key,
                o.published_at, o.is_main, o.pro_newest, e.is_sample
           FROM ideas_eligible e WHERE e.idea_id = o.idea_id
       ) i
       WHERE ${ideaConditions(filters, viewer, scope, { hidden: true })} ${keyset}
       ORDER BY o.is_main DESC, o.pro_newest DESC, o.published_at DESC, o.idea_id DESC
       LIMIT ${limit + 1}
    )
    SELECT ${IDEA_COLUMNS}, 0 AS total
      FROM page i ${IDEA_JOINS}
     ${FEED_ORDER}`;
}

/**
 * One idea for C-02, or nothing (ineligible, unknown or blocked all read as not found). The view is
 * evaluated once; the photo's place among the project's eligible photos comes from the same pass.
 */
export function detailQuery(id: string, viewer: string | null): SQL {
  const block = viewer ? sql`AND ${notBlocked(viewer)}` : sql``;
  // TC14.2 (D-TC-106 lever b): the windows run over this project's eligible photos only and the
  // professional's newest publication is one indexed max, instead of the \`ideas\` view ranking every
  // eligible photo. Both are the view's own definitions (0028), restricted to the partition they
  // read, so the row is the same.
  return sql`
    WITH proj AS (
      SELECT e.*,
             (row_number() OVER (PARTITION BY e.project_id
                                 ORDER BY e.is_cover DESC, e.sort_order, e.idea_id) = 1) AS is_main,
             count(*) OVER (PARTITION BY e.project_id) AS position_count,
             row_number() OVER (PARTITION BY e.project_id ORDER BY e.sort_order, e.idea_id) AS position_index
        FROM ideas_eligible e
       WHERE e.project_id = (SELECT pi0.project_id FROM portfolio_images pi0 WHERE pi0.id = ${id})
    ), one AS (
      SELECT p.*,
             (SELECT max(x.published_at) FROM ideas_eligible x
               WHERE x.professional_id = p.professional_id) AS pro_newest
        FROM proj p WHERE p.idea_id = ${id}
    )
    SELECT ${IDEA_COLUMNS}, 1 AS total,
           c.id AS category_id_k, c.slug AS category_slug, c.name AS category_name,
           l.id AS locality_id_k, l.slug AS locality_slug, l.name AS locality_name,
           ff.dominant_colours, i.position_count, i.position_index
      FROM one i ${IDEA_JOINS}
      JOIN categories c ON c.id = i.category_id
      LEFT JOIN localities l ON l.id = i.locality_id
      LEFT JOIN file_features ff ON ff.file_id = i.file_id
     WHERE TRUE ${block}`;
}

/**
 * Sort memory for the view's two windows (D-MB4-08): at the 10,000-profile seed the default 4 MB
 * spills to disk (feed page 317 ms); 8 MB keeps it in memory (124 ms). Local to the transaction.
 */
export const FEED_WORK_MEM = sql`SET LOCAL work_mem = '8MB'`;

/** At least one style is active (the style chips may show). */
export const stylesActiveQuery = sql`SELECT EXISTS (SELECT 1 FROM styles WHERE status = 'active') AS active`;

// ---------------------------------------------------------------------------------------------
// MB-5 search and related (prompt 06 section 7; 21/08 B.2 and B.3)

export interface SearchPosition extends FeedPosition {
  /** The text score as PostgreSQL numeric text (exact, so the keyset never skips or repeats). */
  score: string;
}

/**
 * One search page. Chips are already folded into `filters`; `text` (residual plus tag names) is
 * matched with `<%` (word similarity under `pg_trgm.word_similarity_threshold`, set by the caller
 * for the transaction, D-MB5-06) against the project's `search_text` through its trigram index.
 * Order: text score first (rounded to six places), then the published feed order. A chip-only
 * search has score 0 for every row, so it is exactly the published order.
 */
export function searchQuery(
  filters: IdeaFilters,
  viewer: string | null,
  text: string,
  after: SearchPosition | null,
  limit: number,
): SQL {
  const hasText = text.length > 0;
  const score = hasText
    ? sql`round(word_similarity(${text}, sp.search_text)::numeric, 6)`
    : sql`0::numeric`;
  const match = hasText ? sql`AND ${text} <% sp.search_text` : sql``;
  const keyset = after
    ? sql`WHERE (i.score, i.is_main, i.pro_newest, i.published_at, i.idea_id)
               < (${after.score}::numeric, ${after.isMain}, ${after.proNewest}::timestamptz,
                  ${after.publishedAt}::timestamptz, ${after.id}::uuid)`
    : sql``;
  return sql`
    WITH filtered AS (
      SELECT i.*, ${score} AS score, count(*) OVER () AS total
        FROM ideas i JOIN portfolio_projects sp ON sp.id = i.project_id
       WHERE ${ideaConditions(filters, viewer, null, { hidden: true })} ${match}
    ), page AS (
      SELECT * FROM filtered i ${keyset}
       ORDER BY i.score DESC, i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC
       LIMIT ${limit + 1}
    )
    SELECT ${IDEA_COLUMNS}, i.total, i.score::text AS score_k
      FROM page i ${IDEA_JOINS}
     ORDER BY i.score DESC, i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC`;
}

/** The seed is an eligible idea the viewer may see (else related answers 404). */
export function seedVisibleQuery(id: string, viewer: string | null): SQL {
  const block = viewer ? sql`AND ${notBlocked(viewer)}` : sql``;
  // TC14.2: \`ideas_eligible\` holds exactly the rows of \`ideas\` (the view adds only the order
  // windows), so the check reads one photo by primary key instead of ranking every eligible photo.
  return sql`SELECT 1 AS ok FROM ideas_eligible i WHERE i.idea_id = ${id} ${block}`;
}

/**
 * Related ideas (21/08 B.2, the DECIDED Ideas-study rule): tier 0 same room, 1 a shared active
 * style, 2 same trade, 3 same area; never the seed's project. The per-project and per-professional
 * caps keep each project's and professional's best tier first (B.2 ordered the caps without the
 * tier, which could keep a tier-3 photo and drop a tier-0 one; D-MB5-07). Inside a tier: the
 * published order. One statement; nothing is re-ranked in the application.
 */
export function relatedQuery(
  id: string,
  viewer: string | null,
  caps: { perProject: number; perProfessional: number; page: number },
): SQL {
  const block = viewer ? sql`AND ${notBlocked(viewer)} AND ${notHidden(viewer)}` : sql``;
  return sql`
    -- TC14.2: the seed's own row by primary key (no window column is read from it), so the
    -- order windows are evaluated once, for the candidates, not a second time for the seed.
    WITH base AS (SELECT * FROM ideas_eligible WHERE idea_id = ${id}),
    cand AS (
      SELECT i.*,
             CASE WHEN b.room_type IS NOT NULL AND i.room_type = b.room_type THEN 0
                  WHEN EXISTS (SELECT 1 FROM portfolio_project_styles s1
                                 JOIN portfolio_project_styles s2 ON s2.style_id = s1.style_id
                                 JOIN styles st ON st.id = s1.style_id AND st.status = 'active'
                                WHERE s1.project_id = i.project_id AND s2.project_id = b.project_id) THEN 1
                  WHEN i.category_id = b.category_id THEN 2
                  WHEN b.locality_id IS NOT NULL AND i.locality_id = b.locality_id THEN 3
             END AS tier
        FROM ideas i CROSS JOIN base b
       WHERE i.project_id <> b.project_id ${block}
    ), ranked AS (
      SELECT c.*,
             row_number() OVER (PARTITION BY c.project_id
                                ORDER BY c.tier, c.is_main DESC, c.published_at DESC, c.idea_id DESC) AS rn_project
        FROM cand c WHERE c.tier IS NOT NULL
    ), per_pro AS (
      SELECT r.*,
             row_number() OVER (PARTITION BY r.professional_id
                                ORDER BY r.tier, r.is_main DESC, r.pro_newest DESC, r.published_at DESC, r.idea_id DESC) AS rn_pro
        FROM ranked r WHERE r.rn_project <= ${caps.perProject}
    ), page AS (
      SELECT * FROM per_pro p WHERE p.rn_pro <= ${caps.perProfessional}
       ORDER BY p.tier, p.is_main DESC, p.pro_newest DESC, p.published_at DESC, p.idea_id DESC
       LIMIT ${caps.page}
    )
    SELECT ${IDEA_COLUMNS}, 0 AS total, i.tier
      FROM page i ${IDEA_JOINS}
     ORDER BY i.tier, i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC`;
}

/** The dictionaries search chips come from (styles active only; taxonomy rows active). */
export const searchDictionaryQuery = sql`
  SELECT 'style' AS kind, st.slug::text AS slug, st.name, NULL::text[] AS synonyms
    FROM styles st WHERE st.status = 'active'
  UNION ALL
  SELECT 'trade', c.slug::text, c.name, NULL FROM categories c WHERE c.status = 'active'
  UNION ALL
  SELECT 'area', l.slug::text, l.name, NULL FROM localities l WHERE l.active
  UNION ALL
  SELECT t.kind::text, t.slug::text, t.name,
         (SELECT array_agg(s.term::text ORDER BY s.term) FROM tag_synonyms s WHERE s.tag_id = t.id)
    FROM tags t WHERE t.status = 'active'`;

/**
 * EC-007 recently viewed: the member's own views, newest first, joined to the live `ideas` view so
 * a photo that stopped being eligible (or whose owner blocked either way) is left out.
 */
export function recentlyViewedQuery(viewer: string, limit: number): SQL {
  return sql`
    SELECT ${IDEA_COLUMNS}, 0 AS total
      FROM idea_views v
      JOIN ideas i ON i.idea_id = v.portfolio_image_id
      ${IDEA_JOINS}
     WHERE v.user_id = ${viewer} AND ${notBlocked(viewer)}
     ORDER BY v.viewed_at DESC, v.portfolio_image_id DESC
     LIMIT ${limit}`;
}

/**
 * EC-007 trending: Ideas the most different people saved to a board or opened in the window. A
 * person counts once per idea, whatever they did. Only ideas reached by `minPeople` or more appear;
 * ties keep the published order. Names are never read, only distinct user ids are counted.
 */
export function trendingQuery(
  viewer: string | null,
  windowDays: number,
  minPeople: number,
  limit: number,
): SQL {
  return sql`
    WITH reach AS (
      SELECT idea_id, count(DISTINCT user_id) AS people FROM (
        SELECT v.portfolio_image_id AS idea_id, v.user_id FROM idea_views v
         WHERE v.viewed_at >= now() - make_interval(days => ${windowDays})
        UNION ALL
        SELECT bi.portfolio_image_id AS idea_id, bi.added_by_user_id AS user_id FROM board_items bi
         WHERE bi.portfolio_image_id IS NOT NULL
           AND bi.created_at >= now() - make_interval(days => ${windowDays})
      ) touches GROUP BY idea_id
    )
    SELECT ${IDEA_COLUMNS}, r.people AS total
      FROM reach r
      JOIN ideas i ON i.idea_id = r.idea_id
      ${IDEA_JOINS}
     WHERE r.people >= ${minPeople}
       ${viewer ? sql`AND ${notBlocked(viewer)} AND ${notHidden(viewer)}` : sql``}
     ORDER BY r.people DESC, i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC
     LIMIT ${limit}`;
}
