import { randomUUID } from 'node:crypto';
import { ApiError } from '../src/common/errors/api-error';
import { CapabilityRun } from '../src/modules/ai/call-capability';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { memberFactory } from './member';

/**
 * W0.05 Part B against the real database: the one usage row of an inline call and the envelope
 * reserve under the global `ai_envelope` lock (AC-09, with W0.02 Part 5). The five paths' own
 * fallback cases (AC-06) are in their suites: ai-intake, design-assistant, plan-explain,
 * workspace-generate (prompt assist) and workspace-turns.
 */

let h: Harness;
let a: { token: string; userId: string };
let b: { token: string; userId: string };
let deps: { sql: Harness['db']['sql']; gateway: AiGatewayService; settings: SettingsService };

const ESTIMATE = 40;
const ROUTE = { primary: 'fake', model_id: 'fake-text-1', region: 'local' };
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const start = (userId: string, estimatePaise = ESTIMATE) =>
  CapabilityRun.start(deps, {
    userId,
    capability: 'design_turn',
    promptVersion: 't1',
    inputHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
    consentVersion: 'v1',
    route: ROUTE,
    estimatePaise,
  });
const row = async (id: string) =>
  (
    await h.db.sql<
      {
        status: string;
        cost_paise: number;
        error_code: string | null;
        finished_at: string | null;
        answered_model: string | null;
        provider: string;
        model_id: string;
        output: unknown;
      }[]
    >`SELECT status::text AS status, cost_paise, error_code, finished_at, answered_model, provider, model_id, output
        FROM ai_runs WHERE id = ${id}`
  )[0]!;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  const member = memberFactory(h, '9871');
  a = await member('Asha Menon', 'homeowner');
  b = await member('Bharat Joshi', 'homeowner');
  deps = {
    sql: h.db.sql,
    gateway: h.app.get(AiGatewayService),
    settings: h.app.get(SettingsService),
  };
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.db.sql`DELETE FROM settings WHERE key = 'ai.envelope_paise_month'`;
});

describe('the usage row of an inline call (W0.05)', () => {
  it('starts provisional and never active: failed, unfinished, the estimate held in cost_paise', async () => {
    const run = await start(a.userId);
    expect(await row(run.id)).toMatchObject({
      status: 'failed',
      cost_paise: ESTIMATE,
      error_code: 'PROVIDER_UNAVAILABLE',
      finished_at: null,
    });
    // Not queued, running or partial: a second same-capability call is not refused by the
    // one-active-run index (0067), and the reaper never sees it.
    const second = await start(a.userId);
    expect(second.id).not.toBe(run.id);
    await run.settle();
    await second.settle();
  });

  it('finish writes the outcome on the same row, with answered_model; settle then leaves it alone', async () => {
    const run = await start(a.userId);
    const id = await h.db.sql.begin((tx) =>
      run.finish(tx as never, {
        status: 'done',
        provider: 'fake',
        model_id: 'fake-fallback-1',
        region: 'local',
        answered_model: 'fake-fallback-1',
        params: { kind: 'test' },
        output: { reply: 'ok' },
        tokens_in: 12,
        tokens_out: 4,
        cost_paise: 9,
        error_code: null,
        started: Date.now() - 5,
      }),
    );
    expect(id).toBe(run.id);
    await run.settle();
    expect(await row(run.id)).toMatchObject({
      status: 'done',
      cost_paise: 9,
      error_code: null,
      answered_model: 'fake-fallback-1',
      model_id: 'fake-fallback-1',
      output: { reply: 'ok' },
    });
    expect((await row(run.id)).finished_at).not.toBeNull();
  });

  it('settle closes a row finish never reached: cancelled at no cost when no call was made', async () => {
    const run = await start(a.userId);
    await run.settle();
    expect(await row(run.id)).toMatchObject({
      status: 'cancelled',
      cost_paise: 0,
      error_code: null,
    });
    expect((await row(run.id)).finished_at).not.toBeNull();
  });

  it('a rolled-back final write leaves the row failed with its estimate once a call was made', async () => {
    const run = await start(a.userId);
    // A call was made (the stub fails at once; the provider error is what the path would map).
    await run
      .call({
        resolved: {
          primary: {
            generateText: () => Promise.reject(new Error('boom')),
          } as never,
          modelId: 'fake-text-1',
          region: 'local',
        },
        op: 'generateText',
        req: {
          capability: 'design_turn',
          model_id: 'x',
          prompt_version: 't1',
          system: '',
          user_text: '',
          images: [],
          schema: {},
          max_output_tokens: 10,
        },
        timeoutMs: 1000,
        timeoutMessage: 't',
      })
      .catch(() => undefined);
    await h.db.sql
      .begin(async (tx) => {
        await run.finish(tx as never, {
          status: 'done',
          provider: 'fake',
          model_id: 'fake-text-1',
          region: 'local',
          answered_model: null,
          params: {},
          output: null,
          tokens_in: 1,
          tokens_out: 1,
          cost_paise: 1,
          error_code: null,
          started: Date.now(),
        });
        throw new Error('rolled back');
      })
      .catch(() => undefined);
    await run.settle();
    expect(await row(run.id)).toMatchObject({
      status: 'failed',
      cost_paise: ESTIMATE,
      error_code: 'PROVIDER_UNAVAILABLE',
    });
  });
});

describe('the envelope reserve under the global lock (AC-09)', () => {
  it('month spend one text estimate short: two members at once, exactly one passes, the other 503 paused', async () => {
    const spent = await deps.gateway.monthSpend();
    await setting('ai.envelope_paise_month', spent + ESTIMATE);
    const results = await Promise.allSettled([start(a.userId), start(b.userId)]);
    const passed = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(passed).toHaveLength(1);
    expect(refused).toHaveLength(1);
    const err = refused[0]!.reason as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('AI_DISABLED');
    expect(err.details).toEqual({ reason: 'paused' });
    // The one that passed holds the estimate, so the month spend now reaches the envelope.
    expect(await deps.gateway.monthSpend()).toBe(spent + ESTIMATE);
    await (passed[0] as PromiseFulfilledResult<CapabilityRun>).value.settle();
  });

  it('a refused request writes no row', async () => {
    const spent = await deps.gateway.monthSpend();
    await setting('ai.envelope_paise_month', spent);
    const [before] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_runs`;
    await expect(start(a.userId)).rejects.toMatchObject({ code: 'AI_DISABLED' });
    const [after] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ai_runs`;
    expect(after!.n).toBe(before!.n);
  });

  it('with no envelope set, nothing is refused', async () => {
    const run = await start(a.userId, 1_000_000_000);
    await run.settle();
  });
});
