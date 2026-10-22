import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countMatches, type DiscoveryFilter, pagePositions } from '../src/modules/discovery/query';

/**
 * The published ordering rule and public scope (DISCOVERY-004, 005, 006; D-P8-09) on fixed
 * fixtures: tier, match score, completeness, latest publication, id. Pages continue exactly where
 * the last one ended.
 */

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
const ids: Record<string, string> = {};
const cat: Record<string, string> = {};
const loc: Record<string, string> = {};
const svc: Record<string, string> = {};

const none: DiscoveryFilter = { categoryId: null, localityIds: [], yearsMin: null, text: null };
const TEXT = { similarity: 0.3, wordSimilarity: 0.6 };

interface Fixture {
  key: string;
  name: string;
  primary: string;
  extra?: string[];
  localities?: string[];
  services?: string[];
  missing: number;
  published: string | null;
  years?: number;
  status?: 'verified' | 'pending';
  userStatus?: 'active' | 'suspended';
}

const FIXTURES: Fixture[] = [
  {
    key: 'a',
    name: 'Sharma Interiors',
    primary: 'carpenter',
    localities: ['dlf'],
    missing: 0,
    published: '2026-10-10T00:00:00Z',
    years: 12,
  },
  {
    key: 'b',
    name: 'Kavya Rao',
    primary: 'designer',
    extra: ['carpenter'],
    localities: ['dlf', 'sec56'],
    missing: 0,
    published: '2026-10-15T00:00:00Z',
    years: 9,
  },
  {
    key: 'c',
    name: 'Neha Bhatia',
    primary: 'carpenter',
    localities: ['sec56'],
    missing: 2,
    published: '2026-10-20T00:00:00Z',
    years: 4,
  },
  {
    key: 'd',
    name: 'Arjun Mehta',
    primary: 'designer',
    services: ['wardrobe'],
    missing: 1,
    published: null,
    years: 3,
  },
  {
    key: 'e',
    name: 'Ravi Singh',
    primary: 'carpenter',
    missing: 0,
    published: '2026-10-12T00:00:00Z',
    status: 'pending',
  },
  {
    key: 'f',
    name: 'Meera Joshi',
    primary: 'designer',
    missing: 0,
    published: '2026-10-18T00:00:00Z',
    userStatus: 'suspended',
  },
  {
    key: 'g',
    name: 'Sharma Designs',
    primary: 'designer',
    missing: 0,
    published: '2026-10-01T00:00:00Z',
    years: 15,
  },
];

beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
  const sql = temp.sql;
  for (const [key, name] of [
    ['carpenter', 'Carpenter'],
    ['designer', 'Interior Designer'],
  ] as const) {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO categories (slug, name, status, published_at)
      VALUES (${key}, ${name}, 'active', now()) RETURNING id`;
    cat[key] = row!.id;
  }
  for (const [key, name] of [
    ['dlf', 'DLF Phase 1'],
    ['sec56', 'Sector 56'],
  ] as const) {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO localities (city_slug, slug, name, sort_order) VALUES ('gurugram', ${key}, ${name}, 1)
      RETURNING id`;
    loc[key] = row!.id;
  }
  const [s] = await sql<{ id: string }[]>`
    INSERT INTO services (category_id, slug, name) VALUES (${cat.designer!}, 'wardrobe', 'Wardrobes')
    RETURNING id`;
  svc.wardrobe = s!.id;

  for (const [n, f] of FIXTURES.entries()) {
    const userStatus = f.userStatus ?? 'active';
    const [u] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, status, suspended_at, suspension_reason_code)
      VALUES (${`+9192000${String(n).padStart(5, '0')}`}, ${userStatus},
              ${userStatus === 'suspended' ? '2026-10-19T00:00:00Z' : null}::timestamptz,
              ${userStatus === 'suspended' ? 'other' : null})
      RETURNING id`;
    const status = f.status ?? 'verified';
    const missing = ['bio', 'services', 'cover', 'team_size'].slice(0, f.missing);
    const [p] = await sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id, verification_status,
                                 verified_at, profile_missing_items, last_portfolio_published_at,
                                 years_experience)
      VALUES (${u!.id}, ${`order-${f.key}`}, ${f.name}, ${cat[f.primary]!}, ${status},
              ${status === 'verified' ? '2026-10-01T00:00:00Z' : null}::timestamptz, ${missing},
              ${f.published}::timestamptz, ${f.years ?? null})
      RETURNING id`;
    ids[f.key] = p!.id;
    for (const e of f.extra ?? []) {
      await sql`INSERT INTO professional_categories (professional_id, category_id)
                VALUES (${p!.id}, ${cat[e]!})`;
    }
    for (const l of f.localities ?? []) {
      await sql`INSERT INTO professional_localities (professional_id, locality_id)
                VALUES (${p!.id}, ${loc[l]!})`;
    }
    for (const sv of f.services ?? []) {
      await sql`INSERT INTO professional_services (professional_id, service_id)
                VALUES (${p!.id}, ${svc[sv]!})`;
    }
  }
});

