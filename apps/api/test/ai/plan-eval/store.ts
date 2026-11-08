import type { PlanAiInlineCapability } from '@tatva/contracts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DbHandle } from '@tatva/db';

/**
 * DS-043 results store (sub-task 10, D-DS-226): one `ai_eval_runs` row per set and source, in the
 * test database only. Cost and time per case go in `summary` (the table has no columns for them;
 * no migration, prompt section 9).
 */

export interface EvalRunRow {
  capability: PlanAiInlineCapability;
  set_version: string;
  provider: 'fake' | 'grammar';
  model_id: string;
  prompt_version: string;
  results: unknown[];
  summary: Record<string, unknown>;
  run_by: string;
}

export async function writeEvalRun(sql: DbHandle['sql'], row: EvalRunRow): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
    VALUES (${row.capability}::ai_capability, ${row.set_version}, ${row.provider}, ${row.model_id},
            ${row.prompt_version}, ${JSON.stringify(row.results)}::jsonb,
            ${JSON.stringify(row.summary)}::jsonb, ${row.run_by})
    RETURNING id`;
  return r!.id;
}

/**
 * A local results file, written only when `PLAN_EVAL_OUT` names a folder (never in CI by default):
 * how the report's baseline numbers are read back without logging from tests.
 */
export function writeLocalResults(name: string, data: unknown): void {
  const dir = process.env.PLAN_EVAL_OUT;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
}
