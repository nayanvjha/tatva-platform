import type { Sql } from 'postgres';

/**
 * J-19 first-reply statistics (D-P9-14, DISCOVERY-007): the median seconds from an enquiry (or
 * its reopening) to the professional's first reply, over every conversation that has one, and
 * the sample size. The median is stored only from 10 replies (`professionals_reply_ck`); public
 * reads show "Usually replies in" from `limits.professional.first_reply_min_sample` (10).
 */
export async function runFirstReplyStats(
  sql: Sql,
  professionalId: string,
): Promise<{ sample: number; medianS: number | null }> {
  const [row] = await sql<{ sample: number; median_s: number | null }[]>`
    WITH replies AS (
      SELECT extract(epoch FROM first_reply_at - coalesce(reopened_at, created_at)) AS s
        FROM conversations
       WHERE professional_id = ${professionalId} AND first_reply_at IS NOT NULL)
    UPDATE professionals pr
       SET first_reply_sample_size = r.n,
           first_reply_median_s = CASE WHEN r.n >= 10 THEN round(r.median)::int END
      FROM (SELECT count(*)::int AS n,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY greatest(s, 0)) AS median
              FROM replies) r
     WHERE pr.id = ${professionalId}
    RETURNING pr.first_reply_sample_size AS sample, pr.first_reply_median_s AS median_s`;
  return { sample: Number(row?.sample ?? 0), medianS: row?.median_s ?? null };
}