afterAll(async () => {
  await temp?.drop();
});

const keysOf = (rows: { id: string }[]) =>
  rows.map((r) => Object.entries(ids).find(([, v]) => v === r.id)![0]);

async function all(f: DiscoveryFilter, pageSize = 50) {
  const out: { id: string }[] = [];
  let after = null;
  for (;;) {
    const { positions: page } = await pagePositions(temp.sql, f, after, pageSize);
    out.push(...page.slice(0, pageSize));
    if (page.length <= pageSize) return out;
    after = page[pageSize - 1]!;
  }
}

describe('discovery ordering (D-P8-09)', () => {
  it('shows only public professionals: completeness, then latest publication, then id', async () => {
    // e is unverified and f suspended: never listed. Complete profiles (b, a, g) by latest
    // publication, then d (one item missing, never published) before c (two missing).
    expect(keysOf(await all(none))).toEqual(['b', 'a', 'g', 'd', 'c']);
    expect(await countMatches(temp.sql, none)).toBe(5);
  });

  it('puts primary holders of the requested category before additional holders', async () => {
    const f = { ...none, categoryId: cat.carpenter! };
    expect(keysOf(await all(f))).toEqual(['a', 'c', 'b']);
  });

  it('continues page after page with no repeat and no gap', async () => {
    for (const size of [1, 2, 3]) {
      expect(keysOf(await all(none, size))).toEqual(['b', 'a', 'g', 'd', 'c']);
    }
  });

  it('filters by locality (any of up to five) and by experience', async () => {
    expect(keysOf(await all({ ...none, localityIds: [loc.sec56!] }))).toEqual(['b', 'c']);
    expect(keysOf(await all({ ...none, localityIds: [loc.dlf!, loc.sec56!] }))).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(keysOf(await all({ ...none, yearsMin: 10 }))).toEqual(['a', 'g']);
  });

  it('matches text on names, categories, services and localities, best score first', async () => {
    const text = (q: string) => ({ ...none, text: { q, ...TEXT } });
    // Exact word on two names; the closer name ranks first.
    expect(keysOf(await all(text('sharma interiors')))[0]).toBe('a');
    expect(new Set(keysOf(await all(text('sharma'))))).toEqual(new Set(['a', 'g']));
    // A category name brings every holder, primary or additional.
    expect(new Set(keysOf(await all(text('carpenter'))))).toEqual(new Set(['a', 'b', 'c']));
    // A service name and a locality name.
    expect(keysOf(await all(text('wardrobes')))).toEqual(['d']);
    expect(new Set(keysOf(await all(text('sector 56'))))).toEqual(new Set(['b', 'c']));
    expect(await countMatches(temp.sql, text('zzzz qqqq'))).toBe(0);
  });

  it('keeps text pages stable across a page boundary', async () => {
    const f = { ...none, text: { q: 'carpenter', ...TEXT } };
    expect(keysOf(await all(f, 1))).toEqual(keysOf(await all(f, 50)));
  });
});
