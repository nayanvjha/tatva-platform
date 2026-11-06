import { StudioSearchSetting } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import type { Sql } from 'postgres';

/**
 * J-37 `studio-search-popular` (Track C Part 4, TC-4b; D-TC-66, D-TC-67; daily). Reads only the
 * chip keys of `search_chips_used` events (`props -> 'chip_keys'`, never any other prop, so no text
 * can reach it) inside `studio.search.popular_window_days`. A member's key counts once per day
 * (distinct user and day); a guest event counts once, as server events store no guest id. Area keys
 * are dropped (places never appear in popular or related rows), as are keys whose style, trade or
 * tag is no longer active and room keys that name no room. Keys below `min_count` are dropped (the
 * privacy floor). The top `popular_limit` go to `studio.search.popular` with counts rounded down to
 * the nearest 10 (the API never serves counts); `search_chip_pairs` is rebuilt from the same events
 * under the same floor. Both writes share one transaction, so a failure leaves the old rows.
 * `now` is injectable for tests.
 */
export const STUDIO_SEARCH_POPULAR_JOB = 'studio-search-popular';

const ROOMS = Object.keys(ROOM_LABEL);

export async function runStudioSearchPopular(
  sql: Sql,
  now: Date = new Date(),
): Promise<{ events: number; popular: number; pairs: number }> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'studio.search'`;
  const cfg = StudioSearchSetting.parse(row?.value);
  const end = now.toISOString();
  const [startRow] = await sql<{ start: string; day: string }[]>`
    SELECT (${end}::timestamptz - make_interval(days => ${cfg.popular_window_days}))::text AS start,
           ((${end}::timestamptz - make_interval(days => ${cfg.popular_window_days}))
              AT TIME ZONE 'UTC')::date::text AS day`;
  const start = startRow!.start;

  // One row per (event, kept key): the counting unit is the member and day, or the guest event.
  const units = sql`
    WITH ev AS (
      SELECT e.id, e.user_id, (e.occurred_at AT TIME ZONE 'UTC')::date AS day,
             e.props -> 'chip_keys' AS chip_keys
        FROM analytics_events e
       WHERE e.name = 'search_chips_used'
         AND e.occurred_at >= ${start}::timestamptz AND e.occurred_at < ${end}::timestamptz
    ), k AS (
      SELECT DISTINCT ev.id, ev.user_id, ev.day, x.key
        FROM ev CROSS JOIN LATERAL jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(ev.chip_keys) = 'array' THEN ev.chip_keys ELSE '[]'::jsonb END) AS x(key)
    ), kept AS (
      SELECT k.*, CASE WHEN k.user_id IS NULL THEN 'e:' || k.id::text
                       ELSE 'u:' || k.user_id::text || ':' || k.day::text END AS unit
        FROM k
       WHERE char_length(k.key) <= 60
         AND k.key ~ '^(room|style|trade|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]+([_-][a-z0-9]+)*$'
         AND CASE split_part(k.key, ':', 1)
               WHEN 'room' THEN split_part(k.key, ':', 2) = ANY(${ROOMS}::text[])
               WHEN 'style' THEN EXISTS (SELECT 1 FROM styles s
                                          WHERE s.slug::text = split_part(k.key, ':', 2) AND s.status = 'active')
               WHEN 'trade' THEN EXISTS (SELECT 1 FROM categories c
                                          WHERE c.slug::text = split_part(k.key, ':', 2) AND c.status = 'active')
               ELSE EXISTS (SELECT 1 FROM tags t
                             WHERE t.kind::text = split_part(k.key, ':', 1)
                               AND t.slug::text = split_part(k.key, ':', 2) AND t.status = 'active')
             END
    )`;

  return sql.begin(async (tx) => {
    const [{ n: events } = { n: 0 }] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events
       WHERE name = 'search_chips_used'
         AND occurred_at >= ${start}::timestamptz AND occurred_at < ${end}::timestamptz`;
    const popular = await tx<{ key: string; n: number }[]>`
      ${units}
      SELECT key, count(DISTINCT unit)::int AS n FROM kept GROUP BY key
      HAVING count(DISTINCT unit) >= ${cfg.min_count}
      ORDER BY n DESC, key
      LIMIT ${cfg.popular_limit}`;
    const value = {
      generated_at: end,
      chips: popular.map((p) => ({ key: p.key, count: Math.floor(p.n / 10) * 10 })),
    };
    await tx`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb, updated_at = now()
              WHERE key = 'studio.search.popular'`;

    await tx`DELETE FROM search_chip_pairs`;
    const pairs = await tx`
      ${units}
      INSERT INTO search_chip_pairs (chip_a, chip_b, count, window_start)
      SELECT a.key, b.key, count(DISTINCT a.unit)::int, ${startRow!.day}::date
        FROM kept a JOIN kept b ON b.id = a.id AND a.key < b.key
       GROUP BY a.key, b.key
      HAVING count(DISTINCT a.unit) >= ${cfg.min_count}`;
    return { events, popular: popular.length, pairs: pairs.count };
  });
}
