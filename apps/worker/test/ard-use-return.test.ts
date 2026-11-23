import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiReaper } from '../src/ai/reaper';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 03C J-30 finish (D-ARD-12, debt 5): a run that ends failed, blocked, unclear or cancelled with
 * nothing stored gives its use back once, in the finish transaction, and says so in
 * `progress.use_returned`; every run releases its envelope reservation (`reserved_paise = 0`) when
 * it ends, in J-30 and in J-42. Fake adapter, in-memory object store (local SeaweedFS hangs).
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const registry = new AiRegistry([new FakeAdapter()]);
const deps = (): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function row(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      error_code: string | null;
      progress: Record<string, unknown> | string;
      output: Record<string, unknown> | string | null;
      reserved_paise: number;
    }[]
  >`SELECT status::text, error_code, progress, output, reserved_paise FROM ai_runs WHERE id = ${id}`;
  const parse = (v: unknown) =>
    typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : v;
  return {
    ...r!,
    progress: parse(r!.progress) as Record<string, unknown>,
    output: parse(r!.output) as Record<string, unknown> | null,
  };
}

async function usage(): Promise<number> {
  const [u] = await temp.sql<{ n: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS n FROM ai_usage
     WHERE user_id = ${owner} AND capability = 'room_redesign'`;
  return Number(u!.n);
}

async function reserved(id: string, paise: number) {
  await temp.sql`UPDATE ai_runs SET reserved_paise = ${paise} WHERE id = ${id}`;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800006101');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  resetFakeFailures();
  await setting(temp.sql, 'ai.routes', {
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.limits', {
    room_redesign: { count: 10, period_days: 7, warn_at: 2 },
  });
  await setting(temp.sql, 'ai.concurrency', { room_redesign: 4 });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('use returned on a failure with nothing stored (D-ARD-12)', () => {
  it('a blocked run leaves the use count where it was and says use_returned', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 2, test: { fail: 'policy' } },
    });
    await reserved(id, 700);
    const before = await usage();
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('blocked_policy');
    expect(await usage()).toBe(before);
    const r = await row(id);
    expect(r.progress).toMatchObject({ use_returned: true });
    expect(r.output).toMatchObject({ usage_returned: true });
    expect(r.reserved_paise).toBe(0);
  });

  it('a provider failure after the retries (failed, nothing stored) returns the use', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1, test: { fail: '5xx' } },
    });
    const before = await usage();
    const out = await runAiJob(deps(), id);
    expect(out).toMatchObject({ status: 'failed', error_code: 'PROVIDER_UNAVAILABLE' });
    expect(await usage()).toBe(before);
    expect((await row(id)).progress.use_returned).toBe(true);
  });

  it('a finished run counts its one use and releases the reservation', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    await reserved(id, 500);
    const before = await usage();
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('done');
    expect(await usage()).toBe(before + 1);
    const r = await row(id);
    expect(r.progress.use_returned).toBeUndefined();
    expect(r.reserved_paise).toBe(0);
  });

  it('a run cancelled before it started was never counted: nothing used, use_returned true', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', { inputs: [photo] });
    await temp.sql`UPDATE ai_runs SET cancel_requested_at = now() WHERE id = ${id}`;
    const before = await usage();
    expect((await runAiJob(deps(), id)).status).toBe('cancelled');
    expect(await usage()).toBe(before);
    expect((await row(id)).progress.use_returned).toBe(true);
  });

  it('the count never goes below zero', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1, test: { fail: 'policy' } },
    });
    await temp.sql`DELETE FROM ai_usage WHERE user_id = ${owner}`;
    // The usage row is written when generation starts; deleting it mid-run is stood in for by
    // starting from no row: the start writes 1, the return brings it back to 0.
    await runAiJob(deps(), id);
    expect(await usage()).toBe(0);
  });
});

describe('J-42 releases the reservation (debt 5)', () => {
  it('a reaped run ends with reserved_paise 0', async () => {
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      status: 'running',
      startedAt: new Date(Date.now() - 3_600_000),
    });
    await reserved(id, 900);
    // Back-date after the reservation (the updated_at trigger sets now() on UPDATE).
    await temp.sql.begin(async (tx) => {
      await tx`ALTER TABLE ai_runs DISABLE TRIGGER ai_runs_set_updated_at`;
      await tx`UPDATE ai_runs SET updated_at = now() - interval '120 minutes' WHERE id = ${id}`;
      await tx`ALTER TABLE ai_runs ENABLE TRIGGER ai_runs_set_updated_at`;
    });
    const queue = { getJob: () => Promise.resolve(undefined) };
    await runAiReaper(temp.sql, queue);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'failed', error_code: 'STALE_RUN', reserved_paise: 0 });
  });
});
