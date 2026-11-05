import { StudioChipList, StudioSuggestList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdeasSearchService } from '../src/modules/ideas/ideas-search.service';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Studio search aids (Track C Part 4, TC4.3; D-TC-65 to D-TC-67) against the real database and
 * Valkey: suggestions from the dictionary only, popular chips from the J-37 setting, related chips
 * from `search_chip_pairs`, their validation, limits and the Studio switch.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const AIDS = '/api/v1/studio/search';

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const get = (path: string, token?: string) => {
  const r = request(server()).get(`${AIDS}${path}`);
  return token ? r.set(bearer(token)) : r;
};
const suggest = async (q: string) =>
  StudioSuggestList.parse((await get(`/suggest?q=${encodeURIComponent(q)}`).expect(200)).body).data;
const expireDictionary = () => {
  const service: unknown = h.app.get(IdeasSearchService);
  (service as { dictionary: unknown }).dictionary = null;
};
let member: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9894');
  await flag('features.studio', true);
  await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    studio_suggest_guest_per_ip_min: 100_000,
    studio_suggest_member_per_min: 100_000,
  })}::jsonb WHERE key = 'limits.rate'`;
  await h.db.sql`UPDATE styles SET status = 'active' WHERE slug IN ('japandi', 'minimal')`;
  // A professional and a caption with words the dictionary never holds.
  const pro = await k.verifiedPro('Zubin Search');
  await h.db
    .sql`UPDATE professionals SET business_name = 'Japonaise Pootle Works' WHERE id = ${pro.proId}`;
  const project = await k.kit.published(pro.token, 1, 'Japonaise pootle flat');
  await h.db.sql`UPDATE portfolio_images SET caption = 'Pootle japonaise corner'
                 WHERE id = ${project.images[0]!.id}`;
  member = await k.homeowner('Aids Reader', 'homeowner');
  expireDictionary();
});

afterAll(async () => {
  await h?.close();
});

describe('GET /studio/search/suggest (D-TC-65)', () => {
  it('"jap" returns the Japandi style chip', async () => {
    const rows = await suggest('jap');
    expect(rows).toContainEqual({ kind: 'style', slug: 'japandi', label: 'Japandi' });
  });

  it('"poo" returns the pooja room chip first, then the Pooja corners category row', async () => {
    const rows = await suggest('poo');
    expect(rows[0]).toEqual({ kind: 'room', slug: 'pooja', label: 'Pooja room' });
    expect(rows).toContainEqual({
      kind: 'studio_category',
      slug: 'pooja-corners',
      label: expect.stringMatching(/pooja/i),
    });
    expect(rows.findIndex((r) => r.kind === 'studio_category')).toBeGreaterThan(0);
  });

  it('matches a word inside a phrase, one row per chip, at most suggest_limit rows', async () => {
    expect((await suggest('room')).length).toBeLessThanOrEqual(8);
    expect(await suggest('corner')).toContainEqual(
      expect.objectContaining({ kind: 'studio_category', slug: 'pooja-corners' }),
    );
    await h.db
      .sql`UPDATE settings SET value = value || '{"suggest_limit":2}' WHERE key = 'studio.search'`;
    try {
      // The settings cache holds a value for up to 60 s; read it fresh in the test.
      await h.valkey.flushdb();
      const rows = await suggest('b');
      expect(rows).toHaveLength(2);
      const keys = rows.map((r) => `${r.kind}:${r.slug}`);
      expect(new Set(keys).size).toBe(keys.length);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"suggest_limit":8}' WHERE key = 'studio.search'`;
    }
  });

  it('never returns a business name or a caption word', async () => {
    for (const q of ['japon', 'pootle', 'zubin']) {
      const rows = await suggest(q);
      expect(JSON.stringify(rows), q).not.toMatch(/japonaise|pootle|zubin/i);
    }
  });

  it('refuses a digit, over 40 characters, a symbol or an empty q', async () => {
    for (const q of ['9876', 'jap1', 'a'.repeat(41), 'a@b', '']) {
      const res = await get(`/suggest?q=${encodeURIComponent(q)}`);
      expect(res.status, q).toBe(400);
      expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body)).not.toContain('9876');
    }
    expect((await get('/suggest')).status).toBe(400);
  });

  it('shows a new tag once the dictionary cache expires, without a release', async () => {
    expect(await suggest('quartzite')).toEqual([]);
    await h.db.sql`INSERT INTO tags (kind, slug, name, sort_order, meta, introduced_in, status)
                   VALUES ('material', 'quartzite', 'Quartzite', 99, '{}'::jsonb, 1, 'active')`;
    expireDictionary();
    expect(await suggest('quartz')).toEqual([
      { kind: 'material', slug: 'quartzite', label: 'Quartzite' },
    ]);
  });

  it('limits guests per IP past studio_suggest_guest_per_ip_min, with Retry-After', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"studio_suggest_guest_per_ip_min":2}'::jsonb
                   WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
    try {
      await get('/suggest?q=jap').expect(200);
      await get('/suggest?q=jap').expect(200);
      const third = await get('/suggest?q=jap');
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      await get('/suggest?q=jap', member.token).expect(200);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"studio_suggest_guest_per_ip_min":100000}'::jsonb
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });
});

