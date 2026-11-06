import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runStudioSearchPopular } from '../src/jobs/studio-search-popular';

/** J-37 popular chips and chip pairs (TC-4b, D-TC-66, D-TC-67) with a fixed clock. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const NOW = new Date('2026-12-01T12:00:00.000Z');
const daysAgo = (d: number, hours = 0) =>
  new Date(NOW.getTime() - d * 86_400_000 - hours * 3_600_000).toISOString();
const users: string[] = [];

beforeAll(async () => {
  temp = await createTempDatabase();
  for (let i = 0; i < 12; i += 1) {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone) VALUES (${`+9190370${String(i).padStart(5, '0')}`}) RETURNING id`;
    users.push(u!.id);
  }
  await temp.sql`UPDATE styles SET status = 'active' WHERE slug IN ('japandi', 'minimal')`;
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  await temp.sql`DELETE FROM analytics_events`;
  await temp.sql`DELETE FROM search_chip_pairs`;
  await temp.sql`UPDATE settings SET value = '{"generated_at":null,"chips":[]}'
                  WHERE key = 'studio.search.popular'`;
});

async function chips(keys: string[], at: string, userId: string | null = null) {
  await temp.sql`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id,
                                  props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'search_chips_used', 1, 'server', ${userId ? 'user' : 'guest'},
            ${userId}, ${JSON.stringify({ surface: 'studio', chip_keys: keys })}::jsonb, ${at}, 'never')`;
}
const popular = async () => {
  const [r] = await temp.sql<{ value: { generated_at: string | null; chips: unknown[] } }[]>`
    SELECT value FROM settings WHERE key = 'studio.search.popular'`;
  return r!.value;
};
const pairs = () =>
  temp.sql<{ chip_a: string; chip_b: string; count: number; window_start: string }[]>`
    SELECT chip_a, chip_b, count, window_start::text FROM search_chip_pairs ORDER BY chip_a, chip_b`;

describe('J-37 studio-search-popular', () => {
  it('counts members once per day and guests once per event, inside the 30-day window', async () => {
    // Five distinct members on one day: japandi reaches the floor (5).
    for (const u of users.slice(0, 5)) await chips(['style:japandi', 'room:living'], daysAgo(1), u);
    // One member searching the same chip ten times in one day counts once.
    for (let i = 0; i < 10; i += 1) await chips(['room:kitchen'], daysAgo(2, i / 10), users[5]);
    // Four guest events count four; with one member it reaches five.
    for (let i = 0; i < 4; i += 1) await chips(['room:pooja'], daysAgo(3));
    await chips(['room:pooja'], daysAgo(3), users[6]);
    // A 31-day-old row is outside the window.
    for (const u of users.slice(7, 12)) await chips(['style:minimal'], daysAgo(31), u);

    const result = await runStudioSearchPopular(temp.sql, NOW);
    expect(result.popular).toBe(3);
    const value = await popular();
    expect(value.generated_at).toBe(NOW.toISOString());
    // Counts are rounded down to 10 (5 to 9 become 0); order by count, then key.
    expect(value.chips).toEqual([
      { key: 'room:living', count: 0 },
      { key: 'room:pooja', count: 0 },
      { key: 'style:japandi', count: 0 },
    ]);
    expect(await pairs()).toEqual([
      {
        chip_a: 'room:living',
        chip_b: 'style:japandi',
        count: 5,
        window_start: '2026-11-01',
      },
    ]);
  });

  it('drops area chips, inactive styles, inactive tags and unknown rooms; rounds counts down to 10', async () => {
    await temp.sql`UPDATE styles SET status = 'inactive' WHERE slug = 'minimal'`;
    await temp.sql`UPDATE tags SET status = 'inactive' WHERE slug = 'cane'`;
    try {
      for (let d = 1; d <= 12; d += 1) {
        for (const u of users) {
          await chips(
            [
              'area:dlf-phase-1',
              'style:minimal',
              'material:cane',
              'room:no_such_room',
              'material:teak',
            ],
            daysAgo(d),
            u,
          );
        }
      }
      await runStudioSearchPopular(temp.sql, NOW);
      // 12 members on 12 days: 144 units.
      expect((await popular()).chips).toEqual([{ key: 'material:teak', count: 140 }]);
      expect(await pairs()).toEqual([]);
    } finally {
      await temp.sql`UPDATE styles SET status = 'active' WHERE slug = 'minimal'`;
      await temp.sql`UPDATE tags SET status = 'active' WHERE slug = 'cane'`;
    }
  });

  it('keeps chips below the floor out and stops at popular_limit', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"popular_limit":2}' WHERE key = 'studio.search'`;
    try {
      for (const u of users.slice(0, 4)) await chips(['room:balcony'], daysAgo(1), u);
      for (const key of ['room:living', 'room:kitchen', 'room:bathroom']) {
        for (const u of users.slice(0, 6)) await chips([key], daysAgo(1), u);
      }
      await runStudioSearchPopular(temp.sql, NOW);
      expect((await popular()).chips).toEqual([
        { key: 'room:bathroom', count: 0 },
        { key: 'room:kitchen', count: 0 },
      ]);
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"popular_limit":12}' WHERE key = 'studio.search'`;
    }
  });

  it('rebuilds pairs in one transaction: a failure leaves the old rows and the old popular value', async () => {
    for (const u of users.slice(0, 5)) await chips(['room:living', 'style:japandi'], daysAgo(1), u);
    await runStudioSearchPopular(temp.sql, NOW);
    const before = { pairs: await pairs(), popular: await popular() };
    expect(before.pairs).toHaveLength(1);

    for (const u of users.slice(0, 5))
      await chips(['room:kitchen', 'style:minimal'], daysAgo(1), u);
    await temp.sql`
      CREATE FUNCTION j37_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'planted failure'; END $$`;
    await temp.sql`
      CREATE TRIGGER j37_fail BEFORE INSERT ON search_chip_pairs
      FOR EACH ROW WHEN (NEW.chip_a = 'room:kitchen') EXECUTE FUNCTION j37_fail()`;
    try {
      await expect(runStudioSearchPopular(temp.sql, NOW)).rejects.toThrow(/planted failure/);
      expect(await pairs()).toEqual(before.pairs);
      expect(await popular()).toEqual(before.popular);
    } finally {
      await temp.sql`DROP TRIGGER j37_fail ON search_chip_pairs`;
      await temp.sql`DROP FUNCTION j37_fail()`;
    }
    await runStudioSearchPopular(temp.sql, NOW);
    expect((await pairs()).map((p) => `${p.chip_a}|${p.chip_b}`)).toEqual([
      'room:kitchen|style:minimal',
      'room:living|style:japandi',
    ]);
  });

  it('refuses a bad setting', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"min_count":0}' WHERE key = 'studio.search'`;
    try {
      await expect(runStudioSearchPopular(temp.sql, NOW)).rejects.toThrow();
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"min_count":5}' WHERE key = 'studio.search'`;
    }
  });

  it('reads no prop but chip_keys (no text can reach it)', () => {
    const source = readFileSync(join(__dirname, '../src/jobs/studio-search-popular.ts'), 'utf8');
    const code = source.replace(/\/\*\*[\s\S]*?\*\//g, '');
    const reads = code.match(/props\s*(->>?|\?)\s*'[a-z_]+'/g) ?? [];
    expect(reads).toEqual(["props -> 'chip_keys'"]);
    expect(code).not.toMatch(/props\s*->>/);
  });
});
