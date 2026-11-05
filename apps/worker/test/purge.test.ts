import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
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
    expect(result).toEqual({ otpChallenges: 0, idempotencyKeys: 1, pendingConsentUsers: 1 });

    const ids = (await sql<{ id: string }[]>`SELECT id FROM users`).map((r) => r.id).sort();
    // The content library holder (0031, D-TC-52) is suspended, so the purge leaves it too.
    expect(ids).toEqual([fresh!.id, active!.id, LIBRARY_HOLDER_USER_ID].sort());
    expect(stale).toBeDefined();
    const [left] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM idempotency_keys`;
    expect(left?.n).toBe(1);
  });

  it('is safe to run again', async () => {
    expect(await runPurge(temp.sql)).toEqual({
      otpChallenges: 0,
      idempotencyKeys: 0,
      pendingConsentUsers: 0,
    });
  });

  it('drops one-time codes after 24 hours but keeps an active lock', async () => {
    const sql = temp.sql;
    const hash = 'b'.repeat(64);
    await sql`
      INSERT INTO otp_challenges (phone_hash, code_hash, created_at, expires_at, locked_until) VALUES
        (${hash}, ${hash}, now() - interval '25 hours', now() - interval '24 hours', NULL),
        (${hash}, ${hash}, now() - interval '25 hours', now() - interval '24 hours', now() + interval '1 hour'),
        (${hash}, ${hash}, now(), now() + interval '5 minutes', NULL)`;
    const result = await runPurge(sql);
    expect(result.otpChallenges).toBe(1);
    const [left] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM otp_challenges`;
    expect(left?.n).toBe(2);
  });
});