describe('GET /studio/search/popular (D-TC-66)', () => {
  const setPopular = (chips: { key: string; count: number }[]) =>
    h.db
      .sql`UPDATE settings SET value = ${JSON.stringify({ generated_at: new Date().toISOString(), chips })}::jsonb
             WHERE key = 'studio.search.popular'`;

  it('is empty while the stored row is empty', async () => {
    expect(StudioChipList.parse((await get('/popular').expect(200)).body).data).toEqual([]);
  });

  it('serves the stored chips with labels, never counts, dropping inactive ones', async () => {
    await setPopular([
      { key: 'style:japandi', count: 40 },
      { key: 'room:pooja', count: 10 },
      { key: 'style:contemporary', count: 10 },
    ]);
    await h.valkey.flushdb();
    try {
      const res = await get('/popular').expect(200);
      expect(StudioChipList.parse(res.body).data).toEqual([
        { kind: 'style', slug: 'japandi', label: 'Japandi', source: 'exact' },
        { kind: 'room', slug: 'pooja', label: 'Pooja room', source: 'exact' },
      ]);
      expect(res.text).not.toContain('count');
    } finally {
      await setPopular([]);
    }
  });
});

describe('GET /studio/search/related (D-TC-67)', () => {
  beforeAll(async () => {
    await h.db.sql`INSERT INTO search_chip_pairs (chip_a, chip_b, count, window_start) VALUES
      ('room:living', 'style:japandi', 40, current_date - 30),
      ('colour_family:beige', 'room:living', 30, current_date - 30),
      ('room:living', 'style:contemporary', 90, current_date - 30),
      ('material:teak', 'room:living', 20, current_date - 30),
      ('material:teak', 'style:japandi', 50, current_date - 30)`;
  });
  const related = async (...keys: string[]) =>
    StudioChipList.parse(
      (
        await get(`/related?${keys.map((x) => `chips=${encodeURIComponent(x)}`).join('&')}`).expect(
          200,
        )
      ).body,
    ).data.map((c) => `${c.kind}:${c.slug}`);

  it('returns co-occurring chips by count, never a given chip and never an inactive one', async () => {
    // style:contemporary is still draft, so it is left out.
    expect(await related('room:living')).toEqual([
      'style:japandi',
      'colour_family:beige',
      'material:teak',
    ]);
    expect(await related('room:living', 'style:japandi')).toEqual([
      'material:teak',
      'colour_family:beige',
    ]);
    expect(await related('room:kitchen')).toEqual([]);
  });

  it('stops at related_limit', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"related_limit":1}' WHERE key = 'studio.search'`;
    await h.valkey.flushdb();
    try {
      expect(await related('room:living')).toEqual(['style:japandi']);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"related_limit":8}' WHERE key = 'studio.search'`;
    }
  });

  it('answers 400 for no key, a malformed key, too many keys or an unknown key', async () => {
    for (const path of [
      '/related',
      '/related?chips=living%20room',
      '/related?chips=9876543210',
      `/related?${Array.from({ length: 13 }, (_, i) => `chips=room:r${i}`).join('&')}`,
      '/related?chips=style:no-such-style',
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(400);
      expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('the Studio switch', () => {
  it('answers 404 on all three routes while features.studio is off', async () => {
    await flag('features.studio', false);
    await h.valkey.flushdb();
    try {
      for (const path of ['/suggest?q=jap', '/popular', '/related?chips=room:living']) {
        expect((await get(path)).status, path).toBe(404);
      }
    } finally {
      await flag('features.studio', true);
    }
  });
});
