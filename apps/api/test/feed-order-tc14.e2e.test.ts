import { CanvasFeedList, IdeaList, type CanvasFeedItem } from '@tatva/contracts';
import {
  IDEAS_FEED_ORDER_JOB,
  IDEAS_FEED_ORDER_PENDING_ID,
  MAINTENANCE_QUEUE,
} from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * J-23 feed order keys (Track C Part 14, TC14.3; D-TC-106). With `ideas.feed_order.enabled` on, the
 * Ideas feed and the one Canvas feed page from `ideas_feed_order` (0035) and re-check every row live:
 * on a fresh set the answer is exactly today's query; anything that stops being visible leaves on the
 * next request without a refresh; a newly published photo appears only after a refresh; the switch
 * off runs today's query.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';
const FEED = '/api/v1/canvas/feed';

const server = () => k.server();
const get = (path: string, token?: string) => {
  const r = request(server()).get(path);
  return token ? r.set(bearer(token)) : r;
};
const photoOf = (item: CanvasFeedItem) =>
  item.kind === 'idea' ? item.idea.id : item.design.idea.id;
const setOrder = (enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled, refresh_seconds: 300 })}::jsonb
            WHERE key = 'ideas.feed_order'`;
const refresh = () => h.db.sql`SELECT refresh_ideas_feed_order()`;

async function walk<T extends { next_cursor: string | null }>(
  path: string,
  parse: (body: unknown) => T,
  token?: string,
): Promise<T[]> {
  const pages: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 60; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await get(
      cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path,
      token,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = parse(res.body);
    pages.push(page);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return pages;
}
const ideaPages = (path: string, token?: string) => walk(path, (b) => IdeaList.parse(b), token);
const feedPages = (path: string, token?: string) =>
  walk(path, (b) => CanvasFeedList.parse(b), token);
const ideaIds = async (path: string, token?: string) =>
  (await ideaPages(path, token)).flatMap((p) => p.data.map((i) => i.id));

/** The same walk with the switch off (today's query) and on (the set), every page and its meta. */
async function bothWays(path: string, token?: string) {
  await setOrder(false);
  const live = await ideaPages(path, token);
  const liveFeed = await feedPages(path.replace(IDEAS, FEED), token);
  await setOrder(true);
  const set = await ideaPages(path, token);
  const setFeed = await feedPages(path.replace(IDEAS, FEED), token);
  return { live, set, liveFeed, setFeed };
}

async function work(name: string, n: number, day: string, title = 'Warm living room') {
  const pro = await k.verifiedPro(name);
  const project = await k.kit.published(pro.token, n, title);
  await h.db
    .sql`UPDATE portfolio_projects SET published_at = ${day}::timestamptz WHERE id = ${project.id}`;
  return { pro, project, images: project.images.map((i) => i.id) };
}

const made: Awaited<ReturnType<typeof work>>[] = [];
let member: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9897');
  for (const key of ['features.canvas', 'features.studio', 'features.community']) {
    await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = ${key}`;
  }
  // Each case walks both routes twice; the guest feed bucket would answer 429 part way.
  await h.db.sql`UPDATE settings
                    SET value = value || '{"ideas_guest_per_ip_min":100000,"ideas_member_per_min":100000}'::jsonb
                  WHERE key = 'limits.rate'`;
  // Four professionals, several photos each, on different days (two share a day: ties in pro_newest).
  const days = [
    '2026-10-01T10:00:00Z',
    '2026-10-05T10:00:00Z',
    '2026-10-03T10:00:00Z',
    '2026-10-05T10:00:00Z',
  ];
  for (const [i, day] of days.entries()) {
    made.push(await work(`Order Pro ${['Asha', 'Bina', 'Chitra', 'Deepa'][i]}`, 3, day));
  }
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${made[0]!.images[1]!}`;
  const [cat] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM studio_categories WHERE slug = 'living-rooms'`;
  await h.db.sql`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, status, published_at)
    VALUES ('idea', ${made[1]!.images[0]!}, ${cat!.id}, 'A curated room', 'published', now())`;
  member = await k.homeowner('Order Member', 'homeowner');
  await refresh();
});

afterAll(async () => {
  await setOrder(false);
  await h?.close();
});

