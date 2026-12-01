import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';
import {
  activeInstructionRules,
  readWorkflowContextSetting,
  recordWorkflowContextEvent,
  searchKnowledge,
  sqlWorkflowContextLoader,
} from './workflow-context';

/** AI3-05: migration 0100, seed 100 and the shared context reads, as each runtime role. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let userId: string;
let runId: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone) VALUES ('+919000000095') RETURNING id`;
  userId = u!.id;
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, prompt_version, input_hash, consent_version, data_left_india)
    VALUES (${userId}, 'design_turn', 't1', ${'a'.repeat(64)}, 'ai-processing-0', false) RETURNING id`;
  runId = r!.id;
});
afterAll(async () => temp?.drop());

/** Runs `fn` as one role inside a transaction that is rolled back. */
async function asRole<T>(role: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
  let out: T;
  await temp.sql
    .begin(async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      out = await fn(tx as unknown as Sql);
      throw new Error('rollback');
    })
    .catch((e: Error) => {
      if (e.message !== 'rollback') throw e;
    });
  return out!;
}

describe('AI3-05 seed 100 and the setting read', () => {
  it('seeds ai.workflows.context off', async () => {
    expect(await readWorkflowContextSetting(temp.sql)).toEqual({
      enabled: false,
      capabilities: [],
    });
  });

  it('treats a malformed value as off', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE settings SET value = '{"enabled":"yes"}'::jsonb WHERE key = 'ai.workflows.context'`;
      expect(await readWorkflowContextSetting(tx as unknown as Sql)).toBeNull();
      await tx`UPDATE settings SET value = '{"enabled":false,"capabilities":[]}'::jsonb WHERE key = 'ai.workflows.context'`;
    });
  });
});

describe('AI3-05 active instruction rules', () => {
  it('seed 093 instruction rows are drafts, so nothing is read today', async () => {
    expect(await activeInstructionRules(temp.sql, ['spatial', 'interior', 'decor'])).toEqual([]);
  });

  it('reads active rows of the asked domains only, in a stable order, skipping bad values', async () => {
    await temp.sql`
      INSERT INTO ai_rules (id, version, domain, kind, title, value, source, basis, confidence, status, source_kind)
      VALUES ('WF-TEST-02', 1, 'spatial', 'instruction', 'Second', '{"text":"Keep the path."}', 'test', 'assumption', 'low', 'active', 'seed'),
             ('WF-TEST-01', 1, 'spatial', 'instruction', 'First', '{"text":"Keep the door clear."}', 'test', 'assumption', 'low', 'active', 'seed'),
             ('WF-TEST-03', 1, 'decor', 'instruction', 'Other domain', '{"text":"x"}', 'test', 'assumption', 'low', 'active', 'seed'),
             ('WF-TEST-04', 1, 'spatial', 'instruction', 'Bad value', '{"words":"x"}', 'test', 'assumption', 'low', 'active', 'seed'),
             ('WF-TEST-05', 1, 'spatial', 'instruction', 'Draft', '{"text":"y"}', 'test', 'assumption', 'low', 'draft', 'seed')`;
    const rows = await activeInstructionRules(temp.sql, ['spatial']);
    expect(rows).toEqual([
      {
        id: 'WF-TEST-01',
        version: 1,
        domain: 'spatial',
        title: 'First',
        text: 'Keep the door clear.',
      },
      { id: 'WF-TEST-02', version: 1, domain: 'spatial', title: 'Second', text: 'Keep the path.' },
    ]);
    expect(await activeInstructionRules(temp.sql, [])).toEqual([]);
  });
});

describe('AI3-05 the API and worker roles can run every read', () => {
  it.each(['tatva_app', 'tatva_ai', 'tatva_worker'])(
    '%s reads rules and knowledge',
    async (role) => {
      const out = await asRole(role, async (tx) => {
        const loader = sqlWorkflowContextLoader(tx);
        return {
          rules: await loader.instructions(['spatial']),
          hits: await loader.knowledge({ text: 'japandi', limit: 3 }),
        };
      });
      expect(out.rules.map((r) => r.id)).toEqual(['WF-TEST-01', 'WF-TEST-02']);
      expect(out.hits[0]?.key).toBe('japandi');
    },
  );

  // The worker reads every AI setting (`ai.routes` and the rest) on its job connection already;
  // `tatva_ai` alone has no SELECT on settings (0001, 0013), so that is recorded, not changed here.
  it.each(['tatva_app', 'tatva_worker'])('%s reads the setting', async (role) => {
    expect(await asRole(role, (tx) => readWorkflowContextSetting(tx))).toEqual({
      enabled: false,
      capabilities: [],
    });
  });

  it('an any-word query (the context helper form) finds items matching some of the words', async () => {
    const all = await searchKnowledge(temp.sql, { text: 'japandi zzqqx', limit: 5 });
    expect(all).toEqual([]);
    const any = await searchKnowledge(temp.sql, { text: 'japandi or zzqqx or and', limit: 5 });
    expect(any.map((h) => h.key)).toContain('japandi');
  });

  it('the shared search matches the AI3-04 ranking (active only, stable ties)', async () => {
    const hits = await searchKnowledge(temp.sql, { text: 'oak', limit: 5 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => typeof h.score === 'number')).toBe(true);
    const again = await searchKnowledge(temp.sql, { text: 'oak', limit: 5 });
    expect(again.map((h) => h.key)).toEqual(hits.map((h) => h.key));
  });
});

describe('AI3-05 migration 0100: workflow_context events', () => {
  it.each(['tatva_app', 'tatva_ai'])('%s can insert the event', async (role) => {
    const ok = await asRole(role, (tx) =>
      recordWorkflowContextEvent(
        tx,
        runId,
        { startedAt: Date.now() - 5, latencyMs: 5 },
        {
          outcome: 'ok',
          workflow_id: 'project_question',
          step_ids: ['answer'],
          context_added: false,
          rules: 0,
          knowledge: 0,
        },
      ),
    );
    expect(ok).toBe(true);
  });

  it('stores ids and counts with the build timing; a failed write returns false, never throws', async () => {
    const at = Date.now() - 1000;
    expect(
      await recordWorkflowContextEvent(
        temp.sql,
        runId,
        { startedAt: at, latencyMs: 12 },
        {
          outcome: 'ok',
          workflow_id: 'project_question',
          step_ids: ['answer'],
          context_added: true,
          rules: 2,
          knowledge: 3,
        },
      ),
    ).toBe(true);
    const [e] = await temp.sql<
      { step: string; outcome: string; latency_ms: number; detail: unknown }[]
    >`
      SELECT step, outcome, latency_ms, detail FROM ai_run_events WHERE run_id = ${runId}`;
    expect(e).toMatchObject({ step: 'workflow_context', outcome: 'ok', latency_ms: 12 });
    expect(e!.detail).toEqual({
      outcome: 'ok',
      workflow_id: 'project_question',
      step_ids: ['answer'],
      context_added: true,
      rules: 2,
      knowledge: 3,
    });
    expect(
      await recordWorkflowContextEvent(
        temp.sql,
        '00000000-0000-0000-0000-000000000000',
        { startedAt: at, latencyMs: 1 },
        { outcome: 'ok' },
      ),
    ).toBe(false);
  });
});
