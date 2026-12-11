import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';

/**
 * AHS-P02.9: the `geom-cache-sweep` maintenance job, daily (AHS research doc 26 section 8, the
 * J-31 retention pattern). Both ages are estimates.
 *
 * 1. `geometry_jobs` rows that ended `failed` or `cancelled` more than 180 days ago are deleted.
 *    `done` rows stay: they are the cache record of a spec a plan version still names.
 * 2. A `geometry_preview` file is "unused" when it is older than 30 days and no `geometry_jobs`
 *    row naming it was made in the last 30 days. There is no last-read column (no schema change in
 *    this part), so a new row is the measure of use: every request that reuses a build from another
 *    plan writes one. Such a file is marked deleted first, in one UPDATE that checks the
 *    rule, and its object is then removed. Marking first narrows the race with a request that reuses
 *    the file at the same moment (once marked, a request sees the file as gone and builds again);
 *    if the removal fails, the hourly file purge removes the object of every deleted row anyway.
 *
 * A request after the sweep finds no live file and builds the preview again from the spec.
 */
export const FAILED_ROW_DAYS = 180;
export const UNUSED_PREVIEW_DAYS = 30;
const BATCH = 200;

export interface GeomCacheSweepResult {
  rowsDeleted: number;
  filesDeleted: number;
}

export async function runGeomCacheSweep(
  deps: { sql: Sql; storage: Pick<Storage, 'remove'> },
  options: { failedRowDays?: number; unusedDays?: number; batch?: number } = {},
): Promise<GeomCacheSweepResult> {
  const { sql, storage } = deps;
  const rowDays = options.failedRowDays ?? FAILED_ROW_DAYS;
  const unusedDays = options.unusedDays ?? UNUSED_PREVIEW_DAYS;
  const batch = options.batch ?? BATCH;

  const gone = await sql`
    DELETE FROM geometry_jobs
     WHERE id IN (SELECT id FROM geometry_jobs
                   WHERE status IN ('failed', 'cancelled')
                     AND coalesce(finished_at, created_at) < now() - make_interval(days => ${rowDays})
                   LIMIT ${batch})`;

  const unused = sql`f.purpose = 'geometry_preview' AND f.deleted_at IS NULL
    AND f.created_at < now() - make_interval(days => ${unusedDays})
    AND NOT EXISTS (SELECT 1 FROM geometry_jobs g
                     WHERE (g.glb_file_id = f.id OR g.png_file_id = f.id)
                       AND g.created_at >= now() - make_interval(days => ${unusedDays}))`;
  const marked = await sql<{ id: string; storage_key: string }[]>`
    UPDATE files SET deleted_at = now()
     WHERE id IN (SELECT f.id FROM files f WHERE ${unused} ORDER BY f.created_at LIMIT ${batch})
    RETURNING id, storage_key`;
  for (const f of marked) await storage.remove(f.storage_key);
  return { rowsDeleted: gone.count, filesDeleted: marked.length };
}
