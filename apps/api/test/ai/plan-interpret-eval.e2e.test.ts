import { randomUUID } from 'node:crypto';
import { PlanInterpretResponse, type PlanAiInlineCapability } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../harness';
import { bearer, memberFactory } from '../member';
import {
  caseDesignContext,
  type InterpretRow,
  PURPOSE_OF,
  runInterpret,
  scoreInterpret,
} from './plan-eval/interpret-pipeline';
import { loadInterpretSet, type InterpretCase } from './plan-eval/sets';
import { writeEvalRun } from './plan-eval/store';
import { summariseInterpret } from './plan-eval/summary';

/**
 * BF-111 (D-BF-1113; REVIEW): the interpret set through the real `POST /api/v1/plans/interpret`
 * route, the real `PlanAiService` and the fake adapter, against the test database (every capability
 * switched on there, consent given, limits lifted for the one test member). It proves the
 * database-free harness in `plan-interpret-eval.test.ts` gives the same answer on every case, and
 * stores the round 0 results in the existing `ai_eval_runs` table (DS-043): one row per purpose for
 * the fake and one per purpose for the rule-based reader. No real model is called.
 */

let h: Harness;
let token: string;
const URL = '/api/v1/plans/interpret';
const SET_VERSION = 'eval/plan_interpret/v1';
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

const CAPABILITY: Record<ReturnType<typeof PURPOSE_OF>, PlanAiInlineCapability> = {
  brief: 'plan_brief',
  edit: 'plan_edit',
  explain: 'plan_explain',
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const member = memberFactory(h, '9861');
  const ho = await member('Eval Homeowner', 'homeowner');
  token = ho.token;
  await setting('features.plan_studio', { enabled: true });
  await setting('features.ai', { enabled: true });
  const [caps] = await h.db.sql<{ value: Record<string, boolean> }[]>`
    SELECT value FROM settings WHERE key = 'ai.capabilities'`;
  await setting('ai.capabilities', {
    ...caps!.value,
    plan_brief: true,
    plan_edit: true,
    plan_explain: true,
  });
  // One test member sends every case; the estimate caps are lifted here only.
  const lifted = { count: 100_000, period_days: 7, warn_at: 99_999 };
  await setting('ai.limits', { plan_brief: lifted, plan_edit: lifted, plan_explain: lifted });
  await h.db
    .sql`UPDATE settings SET value = value || '{"ai_write_per_min":100000}'::jsonb WHERE key = 'limits.rate'`;
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await request(h.app.getHttpServer())
    .post('/api/v1/me/consents')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
}, 120_000);

afterAll(async () => {
  await h?.close();
});

async function viaRoute(c: InterpretCase): Promise<InterpretRow> {
  const res = await request(h.app.getHttpServer())
    .post(URL)
    .set(bearer(token))
    .send({
      text: c.text,
      purpose: PURPOSE_OF(c),
      context: caseDesignContext(c),
      ...(c.context?.rule_ids?.length ? { rule_ids: c.context.rule_ids } : {}),
    });
  expect(res.status, `${c.id}: ${JSON.stringify(res.body)}`).toBe(200);
  return scoreInterpret(c, 'fake', PlanInterpretResponse.parse(res.body).result);
}

describe('BF-111 interpret set through the real route on the fake', () => {
  it('gives the same answer as the database-free harness on every case, and stores the runs', async () => {
    const set = loadInterpretSet();
    const routed: InterpretRow[] = [];
    for (const c of set.cases) routed.push(await viaRoute(c));
    const harness = await runInterpret(set.cases, 'fake');
    const differ = routed
      .map((r, i) => ({ id: r.id, route: r.actual, harness: harness[i]!.actual }))
      .filter((d) => JSON.stringify(d.route) !== JSON.stringify(d.harness));
    expect(differ).toEqual([]);
    expect(routed.flatMap((r) => [...r.invented_dimension, ...r.invented_direction])).toEqual([]);

    const rule = await runInterpret(set.cases, 'rule');
    for (const [source, rows] of [
      ['fake', routed],
      ['grammar', rule],
    ] as const) {
      for (const purpose of ['brief', 'edit', 'explain'] as const) {
        const ids = new Set(set.cases.filter((c) => PURPOSE_OF(c) === purpose).map((c) => c.id));
        const part = rows.filter((r) => ids.has(r.id));
        const id = await writeEvalRun(h.db.sql, {
          capability: CAPABILITY[purpose],
          set_version: SET_VERSION,
          provider: source,
          model_id: source === 'fake' ? 'fake-text-1' : 'rule-reader-bf111',
          prompt_version: source === 'fake' ? (purpose === 'explain' ? 'p1' : 'p2') : 'none',
          results: part,
          summary: { ...summariseInterpret(source === 'fake' ? 'fake' : 'rule', part) },
          run_by: 'ci',
        });
        const [row] = await h.db.sql<{ n: number; set_version: string }[]>`
          SELECT jsonb_array_length(results)::int AS n, set_version FROM ai_eval_runs WHERE id = ${id}`;
        expect(row).toEqual({ n: part.length, set_version: SET_VERSION });
      }
    }
  }, 600_000);
});
