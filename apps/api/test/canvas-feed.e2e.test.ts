import { CanvasFeedList, IdeaList, type CanvasFeedItem } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * The one Canvas feed (Track C Part 2, TC2.2; D-TC-01, D-TC-09 to D-TC-11) against the real database:
 * the same photos in the same order as `GET /ideas` with designs in place of their own photos, the
 * Studio category filter, the eligibility sweep, cursor scopes, the switches, and `GET /ideas`
 * unchanged.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';
const FEED = '/api/v1/canvas/feed';

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const guest = (path: string) => request(server()).get(path);
const asUser = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const photoOf = (item: CanvasFeedItem) =>
  item.kind === 'idea' ? item.idea.id : item.design.idea.id;

async function walk<T extends { next_cursor: string | null }>(
  path: string,
  parse: (body: unknown) => T,
  token?: string,
): Promise<T[]> {
  const pages: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 60; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const url = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
    const res = token ? await asUser(token, url) : await guest(url);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = parse(res.body);
    pages.push(page);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return pages;
}
const feedPages = (path: string, token?: string) =>
  walk(path, (b) => CanvasFeedList.parse(b), token);
const ideaPages = (path: string, token?: string) => walk(path, (b) => IdeaList.parse(b), token);

async function categoryId(slug: string): Promise<string> {
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM studio_categories WHERE slug = ${slug}`;
  return c!.id;
}

async function design(
  imageId: string,
  category = 'living-rooms',
  status: 'published' | 'hidden' = 'published',
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, status, published_at)
    VALUES ('idea', ${imageId}, ${await categoryId(category)}, 'A curated room',
            ${status}::studio_design_status, now())
    RETURNING id`;
  return d!.id;
}

async function work(name: string, n = 1, title = 'Warm living room') {
  const pro = await k.verifiedPro(name);
  const project = await k.kit.published(pro.token, n, title);
  return { pro, project, images: project.images.map((i) => i.id) };
}

