import {
  IDEAS_FEED_ORDER_DEBOUNCE_MS,
  IDEAS_FEED_ORDER_JOB,
  IDEAS_FEED_ORDER_PENDING_ID,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import type { Sql } from 'postgres';
import { z } from 'zod';

/**
 * J-23 `j23-ideas-feed-order` (Track C Part 14, TC14.3; D-TC-106, D-TC-107). Refreshes the
 * materialised Ideas order keys (`ideas_feed_order`, 0035) through `refresh_ideas_feed_order()`, a
 * `REFRESH MATERIALIZED VIEW CONCURRENTLY`: readers keep the last set until the new one commits, and a
 * failed refresh leaves the last set in place (the job retries on the queue's backoff). The set holds
 * order keys only; the feed re-checks every page row live, so a refresh only decides how soon a newly
 * published photo appears and how fresh the order is. Skipped while `ideas.feed_order.enabled` is off.
 */
export { IDEAS_FEED_ORDER_JOB };

export const FeedOrderSetting = z
  .object({ enabled: z.boolean(), refresh_seconds: z.number().int().min(30).max(3600) })
  .strict();
export type FeedOrderSetting = z.infer<typeof FeedOrderSetting>;

const DEFAULT: FeedOrderSetting = { enabled: false, refresh_seconds: 300 };

export async function readFeedOrderSetting(sql: Sql): Promise<FeedOrderSetting> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'ideas.feed_order'`;
  const parsed = FeedOrderSetting.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT;
}

export async function runIdeasFeedOrder(
  sql: Sql,
): Promise<{ refreshed: boolean; rows: number; ms: number }> {
  const setting = await readFeedOrderSetting(sql);
  if (!setting.enabled) return { refreshed: false, rows: 0, ms: 0 };
  const t0 = performance.now();
  await sql`SELECT refresh_ideas_feed_order()`;
  const ms = Math.round(performance.now() - t0);
  const [count] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ideas_feed_order`;
  return { refreshed: true, rows: count?.n ?? 0, ms };
}

/**
 * Asks for one refresh soon. Every caller shares one job id, so a burst of requests while one is
 * waiting adds nothing (debounced to one pending job). Used by the worker after the sweeps that
 * change eligibility; the API enqueues the same way after a publish or unpublish.
 */
export async function requestFeedOrderRefresh(queue: Queue): Promise<void> {
  await queue.add(
    IDEAS_FEED_ORDER_JOB,
    {},
    {
      jobId: IDEAS_FEED_ORDER_PENDING_ID,
      delay: IDEAS_FEED_ORDER_DEBOUNCE_MS,
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}
