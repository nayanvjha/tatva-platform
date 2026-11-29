import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chargeRun } from '../src/ai/credits';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * G-24: J-30 charges a finished run its stored credit price once, in the transaction that ends it;
 * a failed run charges nothing; a retried charge writes one row; the balance never goes below zero.
 * Fake adapter, in-memory object store.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const registry = new AiRegistry([new FakeAdapter()]);
const deps = (): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log: { info: vi.fn(), warn: vi.fn() },
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});
const balance = async () =>
  Number(
    (
      await temp.sql<
        { b: number }[]
      >`SELECT balance AS b FROM credit_accounts WHERE user_id = ${owner}`
    )[0]?.b ?? 0,
  );
const ledger = async () =>
  temp.sql<{ kind: string; amount: number; ai_run_id: string | null }[]>`
    SELECT kind, amount, ai_run_id FROM credit_ledger WHERE user_id = ${owner} ORDER BY created_at`;
async function priced(params: Record<string, unknown> = {}, price = 2) {
  const photo = await newFile(temp.sql, owner);
  const id = await newRun(temp.sql, owner, 'room_redesign', {
    inputs: [photo],
    params: { concepts: 2, ...params },
  });
  await temp.sql`UPDATE ai_runs SET credit_price = ${price} WHERE id = ${id}`;
  return id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800024001');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  resetFakeFailures();
  await temp.sql`DELETE FROM credit_ledger`;
  await temp.sql`DELETE FROM credit_accounts`;
  await temp.sql`INSERT INTO credit_accounts (user_id, balance) VALUES (${owner}, 5)`;
  await setting(temp.sql, 'ai.routes', {
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
});

describe('credits on J-30 (G-24)', () => {
  it('charges a finished run its stored price once, and writes the charge on its ledger row', async () => {
    const id = await priced();
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('done');
    expect(await balance()).toBe(3);
    expect(await ledger()).toEqual([{ kind: 'charge', amount: -2, ai_run_id: id }]);
    const [r] = await temp.sql<
      { credits_charged: number }[]
    >`SELECT credits_charged FROM ai_runs WHERE id = ${id}`;
    expect(r!.credits_charged).toBe(2);
    // The same run finishing again (a retried completion) is not charged twice.
    await chargeRun(temp.sql, { id, user_id: owner, capability: 'room_redesign', credit_price: 2 });
    expect(await balance()).toBe(3);
    // G-24 gap: one charge event, ids and amount only, never forwarded; the retry wrote no second one.
    const events = await temp.sql<{ props: unknown; forward_state: string }[]>`
      SELECT props, forward_state FROM analytics_events WHERE name = 'credits_charged' AND entity_id = ${id}`;
    expect(events).toEqual([
      { props: { run_id: id, capability: 'room_redesign', amount: 2 }, forward_state: 'never' },
    ]);
    // The AI role can write the event inside its own transaction (migration 0084); rolled back after.
    const undo = new Error('undo');
    await expect(
      temp.sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE tatva_ai`;
        await tx`INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, entity_id, props, occurred_at, forward_state)
                 VALUES (gen_random_uuid(), 'credits_charged', 1, 'server', 'system', ${owner}, ${id}, '{}'::jsonb, now(), 'never')`;
        throw undo;
      }),
    ).rejects.toBe(undo);
  });

  it('charges nothing for a run that fails, and nothing for a free run', async () => {
    const failing = await priced({ test: { fail: 'policy' } });
    const out = await runAiJob(deps(), failing);
    expect(out.status).not.toBe('done');
    const free = await priced({}, 0);
    expect((await runAiJob(deps(), free)).status).toBe('done');
    expect(await balance()).toBe(5);
    expect(await ledger()).toEqual([]);
  });

  it('never takes the balance below zero (a revoke while the run went on caps the charge)', async () => {
    await temp.sql`UPDATE credit_accounts SET balance = 1 WHERE user_id = ${owner}`;
    const id = await priced({}, 4);
    expect((await runAiJob(deps(), id)).status).toBe('done');
    expect(await balance()).toBe(0);
    expect((await ledger())[0]).toMatchObject({ kind: 'charge', amount: -1 });
  });
});