const designs: Record<string, string> = {};
const photos: Record<string, string> = {};
const ineligible: Record<string, { photo: string; design: string }> = {};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9887');
  await flag('features.canvas', true);
  await flag('features.studio', true);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;

  // Three professionals, several photos each, published on different days (order is tested).
  const days = ['2026-10-01T10:00:00Z', '2026-10-05T10:00:00Z', '2026-10-03T10:00:00Z'];
  const made = [];
  for (const [i, day] of days.entries()) {
    const w = await work(`Feed Pro ${['Asha', 'Bina', 'Chitra'][i]}`, 3, `Feed room ${i}`);
    await h.db
      .sql`UPDATE portfolio_projects SET published_at = ${day}::timestamptz WHERE id = ${w.project.id}`;
    made.push(w);
  }
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${made[0]!.images[1]!}`;
  photos.a0 = made[0]!.images[0]!;
  photos.a1 = made[0]!.images[1]!;
  photos.b0 = made[1]!.images[0]!;
  photos.b2 = made[1]!.images[2]!;
  photos.c1 = made[2]!.images[1]!;
  photos.c2 = made[2]!.images[2]!;
  designs.a1 = await design(photos.a1, 'pooja-corners');
  designs.b0 = await design(photos.b0, 'living-rooms');
  designs.b2 = await design(photos.b2, 'living-rooms');
  designs.c1 = await design(photos.c1, 'modular-kitchens');
  designs.c2hidden = await design(photos.c2, 'living-rooms', 'hidden');

  // A photo for each ineligibility reason, each with a published design over it.
  const add = async (name: string, imageId: string) => {
    ineligible[name] = { photo: imageId, design: await design(imageId) };
  };
  const hidden = await work('Hidden Feed Pro');
  await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                 WHERE id = ${hidden.project.id}`;
  await add('hiddenProject', hidden.images[0]!);
  const held = await work('Held Feed Pro');
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${held.project.id}`;
  await add('heldProject', held.images[0]!);
  const suspended = await work('Suspended Feed Pro');
  await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'fraud_suspected' WHERE id = ${suspended.pro.userId}`;
  await add('suspendedPro', suspended.images[0]!);
  const optedOut = await work('Opted Out Feed Pro');
  await k.kit.patch(optedOut.pro.token, optedOut.project.id, { show_in_ideas: false }).expect(200);
  await add('optedOut', optedOut.images[0]!);
  const excluded = await work('Excluded Feed Pro');
  await h.db
    .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${excluded.images[0]!}`;
  await add('excluded', excluded.images[0]!);
  const ai = await work('AI Feed Pro');
  await h.db.sql`UPDATE portfolio_projects SET ai_edited = true WHERE id = ${ai.project.id}`;
  await add('aiEdited', ai.images[0]!);
  const pair = await work('Pair Feed Pro', 2);
  await h.db
    .sql`UPDATE portfolio_images SET pair_role = 'before', pair_key = '6a1b8c2e-3a4d-4e5f-8a6b-7c8d9e0f1a2b'
                 WHERE id = ${pair.images[0]!}`;
  await h.db
    .sql`UPDATE portfolio_images SET pair_role = 'after', pair_key = '6a1b8c2e-3a4d-4e5f-8a6b-7c8d9e0f1a2b'
                 WHERE id = ${pair.images[1]!}`;
  await add('beforeHalf', pair.images[0]!);
  const scan = await work('Scan Feed Pro');
  await h.db.sql`UPDATE files SET scan_status = 'pending'
                 WHERE id = (SELECT file_id FROM portfolio_images WHERE id = ${scan.images[0]!})`;
  await add('scanPending', scan.images[0]!);
});

afterAll(async () => {
  await h?.close();
});

describe('one Canvas feed (TC2.2)', () => {
  it('1. walks the same photos in the same order as GET /ideas, a design in place of its photo', async () => {
    for (const limit of [2, 3, 20]) {
      const ideas = await ideaPages(`${IDEAS}?limit=${limit}`);
      const feed = await feedPages(`${FEED}?limit=${limit}`);
      expect(feed.map((p) => p.data.length)).toEqual(ideas.map((p) => p.data.length));
      expect(feed.map((p) => p.next_cursor !== null)).toEqual(
        ideas.map((p) => p.next_cursor !== null),
      );
      const ideaIds = ideas.flatMap((p) => p.data.map((i) => i.id));
      const feedItems = feed.flatMap((p) => p.data);
      expect(feedItems.map(photoOf)).toEqual(ideaIds);
      // No photo twice across the whole walk.
      expect(new Set(feedItems.map(photoOf)).size).toBe(feedItems.length);
      // Exactly the published designs replace their photos; the hidden one does not.
      const replaced = Object.fromEntries(
        feedItems.filter((i) => i.kind === 'design').map((i) => [i.design.idea.id, i.design.id]),
      );
      expect(replaced).toEqual({
        [photos.a1!]: designs.a1,
        [photos.b0!]: designs.b0,
        [photos.b2!]: designs.b2,
        [photos.c1!]: designs.c1,
      });
      const c2 = feedItems.find((i) => photoOf(i) === photos.c2);
      expect(c2?.kind).toBe('idea');
      // Meta is the Ideas feed's own.
      expect(feed[0]!.meta).toEqual(ideas[0]!.meta);
    }
  });

  it('2. keeps GET /ideas unchanged: its photos equal the one feed with designs read back', async () => {
    const ideas = (await ideaPages(`${IDEAS}?limit=4`)).flatMap((p) => p.data);
    const feed = (await feedPages(`${FEED}?limit=4`)).flatMap((p) => p.data);
    const back = feed.map((i) => (i.kind === 'idea' ? i.idea : i.design.idea));
    expect(back).toEqual(ideas);
    // Every GET /ideas page still parses as the strict IdeaList with no new key.
    const page = (await guest(`${IDEAS}?limit=2`).expect(200)).body as Record<string, unknown>;
    expect(Object.keys(page).sort()).toEqual(['data', 'meta', 'next_cursor']);
    expect(() => IdeaList.parse(page)).not.toThrow();
  });

  it('3. filters by Studio category and refuses an unknown or retired one', async () => {
    const living = (await feedPages(`${FEED}?studio_category=living-rooms`)).flatMap((p) => p.data);
    expect(living.every((i) => i.kind === 'design')).toBe(true);
    expect(living.map((i) => (i.kind === 'design' ? i.design.id : null)).sort()).toEqual(
      [designs.b0, designs.b2].sort(),
    );
    const pooja = (await feedPages(`${FEED}?studio_category=pooja-corners&room=pooja`)).flatMap(
      (p) => p.data,
    );
    expect(pooja.map(photoOf)).toEqual([photos.a1]);
    const unknown = await guest(`${FEED}?studio_category=no-such-category`);
    expect(unknown.status).toBe(400);
    expect(errorOf(unknown.body).code).toBe('VALIDATION_FAILED');
    await h.db
      .sql`UPDATE studio_categories SET status = 'inactive' WHERE slug = 'modular-kitchens'`;
    try {
      const retired = await guest(`${FEED}?studio_category=modular-kitchens`);
      expect(retired.status).toBe(400);
      // A design in a retired category shows as its plain photo.
      const all = (await feedPages(FEED)).flatMap((p) => p.data);
      expect(all.find((i) => photoOf(i) === photos.c1)?.kind).toBe('idea');
    } finally {
      await h.db
        .sql`UPDATE studio_categories SET status = 'active' WHERE slug = 'modular-kitchens'`;
    }
  });

  it('4. never shows an ineligible photo or its design', async () => {
    const all = (await feedPages(FEED)).flatMap((p) => p.data);
    const shownPhotos = new Set(all.map(photoOf));
    const shownDesigns = new Set(all.flatMap((i) => (i.kind === 'design' ? [i.design.id] : [])));
    for (const [name, { photo, design: d }] of Object.entries(ineligible)) {
      expect({ name, photo: shownPhotos.has(photo), design: shownDesigns.has(d) }).toEqual({
        name,
        photo: false,
        design: false,
      });
    }
  });

  it('5. shows a design again as its plain photo while the design is hidden', async () => {
    await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${designs.b0!}`;
    try {
      const all = (await feedPages(FEED)).flatMap((p) => p.data);
      const item = all.find((i) => photoOf(i) === photos.b0);
      expect(item?.kind).toBe('idea');
    } finally {
      await h.db.sql`UPDATE studio_designs SET status = 'published' WHERE id = ${designs.b0!}`;
    }
  });

  it('6. refuses a cursor from the other route, a forged one and one with changed filters', async () => {
    const ideasPage = IdeaList.parse((await guest(`${IDEAS}?limit=2`).expect(200)).body);
    const feedPage = CanvasFeedList.parse((await guest(`${FEED}?limit=2`).expect(200)).body);
    const fromIdeas = await guest(
      `${FEED}?limit=2&cursor=${encodeURIComponent(ideasPage.next_cursor!)}`,
    );
    expect(errorOf(fromIdeas.body).code).toBe('INVALID_CURSOR');
    const fromFeed = await guest(
      `${IDEAS}?limit=2&cursor=${encodeURIComponent(feedPage.next_cursor!)}`,
    );
    expect(errorOf(fromFeed.body).code).toBe('INVALID_CURSOR');
    const forged = `${feedPage.next_cursor!.slice(0, -2)}xx`;
    expect(
      errorOf((await guest(`${FEED}?limit=2&cursor=${encodeURIComponent(forged)}`)).body).code,
    ).toBe('INVALID_CURSOR');
    const changed = await guest(
      `${FEED}?limit=2&studio_category=living-rooms&cursor=${encodeURIComponent(feedPage.next_cursor!)}`,
    );
    expect(errorOf(changed.body).code).toBe('INVALID_CURSOR');
  });

  it('7. hides the work of a blocked member, both ways', async () => {
    const viewer = await k.homeowner('Feed Blocker', 'homeowner');
    const [owner] = await h.db.sql<{ user_id: string }[]>`
      SELECT pr.user_id FROM portfolio_images pi
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
       WHERE pi.id = ${photos.b0!}`;
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${owner!.user_id}, ${viewer.userId})`;
    const seen = (await feedPages(FEED, viewer.token)).flatMap((p) => p.data).map(photoOf);
    expect(seen).not.toContain(photos.b0);
    expect(seen).not.toContain(photos.b2);
    expect(seen).toContain(photos.a0);
  });

  it('8. answers 404 while either switch is off', async () => {
    await flag('features.studio', false);
    try {
      expect((await guest(FEED)).status).toBe(404);
    } finally {
      await flag('features.studio', true);
    }
    await flag('features.canvas', false);
    try {
      expect((await guest(FEED)).status).toBe(404);
    } finally {
      await flag('features.canvas', true);
    }
  });

  it('9. writes one idea_impression row per page, as GET /ideas does', async () => {
    const count = async () =>
      (
        await h.db.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM analytics_events WHERE name = 'idea_impression'`
      )[0]!.n;
    const before = await count();
    const pages = await feedPages(`${FEED}?limit=4`);
    expect((await count()) - before).toBe(pages.length);
  });
});