describe('J-23 feed order keys (TC14.3)', () => {
  it('1. answers exactly as today on a fresh set: every page, cursor and meta, both routes', async () => {
    for (const path of [`${IDEAS}?limit=2`, `${IDEAS}?limit=5`, IDEAS, `${IDEAS}?room=pooja`]) {
      const r = await bothWays(path);
      expect(r.set.map((p) => p.data)).toEqual(r.live.map((p) => p.data));
      expect(r.set.map((p) => p.meta)).toEqual(r.live.map((p) => p.meta));
      expect(r.set.map((p) => p.next_cursor !== null)).toEqual(
        r.live.map((p) => p.next_cursor !== null),
      );
      expect(r.setFeed.map((p) => p.data)).toEqual(r.liveFeed.map((p) => p.data));
    }
    await setOrder(false);
    const liveCat = await feedPages(`${FEED}?studio_category=living-rooms`);
    await setOrder(true);
    const setCat = await feedPages(`${FEED}?studio_category=living-rooms`);
    expect(setCat.map((p) => p.data)).toEqual(liveCat.map((p) => p.data));
  });

  it('2. answers exactly as today for a member, with a hide and prefs=2', async () => {
    await request(server())
      .post(`${IDEAS}/${made[2]!.images[1]!}/hide`)
      .set(bearer(member.token))
      .expect(201);
    const r = await bothWays(`${IDEAS}?limit=4`, member.token);
    expect(r.set.map((p) => p.data)).toEqual(r.live.map((p) => p.data));
    expect(r.set.flatMap((p) => p.data.map((i) => i.id))).not.toContain(made[2]!.images[1]);
    const prefs = await bothWays(`${IDEAS}?limit=4&prefs=2`, member.token);
    expect(prefs.set.map((p) => p.data)).toEqual(prefs.live.map((p) => p.data));
    expect(prefs.set.map((p) => p.meta)).toEqual(prefs.live.map((p) => p.meta));
  });

  it('3. keeps thin_supply exact without the count window', async () => {
    for (const min of [0, 3, 6, 50]) {
      await h.db
        .sql`UPDATE settings SET value = value || ${JSON.stringify({ thin_supply_min_per_room: min })}::jsonb
                      WHERE key = 'ideas.feed'`;
      for (const path of [
        `${IDEAS}?limit=2`,
        `${IDEAS}?limit=1&room=pooja`,
        `${IDEAS}?room=study`,
      ]) {
        const r = await bothWays(path);
        expect({ min, path, thin: r.set[0]!.meta.thin_supply }).toEqual({
          min,
          path,
          thin: r.live[0]!.meta.thin_supply,
        });
      }
    }
    await h.db.sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":6}'::jsonb
                    WHERE key = 'ideas.feed'`;
  });

  it('4. drops a photo that stops being visible on the next request, with no refresh', async () => {
    await setOrder(true);
    const viewer = await k.homeowner('Order Viewer', 'homeowner');
    const before = await ideaIds(IDEAS, viewer.token);
    const [a, b, c, d] = made;
    // A hidden project, a suspended professional, an excluded photo, a blocked pair, "Not for me".
    await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                    WHERE id = ${a!.project.id}`;
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                     suspension_reason_code = 'fraud_suspected' WHERE id = ${b!.pro.userId}`;
    await h.db
      .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${c!.images[0]!}`;
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                    VALUES (${d!.pro.userId}, ${viewer.userId})`;
    await request(server())
      .post(`${IDEAS}/${c!.images[2]!}/hide`)
      .set(bearer(viewer.token))
      .expect(201);
    try {
      const after = await ideaIds(IDEAS, viewer.token);
      const gone = [...a!.images, ...b!.images, c!.images[0]!, ...d!.images, c!.images[2]!];
      for (const id of gone) expect(before).toContain(id);
      for (const id of gone) expect(after).not.toContain(id);
      expect(after).toEqual(before.filter((id) => !gone.includes(id)));
      const feed = (await feedPages(FEED, viewer.token)).flatMap((p) => p.data).map(photoOf);
      for (const id of gone) expect(feed).not.toContain(id);
    } finally {
      await h.db.sql`UPDATE portfolio_projects SET status = 'published', moderation_hidden_at = NULL
                      WHERE id = ${a!.project.id}`;
      await h.db
        .sql`UPDATE users SET status = 'active', suspended_at = NULL, suspension_reason_code = NULL
                      WHERE id = ${b!.pro.userId}`;
      await h.db
        .sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${c!.images[0]!}`;
    }
  });

  it('5. shows a newly published photo only after a refresh; off runs today', async () => {
    await setOrder(true);
    await refresh();
    const fresh = await work('Order Pro Esha', 2, '2026-10-09T10:00:00Z');
    const stale = await ideaIds(IDEAS);
    for (const id of fresh.images) expect(stale).not.toContain(id);
    await setOrder(false);
    const live = await ideaIds(IDEAS);
    for (const id of fresh.images) expect(live).toContain(id);
    await setOrder(true);
    await refresh();
    expect(await ideaIds(IDEAS)).toEqual(live);
  });

  it('6. publishing through the API asks the worker for one debounced refresh', async () => {
    await setOrder(true);
    await work('Order Pro Farah', 1, '2026-10-10T10:00:00Z');
    await work('Order Pro Gita', 1, '2026-10-11T10:00:00Z');
    const queue = new Queue(MAINTENANCE_QUEUE, { connection: h.valkey.duplicate() });
    try {
      const job = await queue.getJob(IDEAS_FEED_ORDER_PENDING_ID);
      expect(job?.name).toBe(IDEAS_FEED_ORDER_JOB);
      // Debounced: both publishes share the one pending job.
      const delayed = await queue.getDelayed();
      expect(delayed.filter((j) => j.name === IDEAS_FEED_ORDER_JOB)).toHaveLength(1);
    } finally {
      await queue.close();
    }
  });
});
