import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import type { StructuredRequest, StructuredResult } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob } from '../src/ai/run';

/**
 * AI3-05: moodboard and design_brief on J-30 gain the workflow context block only when
 * `ai.workflows.context` lists them, and the run records one `workflow_context` event (ids and
 * counts). Text runs with no input files: no storage is touched (a stub that throws if it is).
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;

class SpyAdapter extends FakeAdapter {
  readonly systems: string[] = [];
  override generateText(req: StructuredRequest): Promise<StructuredResult> {
    this.systems.push(req.system);
    return super.generateText(req);
  }
}
const spy = new SpyAdapter();
const storage = {
  signedRead: () => {
    throw new Error('storage must not be used by a text run');
  },
} as unknown as Storage;
const deps = () => ({
  sql: temp.sql,
  storage,
  registry: new AiRegistry([spy]),
  log: { info: vi.fn(), warn: vi.fn() },
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function setting(key: string, value: unknown) {
  await temp.sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

async function textRun(capability: 'moodboard' | 'design_brief', params: Record<string, unknown>) {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, consent_version, data_left_india)
    VALUES (${owner}, ${capability}::ai_capability, 'fake', 'fake-1', 'local', 'p1', ${hash},
            '{}'::uuid[], ${JSON.stringify(params)}::jsonb, 'ai-processing-0', false)
    RETURNING id`;
  return r!.id;
}

const events = (runId: string) =>
  temp.sql<{ step: string; outcome: string; detail: Record<string, unknown> }[]>`
    SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${runId} AND step = 'workflow_context'`;

const stored = async (capability: string) => {
  const [p] = await temp.sql<{ system: string }[]>`
    SELECT system FROM ai_prompts WHERE capability = ${capability}::ai_capability AND version = 'p1'`;
  return p!.system;
};

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000905', 'Asha', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  // One active instruction rule in a moodboard domain (seed 093 rows are drafts).
  await temp.sql`
    UPDATE ai_rules SET status = 'active' WHERE id = 'DEC-TEXT-01' AND version = 1`;
});
afterAll(async () => temp?.drop());

beforeEach(async () => {
  resetFakeFailures();
  spy.systems.length = 0;
  await setting('ai.routes', {
    design_brief: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    moodboard: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  });
  await setting('ai.providers', { fake: { enabled: true } });
  await setting('ai.workflows.context', { enabled: false, capabilities: [] });
});

const allowed = {
  material: ['oak', 'cane', 'brass'],
  furniture: ['sofa', 'armchair', 'coffee-table'],
};

describe('AI3-05 workflow context on J-30', () => {
  it('off (seed 095): the system text is the stored prompt exactly and no event is written', async () => {
    const runId = await textRun('moodboard', {
      user_text: 'oak and japandi',
      allowed_slugs: allowed,
    });
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    expect(spy.systems).toEqual([await stored('moodboard')]);
    expect(await events(runId)).toEqual([]);
  });

  it('on for another capability only: moodboard is unchanged', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['design_brief'] });
    const runId = await textRun('moodboard', {
      user_text: 'oak and japandi',
      allowed_slugs: allowed,
    });
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    expect(spy.systems).toEqual([await stored('moodboard')]);
    expect(await events(runId)).toEqual([]);
  });

  it('on for moodboard: rules then knowledge after the stored text, one event with counts', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['moodboard'] });
    const runId = await textRun('moodboard', {
      user_text: 'A japandi room with oak',
      room_type: 'bedroom',
      allowed_slugs: allowed,
    });
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const system = spy.systems[0]!;
    const base = await stored('moodboard');
    expect(system.startsWith(`${base}\n\n<tatva_rules>`)).toBe(true);
    expect(system).toContain('Do not add people, pets, text');
    expect(system.indexOf('<tatva_rules>')).toBeLessThan(system.indexOf('<tatva_knowledge>'));
    expect(system).toContain('style/japandi@v1');
    const [e] = await events(runId);
    expect(e!.outcome).toBe('ok');
    expect(e!.detail).toMatchObject({
      workflow_id: 'moodboard',
      step_ids: ['board'],
      context_added: true,
      rules: 1,
      outcome: 'ok',
    });
    expect(Number(e!.detail.knowledge)).toBeGreaterThan(0);
    // Ids and counts only: no rule or knowledge text in the event.
    expect(JSON.stringify(e!.detail)).not.toMatch(/japandi|people/i);
  });

  it('the same inputs give the same system text (cache-stable)', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['moodboard'] });
    const params = { user_text: 'oak cane brass', allowed_slugs: allowed };
    await runAiJob(deps(), await textRun('moodboard', params));
    await runAiJob(deps(), await textRun('moodboard', params));
    expect(spy.systems).toHaveLength(2);
    expect(spy.systems[1]).toBe(spy.systems[0]);
  });

  it('on for design_brief: the brief gains the block and records step brief', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['design_brief'] });
    const runId = await textRun('design_brief', {
      user_text: 'A calm oak living room',
      expected_timeline: 'Not stated',
    });
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    expect(spy.systems[0]!.startsWith(`${await stored('design_brief')}\n\n<tatva_rules>`)).toBe(
      true,
    );
    const [e] = await events(runId);
    expect(e!.detail).toMatchObject({ workflow_id: 'moodboard', step_ids: ['brief'] });
  });
});
