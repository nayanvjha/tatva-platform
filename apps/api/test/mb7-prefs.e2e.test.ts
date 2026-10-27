import { CanvasPreferences, IdeaList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * MB-7 Ideas preferences and measuring (prompt 08 sections 5, 12) against the real database,
 * Valkey and the SeaweedFS stand-in. Preferences only narrow the candidate set: the published order
 * is identical with and without them (AC-2).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';
const PREFS = '/api/v1/me/canvas-preferences';

const setting = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const prefsFlag = (enabled: boolean) => setting('features.canvas_prefs', { enabled });
const minFirstPage = (n: number) => setting('ideas.prefs_min_first_page', n);
const server = () => k.server();
const get = (path: string, token?: string) =>
  token ? request(server()).get(path).set(bearer(token)) : request(server()).get(path);
const putPrefs = (token: string, body: object) =>
  request(server()).put(PREFS).set(bearer(token)).send(body);

/** Every page of a feed, following cursors; returns ids in order plus the first page's meta. */
async function feed(path: string, token?: string) {
  const ids: string[] = [];
  let cursor: string | null = null;
  let first: IdeaList['meta'] | null = null;
  for (let i = 0; i < 30; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const url = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
    const res = await get(url, token);
    expect(res.status).toBe(200);
    const page = IdeaList.parse(res.body);
    first ??= page.meta;
    ids.push(...page.data.map((d) => d.id));
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return { ids, meta: first! };
}

/** True when `sub` appears in `full` in the same relative order. */
function isSubsequence(sub: string[], full: string[]): boolean {
  let j = 0;
  for (const id of full) if (j < sub.length && id === sub[j]) j += 1;
  return j === sub.length;
}

const byRoom: Record<string, string[]> = {};
let japandiId: string;
let japandiImage: string;
let homeowner: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9878');
  await setting('features.canvas', { enabled: true });
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  const rooms = ['kitchen', 'kitchen', 'living', 'living', 'bedroom', 'bedroom', 'study'];
  const names = ['Asha', 'Bina', 'Chitra', 'Deepa', 'Esha', 'Farah', 'Gita'];
  for (const [i, room] of rooms.entries()) {
    const p = await k.verifiedPro(`${names[i]} Prefs`);
    const project = await k.kit.published(p.token, 1, `Room ${i}`);
    const image = project.images[0]!.id;
    await h.db.sql`UPDATE portfolio_images SET room_type = ${room}::room_type WHERE id = ${image}`;
    (byRoom[room] ??= []).push(image);
    if (i === 2) {
      // One living room project carries the Japandi style.
      await h.db.sql`UPDATE styles SET status = 'active' WHERE slug = 'japandi'`;
      const [style] = await h.db.sql<
        { id: string }[]
      >`SELECT id FROM styles WHERE slug = 'japandi'`;
      japandiId = style!.id;
      japandiImage = image;
      await k.kit.patch(p.token, project.id, { style_ids: [japandiId] }).expect(200);
    }
    if (i === 6) pro = p;
  }
  homeowner = await k.homeowner('Prefs Home', 'homeowner');
  other = await k.homeowner('Other Home', 'homeowner');
  await minFirstPage(1);
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('MB-7 preferences routes (prompt 08 section 5.1)', () => {
  it('answer 404 while features.canvas_prefs is off, and prefs=1 is ignored', async () => {
    await prefsFlag(false);
    expect((await get(PREFS, homeowner.token)).status).toBe(404);
    expect((await putPrefs(homeowner.token, { style_ids: [], room_types: [] })).status).toBe(404);
    const res = await get(`${IDEAS}?prefs=1`, homeowner.token);
    expect(res.status).toBe(200);
    expect(IdeaList.parse(res.body).meta).toMatchObject({ scope: null, widened: false });
  });

  it('store up to three rooms and three active styles for a homeowner only', async () => {
    await prefsFlag(true);
    expect(CanvasPreferences.parse((await get(PREFS, homeowner.token)).body)).toEqual({
      style_ids: [],
      room_types: [],
    });
    const many = await putPrefs(homeowner.token, {
      style_ids: [],
      room_types: ['kitchen', 'living', 'bedroom', 'study'],
    });
    expect(many.status).toBe(422);
    expect(errorOf(many.body).code).toBe('PREFS_TOO_MANY');
    const [draft] = await h.db.sql<{ id: string }[]>`SELECT id FROM styles WHERE slug = 'minimal'`;
    const inactive = await putPrefs(homeowner.token, { style_ids: [draft!.id], room_types: [] });
    expect(inactive.status).toBe(400);
    expect(errorOf(inactive.body).code).toBe('VALIDATION_FAILED');
    const ok = await putPrefs(homeowner.token, {
      style_ids: [],
      room_types: ['kitchen', 'kitchen'],
    });
    expect(ok.status).toBe(200);
    expect(CanvasPreferences.parse(ok.body)).toEqual({ style_ids: [], room_types: ['kitchen'] });
    expect((await get(PREFS, pro.token)).status).not.toBe(200);
    expect((await putPrefs(pro.token, { style_ids: [], room_types: ['study'] })).status).not.toBe(
      200,
    );
  });
});

describe('MB-7 soft filter on GET /ideas (prompt 08 section 5.2)', () => {
  it('narrows the feed and keeps the published order for every scope (AC-1, AC-2)', async () => {
    await prefsFlag(true);
    const all = (await feed(IDEAS, homeowner.token)).ids;
    const scopes: object[] = [
      { style_ids: [], room_types: ['kitchen'] },
      { style_ids: [japandiId], room_types: [] },
      { style_ids: [japandiId], room_types: ['bedroom'] },
    ];
    for (const scope of scopes) {
      await putPrefs(homeowner.token, scope).expect(200);
      const filtered = await feed(`${IDEAS}?prefs=1`, homeowner.token);
      expect(filtered.meta.widened).toBe(false);
      expect(filtered.meta.scope).not.toBeNull();
      expect(filtered.ids.length).toBeGreaterThan(0);
      expect(filtered.ids.length).toBeLessThan(all.length);
      expect(isSubsequence(filtered.ids, all)).toBe(true);
    }
    // The last scope is OR between rooms and styles: both bedrooms and the Japandi photo.
    const last = await feed(`${IDEAS}?prefs=1`, homeowner.token);
    expect(new Set(last.ids)).toEqual(new Set([...byRoom.bedroom!, japandiImage]));
    // prefs=0 (Show everything) is the whole feed; preferences stay stored.
    expect((await feed(`${IDEAS}?prefs=0`, homeowner.token)).ids).toEqual(all);
    expect(CanvasPreferences.parse((await get(PREFS, homeowner.token)).body).room_types).toEqual([
      'bedroom',
    ]);
  });

  it('widens a thin first page to the whole feed and never widens later pages (AC-3)', async () => {
    await putPrefs(homeowner.token, { style_ids: [], room_types: ['study'] }).expect(200);
    await minFirstPage(5);
    const all = (await feed(IDEAS, homeowner.token)).ids;
    const res = await get(`${IDEAS}?prefs=1&limit=3`, homeowner.token);
    const page = IdeaList.parse(res.body);
    expect(page.meta.widened).toBe(true);
    expect(page.meta.scope).toEqual({ room_types: ['study'], style_ids: [] });
    expect(page.data.map((d) => d.id)).toEqual(all.slice(0, 3));
    // Page 2 of the widened feed continues the whole feed (the cursor carries "widened").
    const next = await get(
      `${IDEAS}?prefs=1&limit=3&cursor=${encodeURIComponent(page.next_cursor!)}`,
      homeowner.token,
    );
    expect(next.status).toBe(200);
    expect(IdeaList.parse(next.body).data.map((d) => d.id)).toEqual(all.slice(3, 6));
    await minFirstPage(1);
  });

  it('binds a cursor to the scope that produced it (AC-4)', async () => {
    await putPrefs(homeowner.token, { style_ids: [], room_types: ['kitchen', 'living'] }).expect(
      200,
    );
    const first = IdeaList.parse((await get(`${IDEAS}?prefs=1&limit=1`, homeowner.token)).body);
    expect(first.meta.widened).toBe(false);
    const cursor = encodeURIComponent(first.next_cursor!);
    // Same cursor without the scope, and after the scope changed: both refused.
    const unscoped = await get(`${IDEAS}?prefs=0&limit=1&cursor=${cursor}`, homeowner.token);
    expect(unscoped.status).toBe(400);
    expect(errorOf(unscoped.body).code).toBe('INVALID_CURSOR');
    await putPrefs(homeowner.token, { style_ids: [], room_types: ['bedroom'] }).expect(200);
    const changed = await get(`${IDEAS}?prefs=1&limit=1&cursor=${cursor}`, homeowner.token);
    expect(changed.status).toBe(400);
    expect(errorOf(changed.body).code).toBe('INVALID_CURSOR');
  });

  it('gives guests, professionals and homeowners without preferences the whole feed (AC-5)', async () => {
    const all = (await feed(IDEAS)).ids;
    expect((await feed(`${IDEAS}?prefs=1`)).meta.scope).toBeNull();
    const proFeed = await feed(`${IDEAS}?prefs=1`, pro.token);
    expect(proFeed.meta.scope).toBeNull();
    expect(proFeed.ids).toEqual(all);
    const fresh = await feed(`${IDEAS}?prefs=1`, other.token);
    expect(fresh.meta).toMatchObject({ scope: null, widened: false });
    expect(fresh.ids).toEqual(all);
  });
});

describe('MB-7 server events (prompt 08 section 5.4)', () => {
  const count = async (name: string) => {
    const [row] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE name = ${name}`;
    return row!.n;
  };

  it('writes one idea_impression per feed page, never per tile (AC-6)', async () => {
    const before = await count('idea_impression');
    const first = IdeaList.parse((await get(`${IDEAS}?limit=2`, homeowner.token)).body);
    expect(first.data.length).toBe(2);
    await get(`${IDEAS}?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`, homeowner.token);
    await get(`${IDEAS}?limit=2`);
    expect((await count('idea_impression')) - before).toBe(3);
    const rows = await h.db.sql<{ props: Record<string, unknown>; user_id: string | null }[]>`
      SELECT props, user_id FROM analytics_events WHERE name = 'idea_impression'
       ORDER BY occurred_at DESC, event_id LIMIT 3`;
    const props = rows.map((r) => r.props);
    expect(props).toContainEqual({
      page_size: 2,
      prefs_active: false,
      widened: false,
      cursor_depth: 1,
    });
    expect(Object.keys(props[0]!).sort()).toEqual([
      'cursor_depth',
      'page_size',
      'prefs_active',
      'widened',
    ]);
    // The guest page stores no user id.
    expect(rows.some((r) => r.user_id === null)).toBe(true);
  });

  it('writes ideas_search_results on the first search page with counts only', async () => {
    const before = await count('ideas_search_results');
    await request(server())
      .post(`${IDEAS}/search`)
      .set(bearer(homeowner.token))
      .send({ q: 'kitchen' })
      .expect(200);
    expect((await count('ideas_search_results')) - before).toBe(1);
    const [row] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'ideas_search_results'
       ORDER BY occurred_at DESC LIMIT 1`;
    expect(Object.keys(row!.props).sort()).toEqual(['chip_count', 'result_count']);
    expect(JSON.stringify(row!.props)).not.toContain('kitchen');
  });
});
