import type { Sql } from 'postgres';
import { aiSettings } from './settings';

export interface RetentionResult {
  inputs: number;
  outputs: number;
  deletedRunFiles: number;
  historyTrimmed: number;
}

/**
 * J-31 AI retention (MB-8 T12; OD-10 defaults; 21/10 section 16). Files are only marked deleted
 * here: the existing file purge (J-15) removes the objects and rows, so one code path deletes bytes.
 * With `runId` (from `DELETE /ai/runs/{id}`) it purges that run's files at once; without, it is the
 * daily sweep: `ai_input` photos after `input_days` (never while a run that reads them is active),
 * unkept outputs after `unkept_output_days`, files of soft-deleted runs, and runs older than
 * `run_history_days` lose `output` and `params` but keep cost and provenance.
 *
 * ARD 03A (D-ARD-04): retention is by reference. Every branch skips a file that a saved room, a
 * redesign, a version or a workspace row owns (`ai_file_is_owned_by_project`, migration 0067), so
 * a saved photo, its redesigns and its versions never expire. Unkept outputs also survive while a
 * version uses them or a redesign started from them. An untagged master (`ai_master`, D-ARD-07) is
 * marked deleted only together with its output file, never on its own.
 */
/** Counts output files marked, leaving out the masters that went with them. */
function notMasters(rows: readonly object[]): number {
  return rows.filter((r) => (r as { purpose?: string }).purpose !== 'ai_master').length;
}

export async function runAiRetention(
  sql: Sql,
  data: { runId?: string } = {},
): Promise<RetentionResult> {
  if (data.runId) {
    const out = await sql`
      UPDATE files SET deleted_at = coalesce(deleted_at, now())
       WHERE deleted_at IS NULL AND NOT ai_file_is_owned_by_project(files.id) AND (
             id IN (SELECT file_id FROM ai_run_outputs WHERE run_id = ${data.runId} AND file_id IS NOT NULL)
          OR id IN (SELECT master_file_id FROM ai_run_outputs o
                     WHERE o.run_id = ${data.runId} AND o.master_file_id IS NOT NULL
                       AND (o.file_id IS NULL OR NOT ai_file_is_owned_by_project(o.file_id)))
          OR (purpose = 'ai_input' AND id IN (SELECT unnest(input_file_ids) FROM ai_runs WHERE id = ${data.runId})
              AND NOT EXISTS (SELECT 1 FROM ai_runs o
                               WHERE o.id <> ${data.runId} AND o.deleted_at IS NULL AND files.id = ANY (o.input_file_ids)))
          -- G-11: the run's mask goes with it (the guard keeps it while a live run or edit uses it).
          OR (purpose = 'ai_mask' AND id = (SELECT mask_file_id FROM ai_runs WHERE id = ${data.runId})))
      RETURNING purpose::text AS purpose`;
    return { inputs: 0, outputs: notMasters(out), deletedRunFiles: 0, historyTrimmed: 0 };
  }
  const retention = await aiSettings.retention(sql);
  const historyDays = await aiSettings.runHistory(sql);
  const inputs = await sql`
    UPDATE files f SET deleted_at = now()
     WHERE f.purpose = 'ai_input' AND f.deleted_at IS NULL
       AND f.created_at < now() - make_interval(days => ${retention.input_days})
       AND NOT EXISTS (SELECT 1 FROM ai_runs r
                        WHERE f.id = ANY (r.input_file_ids) AND r.status IN ('queued', 'running', 'partial'))
       AND NOT ai_file_is_owned_by_project(f.id)`;
  // Unkept outputs: the display file and its master go together. An output a version uses, or a
  // redesign started from, is kept (both are also covered by the reference predicate).
  const unkept = sql`
    SELECT o.file_id, o.master_file_id FROM ai_run_outputs o
      JOIN files d ON d.id = o.file_id
     WHERE d.deleted_at IS NULL AND NOT o.kept
       AND o.created_at < now() - make_interval(days => ${retention.unkept_output_days})
       AND NOT EXISTS (SELECT 1 FROM redesign_versions v WHERE v.file_id = o.file_id)
       AND NOT EXISTS (SELECT 1 FROM room_redesigns r WHERE r.source_file_id = o.file_id)
       AND NOT ai_file_is_owned_by_project(o.file_id)`;
  const outputs = await sql`
    WITH u AS (${unkept})
    UPDATE files f SET deleted_at = now()
     WHERE f.deleted_at IS NULL
       AND (f.id IN (SELECT file_id FROM u) OR f.id IN (SELECT master_file_id FROM u WHERE master_file_id IS NOT NULL))
       AND NOT ai_file_is_owned_by_project(f.id)
    RETURNING f.purpose::text AS purpose`;
  const deletedRunFiles = await sql`
    WITH d AS (
      SELECT o.file_id, o.master_file_id FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
       WHERE r.deleted_at IS NOT NULL AND o.file_id IS NOT NULL
         AND NOT ai_file_is_owned_by_project(o.file_id))
    UPDATE files f SET deleted_at = now()
     WHERE f.deleted_at IS NULL
       AND (f.id IN (SELECT file_id FROM d) OR f.id IN (SELECT master_file_id FROM d WHERE master_file_id IS NOT NULL))
       AND NOT ai_file_is_owned_by_project(f.id)
    RETURNING f.purpose::text AS purpose`;
  // G-11: masks of deleted runs (a live run or edit that uses one keeps it through the guard).
  await sql`
    UPDATE files f SET deleted_at = now()
     WHERE f.purpose = 'ai_mask' AND f.deleted_at IS NULL
       AND f.id IN (SELECT mask_file_id FROM ai_runs WHERE deleted_at IS NOT NULL AND mask_file_id IS NOT NULL)
       AND NOT ai_file_is_owned_by_project(f.id)`;
  const history = await sql`
    UPDATE ai_runs SET output = NULL, params = '{}'::jsonb
     WHERE created_at < now() - make_interval(days => ${historyDays})
       AND (output IS NOT NULL OR params <> '{}'::jsonb)`;
  return {
    inputs: inputs.count,
    outputs: notMasters(outputs),
    deletedRunFiles: notMasters(deletedRunFiles),
    historyTrimmed: history.count,
  };
}
