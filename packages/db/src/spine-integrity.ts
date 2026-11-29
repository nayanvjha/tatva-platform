import type { Sql } from 'postgres';

/**
 * W0.03 spine integrity report (on demand from the console, and daily on the maintenance queue).
 * Counts what has no project and says why:
 * - jobs: linked; erased (the homeowner's account was erased, so its projects went); ambiguous and
 *   unlinked (listed for staff); unexplained (exactly one candidate but not linked yet: the backfill
 *   has not run live). After a live backfill `jobs.unexplained` is zero.
 * - canvases and plans with no project (counted; new canvases always have one, W0.03), and those of
 *   them created after `since`, when given (the moment the requirement switched on).
 * - pinned assets with no version (the CHECK forbids them; counted as a guard).
 * - W0.04: approvals written while their subject had no home project (`home_project_id` NULL).
 */
export interface SpineIntegrityReport {
  jobs: {
    total: number;
    linked: number;
    erased: number;
    ambiguous: number;
    unlinked: number;
    unexplained: number;
  };
  canvases_without_project: number;
  canvases_without_project_since: number | null;
  plans_without_project: number;
  pinned_without_version: number;
  /** W0.04: approvals whose subject has no home project yet (listed, never a failure). */
  approvals_without_project: number;
}

export async function runSpineIntegrityReport(
  sql: Sql,
  opts: { since?: Date } = {},
): Promise<SpineIntegrityReport> {
  const [j] = await sql<
    {
      total: number;
      linked: number;
      erased: number;
      ambiguous: number;
      unlinked: number;
      unexplained: number;
    }[]
  >`
    WITH c AS (
      SELECT j.id, j.home_project_id, u.deleted_at IS NOT NULL AS erased,
             (SELECT count(*) FROM project_job_home_candidates x WHERE x.job_id = j.id) AS n
        FROM projects j JOIN users u ON u.id = j.homeowner_user_id
    )
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE home_project_id IS NOT NULL)::int AS linked,
           count(*) FILTER (WHERE home_project_id IS NULL AND erased)::int AS erased,
           count(*) FILTER (WHERE home_project_id IS NULL AND NOT erased AND n > 1)::int AS ambiguous,
           count(*) FILTER (WHERE home_project_id IS NULL AND NOT erased AND n = 0)::int AS unlinked,
           count(*) FILTER (WHERE home_project_id IS NULL AND NOT erased AND n = 1)::int AS unexplained
      FROM c`;
  const [cv] = await sql<{ total: number; since: number }[]>`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE created_at >= ${(opts.since ?? new Date(0)).toISOString()}::timestamptz)::int AS since
      FROM canvas_documents WHERE project_id IS NULL AND deleted_at IS NULL`;
  const [pl] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM home_plans WHERE project_id IS NULL AND deleted_at IS NULL`;
  const [pa] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM project_assets
     WHERE pinned AND deleted_at IS NULL
       AND ((kind = 'plan_version' AND plan_version IS NULL)
         OR (kind = 'design_version' AND design_version IS NULL))`;
  const [ap] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM approvals WHERE home_project_id IS NULL`;
  return {
    jobs: {
      total: Number(j!.total),
      linked: Number(j!.linked),
      erased: Number(j!.erased),
      ambiguous: Number(j!.ambiguous),
      unlinked: Number(j!.unlinked),
      unexplained: Number(j!.unexplained),
    },
    canvases_without_project: Number(cv!.total),
    canvases_without_project_since: opts.since ? Number(cv!.since) : null,
    plans_without_project: Number(pl!.n),
    pinned_without_version: Number(pa!.n),
    approvals_without_project: Number(ap!.n),
  };
}
