import type { Sql } from 'postgres';
import { z } from 'zod';

/**
 * Analytics retention (ANALYTICS-013, 13 §6.3; P15 7.9, D-P15-03; daily): rows older than
 * `analytics.retention.months` are deleted, in batches so no single statement holds the table;
 * then guest rows that were never linked to an account lose their anonymous id after
 * `guest_days`, so an old device id cannot join later events. `now` is injectable for tests.
 */
export const ANALYTICS_RETENTION_JOB = 'analytics-retention';

const Retention = z
  .object({
    months: z.number().int().min(1).max(120),
    guest_days: z.number().int().min(1).max(365),
  })
  .strict();

const BATCH = 5000;

export async function runAnalyticsRetention(
  sql: Sql,
  now: Date = new Date(),
): Promise<{ deleted: number; guestsCleared: number }> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'analytics.retention'`;
  const { months, guest_days: guestDays } = Retention.parse(row?.value);
  const at = now.toISOString();
  let deleted = 0;
  for (;;) {
    const result = await sql`
      DELETE FROM analytics_events
       WHERE id IN (SELECT id FROM analytics_events
                     WHERE occurred_at < ${at}::timestamptz - make_interval(months => ${months})
                     LIMIT ${BATCH})`;
    deleted += result.count;
    if (result.count < BATCH) break;
  }
  const cleared = await sql`
    UPDATE analytics_events SET anonymous_id = NULL
     WHERE anonymous_id IS NOT NULL AND user_id IS NULL
       AND created_at < ${at}::timestamptz - make_interval(days => ${guestDays})`;
  return { deleted, guestsCleared: cleared.count };
}
