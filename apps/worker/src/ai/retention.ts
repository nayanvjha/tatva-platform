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
 */
export async function runAiRetention(
  sql: Sql,
  data: { runId?: string } = {},
): Promise<RetentionResult> {
  if (data.runId) {
    const out = await sql`
      UPDATE files SET deleted_at = coalesce(deleted_at, now())
       WHERE deleted_at IS NULL AND (
             id IN (SELECT file_id FROM ai_run_outputs WHERE run_id = ${data.runId} AND file_id IS NOT NULL)
          OR (purpose = 'ai_input' AND id IN (SELECT unnest(input_file_ids) FROM ai_runs WHERE id = ${data.runId})
              AND NOT EXISTS (SELECT 1 FROM ai_runs o
                               WHERE o.id <> ${data.runId} AND o.deleted_at IS NULL AND files.id = ANY (o.input_file_ids))))`;
    return { inputs: 0, outputs: out.count, deletedRunFiles: 0, historyTrimmed: 0 };
  }
  const retention = await aiSettings.retention(sql);
  const historyDays = await aiSettings.runHistory(sql);
  const inputs = await sql`
    UPDATE files f SET deleted_at = now()
     WHERE f.purpose = 'ai_input' AND f.deleted_at IS NULL
       AND f.created_at < now() - make_interval(days => ${retention.input_days})
       AND NOT EXISTS (SELECT 1 FROM ai_runs r
                        WHERE f.id = ANY (r.input_file_ids) AND r.status IN ('queued', 'running', 'partial'))`;
  const outputs = await sql`
    UPDATE files f SET deleted_at = now()
      FROM ai_run_outputs o
     WHERE o.file_id = f.id AND f.deleted_at IS NULL AND NOT o.kept
       AND o.created_at < now() - make_interval(days => ${retention.unkept_output_days})`;
  const deletedRunFiles = await sql`
    UPDATE files f SET deleted_at = now()
      FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
     WHERE o.file_id = f.id AND f.deleted_at IS NULL AND r.deleted_at IS NOT NULL`;
  const history = await sql`
    UPDATE ai_runs SET output = NULL, params = '{}'::jsonb
     WHERE created_at < now() - make_interval(days => ${historyDays})
       AND (output IS NOT NULL OR params <> '{}'::jsonb)`;
  return {
    inputs: inputs.count,
    outputs: outputs.count,
    deletedRunFiles: deletedRunFiles.count,
    historyTrimmed: history.count,
  };
}
