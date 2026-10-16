import type { Sql } from 'postgres';

export const PORTFOLIO_PURGE_JOB = 'j16-portfolio-purge';

/**
 * J-16 (07 §9.5, 08 §3, P6-PLAN §6), daily: projects soft-deleted more than 30 days ago are
 * removed for good. In one transaction per batch their image files are marked deleted first and
 * then the projects are deleted (images cascade, so no `portfolio_images` row still points at a
 * file); J-15 then removes the objects and the file rows without meeting the RESTRICT key. An
 * exception for projects inside an open report case joins with P10.
 */
export async function runPortfolioPurge(sql: Sql, batch = 100): Promise<{ projects: number }> {
  return sql.begin(async (tx) => {
    const due = await tx<{ id: string }[]>`
      SELECT id FROM portfolio_projects
      WHERE deleted_at IS NOT NULL AND deleted_at < now() - interval '30 days'
      ORDER BY deleted_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    if (due.length === 0) return { projects: 0 };
    const ids = due.map((d) => d.id);
    await tx`
      UPDATE files SET deleted_at = coalesce(deleted_at, now())
      WHERE id IN (SELECT file_id FROM portfolio_images WHERE project_id IN ${tx(ids)})`;
    const removed = await tx`DELETE FROM portfolio_projects WHERE id IN ${tx(ids)}`;
    return { projects: removed.count };
  });
}
