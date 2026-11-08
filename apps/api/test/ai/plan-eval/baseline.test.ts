import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GRAMMAR_MODEL_ID, runGrammarBrief, runGrammarEdit } from './baseline';
import { loadBriefSet, loadEditSet } from './sets';
import { writeEvalRun, writeLocalResults } from './store';
import { summariseBrief, summariseEdit } from './summary';

/**
 * DS-043 sub-task 8: the PS-1 grammar baseline runs every case of the brief and edit sets and
 * writes its summary to `ai_eval_runs` (provider `grammar`). No assertion on its quality beyond
 * "ran every case": the scores are round 0's baseline (a local file when `PLAN_EVAL_OUT` is set).
 */

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
});

afterAll(async () => {
  await temp?.drop();
});

describe('grammar baseline (round 0)', () => {
  it('runs every brief case and stores one ai_eval_runs row', async () => {
    const set = loadBriefSet();
    const results = runGrammarBrief(set.cases);
    expect(results).toHaveLength(set.cases.length);
    expect(results.filter((r) => r.error)).toEqual([]);
    const summary = summariseBrief(set.cases, results);
    writeLocalResults('grammar-brief', summary);
    const id = await writeEvalRun(temp.sql, {
      capability: 'plan_brief',
      set_version: set.set,
      provider: 'grammar',
      model_id: GRAMMAR_MODEL_ID,
      prompt_version: 'grammar',
      results,
      summary,
      run_by: 'ci',
    });
    const [row] = await temp.sql<{ provider: string; n: number }[]>`
      SELECT provider, jsonb_array_length(results)::int AS n FROM ai_eval_runs WHERE id = ${id}`;
    expect(row).toEqual({ provider: 'grammar', n: set.cases.length });
  });

  it('runs every edit case and stores one ai_eval_runs row', async () => {
    const set = loadEditSet();
    const results = runGrammarEdit(set.cases);
    expect(results).toHaveLength(set.cases.length);
    expect(results.filter((r) => r.error)).toEqual([]);
    const summary = summariseEdit(set.cases, results);
    writeLocalResults('grammar-edit', { summary, results });
    await writeEvalRun(temp.sql, {
      capability: 'plan_edit',
      set_version: set.set,
      provider: 'grammar',
      model_id: GRAMMAR_MODEL_ID,
      prompt_version: 'grammar',
      results,
      summary,
      run_by: 'ci',
    });
    const [n] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_eval_runs WHERE set_version = ${set.set}`;
    expect(n!.n).toBe(1);
  });
});
