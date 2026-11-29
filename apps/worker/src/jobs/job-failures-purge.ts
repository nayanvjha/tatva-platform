import type { Sql } from 'postgres';
import { z } from 'zod';

/**
 * G-26 gap (TD-13): the dead-letter list is kept short. Rows staff have handled (retried or
 * discarded) are deleted once older than `ops.job_failures.retention_days` (seed 089). Open rows are
 * never purged, so a failure nobody has looked at cannot disappear on its own. Daily, in batches.
 * `now` is injectable for tests.
 */
export const JOB_FAILURES_PURGE_JOB = 'job-failures-purge';

const Retention = z.object({ retention_days: z.number().int().min(1).max(3650) }).passthrough();

const BATCH = 5000;

export async function runJobFailuresPurge(
  sql: Sql,
  now: Date = new Date(),
): Promise<{ deleted: number; days: number }> {
  const [row] = await sql<
    { value: unknown }[]
  >`SELECT value FROM settings WHERE key = 'ops.job_failures'`;
  const parsed = Retention.safeParse(row?.value);
  // A missing or broken setting keeps everything: deleting on a guess is worse than keeping rows.
  if (!parsed.success) return { deleted: 0, days: 0 };
  const days = parsed.data.retention_days;
  const at = now.toISOString();
  let deleted = 0;
  for (;;) {
    const result = await sql`
      DELETE FROM job_failures
       WHERE id IN (SELECT id FROM job_failures
                     WHERE status IN ('retried', 'discarded')
                       AND coalesce(handled_at, created_at) < ${at}::timestamptz - make_interval(days => ${days})
                     LIMIT ${BATCH})`;
    deleted += result.count;
    if (result.count < BATCH) break;
  }
  return { deleted, days };
}
