import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runPurge } from '../src/jobs/purge';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

describe('J-09 purge', () => {
  it('removes expired idempotency keys and stale pending_consent users, nothing else', async () => {
    const sql = temp.sql;
    const [stale] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, created_at) VALUES ('+919800000010', now() - interval '25 hours') RETURNING id`;
    const [fresh] = await sql<{ id: string }[]>`
      INSERT INTO users (phone) VALUES ('+919800000011') RETURNING id`;
    const [active] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role, created_at)
      VALUES ('+919800000012', 'Asha', 'active', 'homeowner', now() - interval '30 days') RETURNING id`;
    const hash = 'a'.repeat(64);
    await sql`
      INSERT INTO idempotency_keys (user_id, scope, key, request_hash, created_at, expires_at) VALUES
        (${active!.id}, 'POST /x', gen_random_uuid(), ${hash}, now() - interval '25 hours', now() - interval '1 hour'),
        (${active!.id}, 'POST /x', gen_random_uuid(), ${hash}, now(), now() + interval '23 hours')`;

    const result = await runPurge(sql);
    expect(result).toEqual({ idempotencyKeys: 1, pendingConsentUsers: 1 });

    const ids = (await sql<{ id: string }[]>`SELECT id FROM users`).map((r) => r.id).sort();
    expect(ids).toEqual([fresh!.id, active!.id].sort());
    expect(stale).toBeDefined();
    const [left] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM idempotency_keys`;
    expect(left?.n).toBe(1);
  });

  it('is safe to run again', async () => {
    expect(await runPurge(temp.sql)).toEqual({ idempotencyKeys: 0, pendingConsentUsers: 0 });
  });
});
