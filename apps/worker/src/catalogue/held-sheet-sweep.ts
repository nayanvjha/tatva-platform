import type { Sql } from 'postgres';

/**
 * EC-020 (D-EC-2003): clears the supplier sheets that imports still hold after they stop being
 * useful. A real run clears its sheet when it completes (EC-005); a run that failed or was
 * cancelled, and a completed trial run, keep it so staff can retry or run it for real. After
 * `HELD_SHEET_DAYS` days without a change that sheet is cleared: the import's report, counts and
 * products stay, and retrying it says "Upload it again" (the existing `can_retry` rule already
 * reads "no sheet held"). Queued, running and waiting imports are never touched. Daily.
 */
export const CATALOGUE_HELD_SHEET_SWEEP_JOB = 'catalogue-held-sheet-sweep';

/** Fourteen days: two working weeks for staff to retry or confirm a trial run (a choice, D-EC-2003). */
export const HELD_SHEET_DAYS = 14;

export async function runCatalogueHeldSheetSweep(
  sql: Sql,
  now: Date = new Date(),
): Promise<{ cleared: number }> {
  const result = await sql`
    UPDATE catalogue_ingest_jobs
       SET payload = NULL, updated_at = now()
     WHERE payload IS NOT NULL
       AND (status IN ('failed', 'cancelled') OR (status = 'completed' AND dry_run))
       AND updated_at < ${now.toISOString()}::timestamptz - make_interval(days => ${HELD_SHEET_DAYS})`;
  return { cleared: result.count };
}
