import type { Redis } from 'ioredis';
import type { Sql } from 'postgres';

/**
 * J-54 collections trending (G-07 task 10), hourly on the maintenance queue. Ranks designs that may
 * be shown now by real activity in the window: distinct members who saved them to a board, plus
 * de-duplicated detail views (`design_views`). Below the site-wide activity threshold, or with
 * fewer ranked designs than the section minimum, it writes nothing (and clears the old ranking),
 * so the Trending section is absent rather than built from two views (07 section 4). It also
 * deletes views older than 30 days.
 */
export const COLLECTIONS_TRENDING_JOB = 'collections-trending';
export const TRENDING_KEY = 'collections:trending:v1';
const TTL_S = 2 * 60 * 60;

interface Trending {
  window_days: number;
  min_activity: number;
  min_items: number;
}

async function setting(sql: Sql): Promise<Trending> {
  const [r] = await sql<
    { value: Trending }[]
  >`SELECT value FROM settings WHERE key = 'collections.trending'`;
  return r?.value ?? { window_days: 14, min_activity: 20, min_items: 8 };
}

export async function runCollectionsTrending(
  sql: Sql,
  valkey: Redis,
): Promise<{ activity: number; ranked: number; written: boolean; pruned: number }> {
  const t = await setting(sql);
  const pruned = (await sql`DELETE FROM design_views WHERE day < current_date - 30`).count;
  const rows = await sql<{ design_id: string; score: number }[]>`
    WITH visible AS (SELECT DISTINCT design_id, portfolio_image_id FROM collection_items_visible),
    saves AS (
      SELECT v.design_id, count(DISTINCT b.added_by_user_id)::int AS n
        FROM visible v JOIN board_items b
          ON (b.studio_design_id = v.design_id OR (v.portfolio_image_id IS NOT NULL AND b.portfolio_image_id = v.portfolio_image_id))
       WHERE b.created_at > now() - make_interval(days => ${t.window_days})
       GROUP BY v.design_id),
    views AS (
      SELECT dv.design_id, count(*)::int AS n FROM design_views dv
        JOIN visible v ON v.design_id = dv.design_id
       WHERE dv.day > current_date - ${t.window_days}::int
       GROUP BY dv.design_id)
    SELECT coalesce(s.design_id, w.design_id) AS design_id, coalesce(s.n, 0) + coalesce(w.n, 0) AS score
      FROM saves s FULL JOIN views w ON w.design_id = s.design_id
     ORDER BY score DESC, design_id
     LIMIT 48`;
  const activity = rows.reduce((a, r) => a + Number(r.score), 0);
  const written = activity >= t.min_activity && rows.length >= t.min_items;
  if (written)
    await valkey.set(TRENDING_KEY, JSON.stringify(rows.map((r) => r.design_id)), 'EX', TTL_S);
  else await valkey.del(TRENDING_KEY);
  return { activity, ranked: rows.length, written, pruned };
}
