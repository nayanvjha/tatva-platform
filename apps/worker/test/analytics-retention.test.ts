import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAnalyticsRetention } from '../src/jobs/analytics-retention';

/** P15 7.9 retention (ANALYTICS-013, D-P15-03) with a fixed clock. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const NOW = new Date('2027-12-15T00:00:00.000Z');

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

async function event(occurredAt: string, opts: { userId?: string; anonymousId?: string } = {}) {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id,
                                  anonymous_id, occurred_at, created_at, forward_state)
    VALUES (gen_random_uuid(), 'prefs_cleared', 1, 'client', ${opts.userId ? 'user' : 'guest'},
            ${opts.userId ?? null}, ${opts.anonymousId ?? null}, ${occurredAt}, ${occurredAt},
            ${opts.userId ? 'pending' : 'held'})
    RETURNING id::text AS id`;
  return row!.id;
}

describe('analytics retention', () => {
  it('reads the seeded setting: 13 months and 30 days', async () => {
    const [row] = await temp.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = 'analytics.retention'`;
    expect(row!.value).toEqual({ months: 13, guest_days: 30 });
  });

  it('deletes rows past 13 months and clears unlinked guest ids past 30 days', async () => {
    const [user] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, status) VALUES ('+919800000090', 'active') RETURNING id`;
    const anon = crypto.randomUUID();
    const old = await event('2026-10-01T00:00:00.000Z', { userId: user!.id });
    const kept = await event('2026-12-01T00:00:00.000Z', { userId: user!.id });
    const oldGuest = await event('2027-11-01T00:00:00.000Z', { anonymousId: anon });
    const freshGuest = await event('2027-12-10T00:00:00.000Z', { anonymousId: anon });
    const linked = await event('2027-11-01T00:00:00.000Z', { userId: user!.id, anonymousId: anon });

    expect(await runAnalyticsRetention(temp.sql, NOW)).toEqual({ deleted: 1, guestsCleared: 1 });
    const rows = await temp.sql<{ id: string; anonymous_id: string | null }[]>`
      SELECT id::text AS id, anonymous_id FROM analytics_events ORDER BY id`;
    const byId = new Map(rows.map((r) => [r.id, r.anonymous_id]));
    expect(byId.has(old)).toBe(false);
    expect(byId.has(kept)).toBe(true);
    expect(byId.get(oldGuest)).toBeNull();
    expect(byId.get(freshGuest)).toBe(anon);
    // A row already linked to a member keeps its id until the member is erased (J-10).
    expect(byId.get(linked)).toBe(anon);
    // Running again changes nothing.
    expect(await runAnalyticsRetention(temp.sql, NOW)).toEqual({ deleted: 0, guestsCleared: 0 });
  });
});
