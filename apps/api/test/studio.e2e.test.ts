import { randomUUID } from 'node:crypto';
import {
  BoardDetail,
  StudioCategoryList,
  StudioDesignDetail,
  StudioDesignList,
  StudioStatus,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Design Studio Phase 1 Discovery (28-DESIGN-STUDIO doc 13, Phase 1 acceptance) against the real
 * database, Valkey and the SeaweedFS stand-in: the flag, categories, eligibility through the `ideas`
 * view (DS-03), filters, the signed cursor, blocks both ways, the detail with colours and related
 * designs, save through boards (DS-04), seed marking (DS-07) and one server event per page.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const STUDIO = '/api/v1/studio';
const DESIGNS = `${STUDIO}/designs`;

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const guest = (path: string) => request(server()).get(path);
const asUser = (token: string, path: string) => request(server()).get(path).set(bearer(token));

async function categoryId(slug: string): Promise<string> {
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM studio_categories WHERE slug = ${slug}`;
  return c!.id;
}

/** Inserts a design over a photo, as a curator (or the staging seed) would; returns its id. */
async function design(
  imageId: string,
  opts: {
    category?: string;
    title?: string;
    status?: 'draft' | 'published' | 'hidden';
    seed?: boolean;
    minutesAgo?: number;
  } = {},
): Promise<string> {
  const status = opts.status ?? 'published';
  const at = new Date(Date.now() - (opts.minutesAgo ?? 0) * 60_000).toISOString();
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, is_seed,
                                status, published_at)
    VALUES ('idea', ${imageId}, ${await categoryId(opts.category ?? 'living-rooms')},
            ${opts.title ?? 'A warm living room'}, 'Lime plaster walls and a low teak console.',
            ${opts.seed ?? false}, ${status}::studio_design_status,
            ${status === 'draft' ? null : at})
    RETURNING id`;
  return d!.id;
}

async function feedAll(path: string, token?: string): Promise<StudioDesignList['data']> {
  const out: StudioDesignList['data'] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 30; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const url = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
    const res = token ? await asUser(token, url) : await guest(url);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = StudioDesignList.parse(res.body);
    out.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

/** A verified professional with one published project of `n` photos. */
async function work(name: string, n = 1, title = 'Warm living room') {
  const pro = await k.verifiedPro(name);
  const project = await k.kit.published(pro.token, n, title);
  return { pro, project, images: project.images.map((i) => i.id) };
}

let meera: Awaited<ReturnType<typeof work>>;
let kavya: Awaited<ReturnType<typeof work>>;
const ids: Record<string, string> = {};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9855');
  await flag('features.studio', true);

  meera = await work('Meera Shah', 4, 'Courtyard home');
  kavya = await work('Kavya Rao', 2, 'Compact flat');
  // Rooms on the photos, a style on Meera's project.
  await h.db.sql`UPDATE portfolio_images SET room_type = 'living' WHERE id = ${meera.images[0]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${meera.images[1]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'kitchen' WHERE id = ${meera.images[2]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'living' WHERE id = ${kavya.images[0]!}`;
  await h.db.sql`UPDATE styles SET status = 'active' WHERE slug = 'japandi'`;
  await h.db.sql`INSERT INTO portfolio_project_styles (project_id, style_id)
                 SELECT ${meera.project.id}, id FROM styles WHERE slug = 'japandi'`;
  // Stored colours on the first photo (what J-12 writes, MB-2).
  const [first] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE id = ${meera.images[0]!}`;
  await h.db.sql`INSERT INTO file_features (file_id, dominant_colours)
                 VALUES (${first!.file_id}, ${JSON.stringify([
                   { hex: '#b5543a', weight: 0.6, role: 'dominant' },
                   { hex: '#f4efe6', weight: 0.3, role: 'base' },
                 ])}::jsonb)`;

  // Newest first: living (0), pooja (1), kitchen (2), Kavya living (3), seed (4).
  ids.living = await design(meera.images[0]!, { title: 'Courtyard living room', minutesAgo: 1 });
  ids.pooja = await design(meera.images[1]!, {
    category: 'pooja-corners',
    title: 'Teak pooja niche',
    minutesAgo: 2,
  });
  ids.kitchen = await design(meera.images[2]!, {
    category: 'modular-kitchens',
    title: 'Olive modular kitchen',
    minutesAgo: 3,
  });
  ids.kavya = await design(kavya.images[0]!, { title: 'Compact living room', minutesAgo: 4 });
  ids.seed = await design(kavya.images[1]!, {
    title: 'Sample balcony garden',
    category: 'balconies',
    seed: true,
    minutesAgo: 5,
  });
  ids.draft = await design(meera.images[3]!, { status: 'draft', title: 'Unfinished draft' });
});

afterAll(async () => {
  await h?.close();
});

describe('Design Studio Phase 1 (28-DESIGN-STUDIO)', () => {
  it('1. is unreachable while features.studio is off, except its status', async () => {
    await flag('features.studio', false);
    try {
      expect(StudioStatus.parse((await guest(`${STUDIO}/status`).expect(200)).body)).toEqual({
        enabled: false,
      });
      expect((await guest(`${STUDIO}/categories`)).status).toBe(404);
      expect((await guest(DESIGNS)).status).toBe(404);
      const detail = await guest(`${DESIGNS}/${ids.living}`);
      expect(detail.status).toBe(404);
      expect(errorOf(detail.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    } finally {
      await flag('features.studio', true);
    }
    expect((await guest(`${STUDIO}/status`).expect(200)).body).toEqual({ enabled: true });
  });

  it('2. lists the active categories in their order, and drops an inactive one', async () => {
    const all = StudioCategoryList.parse((await guest(`${STUDIO}/categories`).expect(200)).body);
    expect(all.data.map((c) => c.slug)).toEqual([
      'living-rooms',
      'bedrooms',
      'modular-kitchens',
      'pooja-corners',
      'wardrobes',
      'bathrooms',
      'balconies',
      'dining',
      'study-and-work',
      'small-homes',
    ]);
    await h.db.sql`UPDATE studio_categories SET status = 'inactive' WHERE slug = 'dining'`;
    try {
      const after = StudioCategoryList.parse(
        (await guest(`${STUDIO}/categories`).expect(200)).body,
      );
      expect(after.data.map((c) => c.slug)).not.toContain('dining');
    } finally {
      await h.db.sql`UPDATE studio_categories SET status = 'active' WHERE slug = 'dining'`;
    }
  });

  it('3. serves published designs newest first, with the source photo in the Idea shape', async () => {
    const all = await feedAll(DESIGNS);
    expect(all.map((d) => d.id)).toEqual([ids.living, ids.pooja, ids.kitchen, ids.kavya, ids.seed]);
    const first = all[0]!;
    expect(first).toMatchObject({
      title: 'Courtyard living room',
      category: { slug: 'living-rooms', name: 'Living rooms' },
      is_seed: false,
    });
    expect(first.idea.id).toBe(meera.images[0]);
    expect(first.idea.professional).toMatchObject({ display_name: 'Meera Shah', verified: true });
    expect(first.idea.image.display).toMatch(/\/api\/v1\/public\/images\//);
    expect(first.idea.styles.map((s) => s.slug)).toEqual(['japandi']);
    // DS-07: seed designs say so.
    expect(all.find((d) => d.id === ids.seed)?.is_seed).toBe(true);
    // No draft ever shows.
    expect(all.map((d) => d.id)).not.toContain(ids.draft);
    // No phone, email or price travels.
    expect(JSON.stringify(all)).not.toMatch(/\+91|@|price/i);
  });

  it('4. pages with a signed cursor bound to the filters, with no repeats or gaps', async () => {
    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const url: string = cursor
        ? `${DESIGNS}?limit=2&cursor=${encodeURIComponent(cursor)}`
        : `${DESIGNS}?limit=2`;
      const page = StudioDesignList.parse((await guest(url).expect(200)).body);
      pages.push(page.data.map((d) => d.id));
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    expect(pages.map((p) => p.length)).toEqual([2, 2, 1]);
    expect(pages.flat()).toEqual([ids.living, ids.pooja, ids.kitchen, ids.kavya, ids.seed]);

    // A cursor from the whole feed cannot continue a category feed, and a changed cursor is refused.
    const first = StudioDesignList.parse((await guest(`${DESIGNS}?limit=1`).expect(200)).body);
    const other = await guest(
      `${DESIGNS}?limit=1&category=living-rooms&cursor=${encodeURIComponent(first.next_cursor!)}`,
    );
    expect(other.status).toBe(400);
    expect(errorOf(other.body).code).toBe('INVALID_CURSOR');
    const forged = `${first.next_cursor!.slice(0, -2)}xx`;
    const bad = await guest(`${DESIGNS}?limit=1&cursor=${encodeURIComponent(forged)}`);
    expect(errorOf(bad.body).code).toBe('INVALID_CURSOR');
  });

  it('5. filters by category, room and style, and refuses an unknown category', async () => {
    const living = await feedAll(`${DESIGNS}?category=living-rooms`);
    expect(living.map((d) => d.id)).toEqual([ids.living, ids.kavya]);
    const pooja = await feedAll(`${DESIGNS}?room=pooja`);
    expect(pooja.map((d) => d.id)).toEqual([ids.pooja]);
    const japandi = await feedAll(`${DESIGNS}?style=japandi`);
    expect(japandi.map((d) => d.id)).toEqual([ids.living, ids.pooja, ids.kitchen]);
    const both = await feedAll(`${DESIGNS}?category=living-rooms&style=japandi`);
    expect(both.map((d) => d.id)).toEqual([ids.living]);
    const unknown = await guest(`${DESIGNS}?category=no-such-category`);
    expect(unknown.status).toBe(400);
    expect(errorOf(unknown.body).code).toBe('VALIDATION_FAILED');
    expect((await guest(`${DESIGNS}?room=attic`)).status).toBe(400);
  });

  it('6. shows a design only while its photo is in the ideas view (DS-03)', async () => {
    // The project is hidden by moderation: every design over it disappears, from feed and detail.
    await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                   WHERE id = ${kavya.project.id}`;
    try {
      const all = (await feedAll(DESIGNS)).map((d) => d.id);
      expect(all).not.toContain(ids.kavya);
      expect(all).not.toContain(ids.seed);
      expect((await guest(`${DESIGNS}/${ids.kavya}`)).status).toBe(404);
    } finally {
      await h.db.sql`UPDATE portfolio_projects SET status = 'published', moderation_hidden_at = NULL
                     WHERE id = ${kavya.project.id}`;
    }
    // The professional is suspended.
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                     suspension_reason_code = 'fraud_suspected' WHERE id = ${meera.pro.userId}`;
    try {
      expect((await feedAll(DESIGNS)).map((d) => d.id)).toEqual([ids.kavya, ids.seed]);
    } finally {
      await h.db
        .sql`UPDATE users SET status = 'active', suspended_at = NULL, suspension_reason_code = NULL
                     WHERE id = ${meera.pro.userId}`;
    }
    // A hidden design and one in an inactive category are gone too.
    await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${ids.kitchen!}`;
    await h.db.sql`UPDATE studio_categories SET status = 'inactive' WHERE slug = 'balconies'`;
    try {
      const all = (await feedAll(DESIGNS)).map((d) => d.id);
      expect(all).toEqual([ids.living, ids.pooja, ids.kavya]);
      expect((await guest(`${DESIGNS}/${ids.kitchen}`)).status).toBe(404);
      expect((await guest(`${DESIGNS}/${ids.seed}`)).status).toBe(404);
    } finally {
      await h.db.sql`UPDATE studio_designs SET status = 'published' WHERE id = ${ids.kitchen!}`;
      await h.db.sql`UPDATE studio_categories SET status = 'active' WHERE slug = 'balconies'`;
    }
  });

  it('7. answers a design with its colours and more in its category', async () => {
    const res = await guest(`${DESIGNS}/${ids.living}`).expect(200);
    const d = StudioDesignDetail.parse(res.body);
    expect(d.title).toBe('Courtyard living room');
    expect(d.summary).toBe('Lime plaster walls and a low teak console.');
    expect(d.colours.map((c) => c.hex)).toEqual(['#b5543a', '#f4efe6']);
    // Related: same category, never itself.
    expect(d.related.map((r) => r.id)).toEqual([ids.kavya]);
    // Unknown, draft and malformed ids read alike.
    for (const id of [randomUUID(), ids.draft, 'not-a-uuid']) {
      const miss = await guest(`${DESIGNS}/${id}`);
      expect(miss.status).toBe(404);
      expect(errorOf(miss.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    }
  });

  it('8. hides the work of a blocked member, both ways', async () => {
    const viewer = await k.homeowner('Blocking Homeowner', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${meera.pro.userId}, ${viewer.userId})`;
    const seen = (await feedAll(DESIGNS, viewer.token)).map((d) => d.id);
    expect(seen).toEqual([ids.kavya, ids.seed]);
    expect((await asUser(viewer.token, `${DESIGNS}/${ids.living}`)).status).toBe(404);
    const kavyaDetail = StudioDesignDetail.parse(
      (await asUser(viewer.token, `${DESIGNS}/${ids.kavya}`).expect(200)).body,
    );
    expect(kavyaDetail.related).toEqual([]);
    // Guests still see it.
    expect((await feedAll(DESIGNS)).map((d) => d.id)).toContain(ids.living);
  });

  it('9. saves a design to a board through the existing idea item (DS-04)', async () => {
    await flag('features.boards', true);
    const ho = await k.homeowner('Priya Mehta', 'homeowner');
    const created = await request(server())
      .post('/api/v1/boards')
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Our living room', room_type: 'living' })
      .expect(201);
    const board = BoardDetail.parse(created.body);
    const d = StudioDesignDetail.parse(
      (await asUser(ho.token, `${DESIGNS}/${ids.living}`).expect(200)).body,
    );
    await request(server())
      .post(`/api/v1/boards/${board.id}/items`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'idea', portfolio_image_id: d.idea.id })
      .expect(201);
    const after = BoardDetail.parse(
      (await asUser(ho.token, `/api/v1/boards/${board.id}`).expect(200)).body,
    );
    expect(after.items.map((i) => [i.kind, i.idea?.portfolio_image_id])).toEqual([
      ['idea', meera.images[0]],
    ]);
  });

  it('10. writes one studio_feed_served row per page, never per tile', async () => {
    const count = async () =>
      (
        await h.db.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM analytics_events WHERE name = 'studio_feed_served'`
      )[0]!.n;
    const before = await count();
    await feedAll(`${DESIGNS}?limit=2`);
    expect((await count()) - before).toBe(3);
    const [row] = await h.db.sql<{ props: Record<string, unknown>; user_id: string | null }[]>`
      SELECT props, user_id FROM analytics_events WHERE name = 'studio_feed_served'
       ORDER BY occurred_at DESC LIMIT 1`;
    expect(row!.props).toEqual({ page_size: 1, cursor_depth: 2, filtered: false });
    expect(row!.user_id).toBeNull();
  });

  it('11. loses the design with its photo (cascade), as J-10 erasure would', async () => {
    const extra = await work('Erased Pro', 1, 'Short-lived room');
    const id = await design(extra.images[0]!, { title: 'Gone soon' });
    expect((await guest(`${DESIGNS}/${id}`)).status).toBe(200);
    await h.db.sql`DELETE FROM portfolio_images WHERE id = ${extra.images[0]!}`;
    const [n] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM studio_designs WHERE id = ${id}`;
    expect(n!.n).toBe(0);
    expect((await guest(`${DESIGNS}/${id}`)).status).toBe(404);
  });

  it('13. fills a page past designs whose photos left the ideas view (TC2.1, D-TC-12)', async () => {
    // Two photos excluded from Ideas: their designs are skipped, and pages still come full.
    await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now()
                   WHERE id IN (${meera.images[1]!}, ${meera.images[2]!})`;
    try {
      const first = StudioDesignList.parse((await guest(`${DESIGNS}?limit=2`).expect(200)).body);
      expect(first.data.map((d) => d.id)).toEqual([ids.living, ids.kavya]);
      const second = StudioDesignList.parse(
        (
          await guest(`${DESIGNS}?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`).expect(
            200,
          )
        ).body,
      );
      expect(second.data.map((d) => d.id)).toEqual([ids.seed]);
      expect(second.next_cursor).toBeNull();
    } finally {
      await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL
                     WHERE id IN (${meera.images[1]!}, ${meera.images[2]!})`;
    }
  });

  it('14. embeds each photo exactly as the Ideas detail shows it, main photo included', async () => {
    await flag('features.canvas', true);
    const all = await feedAll(DESIGNS);
    expect(all.find((d) => d.id === ids.living)!.idea.is_main).toBe(true);
    expect(all.find((d) => d.id === ids.pooja)!.idea.is_main).toBe(false);
    for (const d of all) {
      const detail = (await guest(`/api/v1/ideas/${d.idea.id}`).expect(200)).body as Record<
        string,
        unknown
      >;
      const same = Object.fromEntries(Object.keys(d.idea).map((key) => [key, detail[key]]));
      expect(d.idea).toEqual(same);
    }
  });

  it('15. drops a design from feed, detail and related the moment its photo leaves Ideas', async () => {
    const before = StudioDesignDetail.parse(
      (await guest(`${DESIGNS}/${ids.living}`).expect(200)).body,
    );
    expect(before.related.map((r) => r.id)).toEqual([ids.kavya]);
    await h.db
      .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${kavya.images[0]!}`;
    try {
      expect((await feedAll(DESIGNS)).map((d) => d.id)).not.toContain(ids.kavya);
      const miss = await guest(`${DESIGNS}/${ids.kavya}`);
      expect(miss.status).toBe(404);
      expect(errorOf(miss.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
      const after = StudioDesignDetail.parse(
        (await guest(`${DESIGNS}/${ids.living}`).expect(200)).body,
      );
      expect(after.related).toEqual([]);
    } finally {
      await h.db
        .sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${kavya.images[0]!}`;
    }
  });

  it('12. limits guests per IP on the feed', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"studio_guest_per_ip_min":2}'::jsonb
                   WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
    try {
      await guest(DESIGNS).expect(200);
      await guest(DESIGNS).expect(200);
      const third = await guest(DESIGNS);
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(third.headers['retry-after']).toBeDefined();
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"studio_guest_per_ip_min":60}'::jsonb
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });
});
