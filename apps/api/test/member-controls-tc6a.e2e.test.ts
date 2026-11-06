import { randomUUID } from 'node:crypto';
import {
  BoardDetail,
  BoardDetails,
  CanvasFeedList,
  CanvasPreferences,
  HideResult,
  IdeaList,
  Interests,
  RelatedIdeas,
  StudioDesignDetail,
  StudioFeedList,
  StudioSameMakerList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Member controls (Track C Part 6a, TC-6a; D-TC-91 to D-TC-96) against the real database and Valkey:
 * "Not for me" on designs and ideas removes them from that member's discovery reads only (the one
 * feed, the Studio feed, search, the related rails), never reorders anyone's feed and is undone; the
 * interests page reads and writes MB-7's rooms and styles plus materials and colour families, with
 * limits and retired ids; `prefs=2` narrows the feed with a reason; the board description is owner
 * and recipient readable on new routes and screened. Every route is 404 COMMUNITY_DISABLED while
 * `features.community` is off.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const API = '/api/v1';
const DESIGNS = `${API}/studio/designs`;
const server = () => k.server();
const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const rate = (values: Record<string, number>) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(values)}::jsonb
            WHERE key = 'limits.rate'`;
const get = (path: string, token?: string) =>
  token ? request(server()).get(path).set(bearer(token)) : request(server()).get(path);
const post = (path: string, token: string) => request(server()).post(path).set(bearer(token));
const del = (path: string, token: string) => request(server()).delete(path).set(bearer(token));
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

async function categoryId(slug: string): Promise<string> {
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM studio_categories WHERE slug = ${slug}`;
  return c!.id;
}

async function ideaDesign(imageId: string, title: string, ago: number): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary,
                                status, published_at)
    VALUES ('idea', ${imageId}, ${await categoryId('living-rooms')}, ${title}, 'Lime and teak.',
            'published', ${minutesAgo(ago)})
    RETURNING id`;
  return d!.id;
}

async function tagId(kind: string, slug: string): Promise<string> {
  const [t] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM tags WHERE kind = ${kind}::tag_kind AND slug = ${slug}`;
  return t!.id;
}

async function confirmTag(photoId: string, tag: string): Promise<void> {
  await h.db.sql`
    INSERT INTO file_tags (file_id, tag_id, source)
    SELECT file_id, ${tag}, 'professional'::tag_source FROM portfolio_images WHERE id = ${photoId}`;
}

/** Every tile id of the one feed (designs by design id, ideas by photo id), all pages. */
async function canvasAll(token?: string, query = ''): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const q = `${API}/canvas/feed?limit=50${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page = CanvasFeedList.parse((await get(q, token).expect(200)).body);
    for (const item of page.data) out.push(item.kind === 'design' ? item.design.id : item.idea.id);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

async function ideasAll(token?: string): Promise<string[]> {
  const page = IdeaList.parse((await get(`${API}/ideas?limit=50`, token).expect(200)).body);
  return page.data.map((i) => i.id);
}

async function studioAll(token?: string): Promise<string[]> {
  const page = StudioFeedList.parse(
    (await get(`${API}/studio/feed?limit=50`, token).expect(200)).body,
  );
  return page.data.map((i) => i.design.id);
}

async function findAll(token: string): Promise<string[]> {
  const res = await post(`${API}/studio/find`, token).send({ category: 'living-rooms' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { data: { design: { id: string } }[] }).data.map((i) => i.design.id);
}

type Pro = Awaited<ReturnType<ReturnType<typeof conversationKit>['verifiedPro']>>;
let meera: Pro;
let ravi: Pro;
const photos = {} as Record<'a0' | 'a1' | 'b0' | 'c0' | 'c1', string>;
const designs = {} as Record<'a0' | 'b0' | 'c0', string>;
let asha: { token: string; userId: string };
let neha: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 4 });
  k = conversationKit(h, '9894');
  for (const key of [
    'features.canvas',
    'features.studio',
    'features.boards',
    'features.community',
  ]) {
    await flag(key, true);
  }
  await rate({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    studio_detail_per_min: 100_000,
    ideas_member_per_min: 100_000,
    ideas_search_member_per_min: 100_000,
    ideas_related_per_min: 100_000,
    studio_hide_per_min: 100_000,
  });
  meera = await k.verifiedPro('Meera Shah');
  ravi = await k.verifiedPro('Ravi Kumar');
  const a = await k.kit.published(meera.token, 2, 'Courtyard home');
  const b = await k.kit.published(meera.token, 1, 'Garden flat');
  const c = await k.kit.published(ravi.token, 2, 'Compact flat');
  Object.assign(photos, {
    a0: a.images[0]!.id,
    a1: a.images[1]!.id,
    b0: b.images[0]!.id,
    c0: c.images[0]!.id,
    c1: c.images[1]!.id,
  });
  for (const [key, room] of Object.entries({
    a0: 'living',
    a1: 'kitchen',
    b0: 'living',
    c0: 'living',
    c1: 'kitchen',
  })) {
    await h.db
      .sql`UPDATE portfolio_images SET room_type = ${room}::room_type WHERE id = ${photos[key as keyof typeof photos]}`;
  }
  designs.a0 = await ideaDesign(photos.a0, 'Courtyard living room in lime', 1);
  designs.b0 = await ideaDesign(photos.b0, 'Garden flat living room', 2);
  designs.c0 = await ideaDesign(photos.c0, 'Compact living room in lime', 3);
  asha = await k.homeowner('Asha Rao', 'homeowner');
  neha = await k.homeowner('Neha Jain', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('the switch', () => {
  it('answers 404 COMMUNITY_DISABLED on every new member route while features.community is off', async () => {
    await flag('features.community', false);
    try {
      for (const res of [
        await post(`${DESIGNS}/${designs.a0}/hide`, asha.token),
        await del(`${DESIGNS}/${designs.a0}/hide`, asha.token),
        await post(`${API}/ideas/${photos.a1}/hide`, asha.token),
        await get(`${API}/me/interests`, asha.token),
        await request(server())
          .put(`${API}/me/interests`)
          .set(bearer(asha.token))
          .send({ room_types: [], style_ids: [], material_ids: [], colour_family_ids: [] }),
      ]) {
        expect(res.status).toBe(404);
        expect(errorOf(res.body).code).toBe('COMMUNITY_DISABLED');
      }
      // prefs=2 is ignored while off: no interests applied, and the key is present as null.
      const page = CanvasFeedList.parse(
        (await get(`${API}/canvas/feed?prefs=2`, asha.token).expect(200)).body,
      );
      expect(page.meta.interests).toBeNull();
    } finally {
      await flag('features.community', true);
    }
  });
});

describe('"Not for me" (D-TC-93)', () => {
  it('hides a design from the one feed, the Studio feed, find and same-maker for that member only', async () => {
    const before = await canvasAll(neha.token);
    expect(await canvasAll(asha.token)).toEqual(before);
    expect(before).toContain(designs.a0);

    const first = HideResult.parse(
      (await post(`${DESIGNS}/${designs.a0}/hide`, asha.token).expect(201)).body,
    );
    expect(first).toEqual({ hidden: true });
    // Idempotent: the second hide changes nothing.
    await post(`${DESIGNS}/${designs.a0}/hide`, asha.token).expect(201);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM studio_hidden WHERE user_id = ${asha.userId}`;
    expect(n!.n).toBe(1);

    const mine = await canvasAll(asha.token);
    expect(mine).not.toContain(designs.a0);
    expect(mine).not.toContain(photos.a0); // its photo does not come back as an idea tile either
    // Removal only: the rest keeps its relative order.
    expect(mine).toEqual(before.filter((id) => id !== designs.a0));
    // Nobody else's feed changes.
    expect(await canvasAll(neha.token)).toEqual(before);
    expect(await canvasAll()).toEqual(before);

    expect(await studioAll(asha.token)).not.toContain(designs.a0);
    expect(await studioAll(neha.token)).toContain(designs.a0);
    expect(await findAll(asha.token)).not.toContain(designs.a0);
    expect(await findAll(neha.token)).toContain(designs.a0);
    const rail = StudioSameMakerList.parse(
      (await get(`${DESIGNS}/${designs.b0}/same-maker`, asha.token).expect(200)).body,
    );
    expect(rail.data.map((d) => d.id)).not.toContain(designs.a0);
    const related = StudioDesignDetail.parse(
      (await get(`${DESIGNS}/${designs.c0}`, asha.token).expect(200)).body,
    ).related.map((d) => d.id);
    expect(related).not.toContain(designs.a0);
    // The detail itself stays readable, so the member can undo from it.
    await get(`${DESIGNS}/${designs.a0}`, asha.token).expect(200);

    const undone = HideResult.parse(
      (await del(`${DESIGNS}/${designs.a0}/hide`, asha.token).expect(200)).body,
    );
    expect(undone).toEqual({ hidden: false });
    await del(`${DESIGNS}/${designs.a0}/hide`, asha.token).expect(200); // a no-op when absent
    expect(await canvasAll(asha.token)).toEqual(before);
  });

  it('hides an idea from Ideas, the one feed, search and related, and undo restores it', async () => {
    expect(await ideasAll(asha.token)).toContain(photos.a1);
    await post(`${API}/ideas/${photos.a1}/hide`, asha.token).expect(201);
    expect(await ideasAll(asha.token)).not.toContain(photos.a1);
    expect(await ideasAll(neha.token)).toContain(photos.a1);
    expect(await canvasAll(asha.token)).not.toContain(photos.a1);
    const search = await request(server())
      .post(`${API}/ideas/search`)
      .set(bearer(asha.token))
      .send({ q: 'courtyard' });
    expect(search.status, JSON.stringify(search.body)).toBe(200);
    expect((search.body as IdeaList).data.map((i) => i.id)).not.toContain(photos.a1);
    const related = async (token: string) =>
      RelatedIdeas.parse(
        (await get(`${API}/ideas/${photos.c1}/related`, token).expect(200)).body,
      ).data.map((i) => i.id);
    expect(await related(neha.token)).toContain(photos.a1);
    expect(await related(asha.token)).not.toContain(photos.a1);
    await get(`${API}/ideas/${photos.a1}`, asha.token).expect(200);
    await del(`${API}/ideas/${photos.a1}/hide`, asha.token).expect(200);
    expect(await ideasAll(asha.token)).toContain(photos.a1);
  });

  it('answers the same 404 as the detail for unknown, malformed and blocked items, and 401 for guests', async () => {
    for (const res of [
      await post(`${DESIGNS}/${randomUUID()}/hide`, asha.token),
      await post(`${DESIGNS}/not-a-uuid/hide`, asha.token),
    ]) {
      expect(res.status).toBe(404);
      expect(errorOf(res.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    }
    for (const res of [
      await post(`${API}/ideas/${randomUUID()}/hide`, asha.token),
      await del(`${API}/ideas/not-a-uuid/hide`, asha.token),
    ]) {
      expect(res.status).toBe(404);
      expect(errorOf(res.body).code).toBe('IDEA_NOT_FOUND');
    }
    await request(server()).post(`${DESIGNS}/${designs.a0}/hide`).expect(401);
    // Blocks both ways: neither side can hide (or learn about) the other's work.
    for (const [blocker, blocked] of [
      [neha.userId, meera.userId],
      [meera.userId, neha.userId],
    ] as const) {
      await h.db
        .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${blocker}, ${blocked})`;
      try {
        const d = await post(`${DESIGNS}/${designs.a0}/hide`, neha.token);
        expect(d.status).toBe(404);
        expect(errorOf(d.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
        const i = await post(`${API}/ideas/${photos.a1}/hide`, neha.token);
        expect(i.status).toBe(404);
        expect(errorOf(i.body).code).toBe('IDEA_NOT_FOUND');
      } finally {
        await h.db
          .sql`DELETE FROM blocks WHERE blocker_user_id = ${blocker} AND blocked_user_id = ${blocked}`;
      }
    }
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM studio_hidden WHERE user_id = ${neha.userId}`;
    expect(n!.n).toBe(0);
  });

  it('keeps a hide row when the item later becomes ineligible, and the item never returns through it', async () => {
    await post(`${DESIGNS}/${designs.c0}/hide`, asha.token).expect(201);
    await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${designs.c0}`;
    try {
      const [n] = await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM studio_hidden
         WHERE user_id = ${asha.userId} AND item_id = ${designs.c0}`;
      expect(n!.n).toBe(1);
      expect(await studioAll(asha.token)).not.toContain(designs.c0);
      expect(await studioAll(neha.token)).not.toContain(designs.c0);
    } finally {
      await h.db.sql`UPDATE studio_designs SET status = 'published' WHERE id = ${designs.c0}`;
      await h.db.sql`DELETE FROM studio_hidden WHERE user_id = ${asha.userId}`;
    }
  });

  it('limits hides per member with 429 and Retry-After', async () => {
    await rate({ studio_hide_per_min: 2 });
    await h.valkey.flushdb();
    try {
      await post(`${DESIGNS}/${designs.b0}/hide`, neha.token).expect(201);
      await del(`${DESIGNS}/${designs.b0}/hide`, neha.token).expect(200);
      const res = await post(`${DESIGNS}/${designs.b0}/hide`, neha.token);
      expect(res.status).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      await rate({ studio_hide_per_min: 100_000 });
      await h.valkey.flushdb();
    }
  });
});

describe('interests (D-TC-94 to D-TC-96)', () => {
  const put = (token: string, body: object) =>
    request(server()).put(`${API}/me/interests`).set(bearer(token)).send(body);
  const empty = { room_types: [], style_ids: [], material_ids: [], colour_family_ids: [] };

  it('starts empty with the options and limits, and is for homeowners only', async () => {
    const got = Interests.parse((await get(`${API}/me/interests`, asha.token).expect(200)).body);
    expect(got).toMatchObject({ ...empty });
    expect(got.limits).toEqual({ rooms: 3, styles: 3, materials: 5, colour_families: 5 });
    expect(got.options.materials.map((o) => o.slug)).toContain('oak');
    expect(got.options.colour_families.length).toBeGreaterThan(0);
    await get(`${API}/me/interests`, meera.token).expect(403);
  });

  it('writes MB-7 rooms and styles and the chosen tags, replacing per axis', async () => {
    await flag('features.canvas_prefs', true);
    const oak = await tagId('material', 'oak');
    const teak = await tagId('material', 'teak');
    const beige = await tagId('colour_family', 'beige');
    const [style] = await h.db.sql<{ id: string }[]>`
      UPDATE styles SET status = 'active'
       WHERE id = (SELECT id FROM styles ORDER BY sort_order LIMIT 1) RETURNING id`;
    const saved = Interests.parse(
      (
        await put(asha.token, {
          room_types: ['living', 'living'],
          style_ids: [style!.id],
          material_ids: [oak, teak],
          colour_family_ids: [beige],
        }).expect(200)
      ).body,
    );
    expect(saved.room_types).toEqual(['living']);
    expect(saved.material_ids.sort()).toEqual([oak, teak].sort());
    expect(saved.colour_family_ids).toEqual([beige]);
    // MB-7's route reads the same rooms and styles, unchanged.
    expect(
      CanvasPreferences.parse(
        (await get(`${API}/me/canvas-preferences`, asha.token).expect(200)).body,
      ),
    ).toEqual({ style_ids: [style!.id], room_types: ['living'] });
    const rows = await h.db.sql<{ axis: string; weight: number; source: string }[]>`
      SELECT axis::text, weight, source::text FROM user_interests WHERE user_id = ${asha.userId}`;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.weight === 1 && r.source === 'chosen')).toBe(true);
    // Replace: one material only.
    const next = Interests.parse(
      (await put(asha.token, { ...empty, material_ids: [teak] }).expect(200)).body,
    );
    expect(next).toMatchObject({ ...empty, material_ids: [teak] });
  });

  it('refuses too many and unknown or retired ids with the offending ids', async () => {
    const materials = (
      await h.db.sql<{ id: string }[]>`
        SELECT id FROM tags WHERE kind = 'material' AND status = 'active' ORDER BY sort_order LIMIT 6`
    ).map((r) => r.id);
    const tooMany = await put(asha.token, { ...empty, material_ids: materials });
    expect(tooMany.status).toBe(422);
    expect(errorOf(tooMany.body)).toMatchObject({
      code: 'INTERESTS_TOO_MANY',
      details: { axis: 'material_ids', max: 5 },
    });
    const rooms = await put(asha.token, {
      ...empty,
      room_types: ['living', 'kitchen', 'bedroom', 'bathroom'],
    });
    expect(errorOf(rooms.body)).toMatchObject({
      code: 'INTERESTS_TOO_MANY',
      details: { axis: 'room_types' },
    });
    const ghost = randomUUID();
    const beige = await tagId('colour_family', 'beige');
    // A colour family id sent as a material is unknown on that axis.
    const unknown = await put(asha.token, {
      ...empty,
      material_ids: [materials[0]!, ghost, beige],
    });
    expect(unknown.status).toBe(422);
    expect(errorOf(unknown.body)).toMatchObject({
      code: 'INTERESTS_UNKNOWN',
      details: { axis: 'material_ids' },
    });
    expect((errorOf(unknown.body).details as { ids: string[] }).ids.sort()).toEqual(
      [ghost, beige].sort(),
    );
    // A tag retired after it was chosen drops out on read with no error.
    await put(asha.token, { ...empty, material_ids: [materials[0]!] }).expect(200);
    await h.db.sql`UPDATE tags SET status = 'inactive' WHERE id = ${materials[0]!}`;
    try {
      const got = Interests.parse((await get(`${API}/me/interests`, asha.token).expect(200)).body);
      expect(got.material_ids).toEqual([]);
      expect(got.options.materials.map((o) => o.id)).not.toContain(materials[0]);
    } finally {
      await h.db.sql`UPDATE tags SET status = 'active' WHERE id = ${materials[0]!}`;
    }
  });

  it('narrows the first page with prefs=2 and names the interests, and widens when thin', async () => {
    const walnut = await tagId('material', 'walnut');
    await confirmTag(photos.c1, walnut);
    await put(neha.token, { ...empty, material_ids: [walnut] }).expect(200);
    await h.db.sql`UPDATE settings SET value = '1'::jsonb WHERE key = 'ideas.prefs_min_first_page'`;
    try {
      const page = CanvasFeedList.parse(
        (await get(`${API}/canvas/feed?prefs=2`, neha.token).expect(200)).body,
      );
      expect(page.meta.widened).toBe(false);
      expect(page.meta.scope).toBeNull(); // no rooms or styles chosen
      expect(page.meta.interests).toEqual({ material_ids: [walnut], colour_family_ids: [] });
      expect(page.data.map((i) => (i.kind === 'idea' ? i.idea.id : i.design.id))).toEqual([
        photos.c1,
      ]);
      // prefs=1 and no prefs never carry the new key (installed builds parse meta strictly).
      for (const q of ['?prefs=1', '']) {
        const raw = (await get(`${API}/canvas/feed${q}`, neha.token).expect(200)).body as {
          meta: Record<string, unknown>;
        };
        expect(Object.keys(raw.meta)).not.toContain('interests');
      }
    } finally {
      await h.db
        .sql`UPDATE settings SET value = '12'::jsonb WHERE key = 'ideas.prefs_min_first_page'`;
    }
    // Thin first page: the whole feed, with the interests still named.
    const wide = CanvasFeedList.parse(
      (await get(`${API}/canvas/feed?prefs=2`, neha.token).expect(200)).body,
    );
    expect(wide.meta.widened).toBe(true);
    expect(wide.meta.interests).toEqual({ material_ids: [walnut], colour_family_ids: [] });
    expect(wide.data.length).toBeGreaterThan(1);
  });
});

describe('board description and the post kind (D-TC-91, D-TC-92)', () => {
  let boardId: string;
  let conversationId: string;

  beforeAll(async () => {
    const res = await request(server())
      .post(`${API}/boards`)
      .set(bearer(asha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Kitchen' })
      .expect(201);
    boardId = BoardDetail.parse(res.body).id;
    const created = await k.enquire(asha.token, ravi.proId);
    conversationId = created.conversation.id;
    await request(server())
      .post(`${API}/conversations/${conversationId}/messages`)
      .set(bearer(ravi.token))
      .send({ body: 'Happy to help.', client_msg_id: randomUUID() })
      .expect(201);
  });

  const patch = (body: object, token = asha.token) =>
    request(server()).patch(`${API}/boards/${boardId}`).set(bearer(token)).send(body);
  const details = async (token = asha.token) =>
    BoardDetails.parse((await get(`${API}/boards/${boardId}/details`, token).expect(200)).body);

  it('stores, reads and clears the description, leaving the frozen shapes byte-identical', async () => {
    expect(await details()).toEqual({ board_id: boardId, description: null });
    const res = await patch({ description: '  Warm oak, lime plaster and brass.  ' }).expect(200);
    expect(Object.keys(res.body as object)).not.toContain('description');
    BoardDetail.parse(res.body);
    expect((await details()).description).toBe('Warm oak, lime plaster and brass.');
    const full = (await get(`${API}/boards/${boardId}`, asha.token).expect(200)).body as object;
    expect(Object.keys(full)).not.toContain('description');
    await patch({ description: 'a'.repeat(281) }).expect(400);
    await patch({ description: '' }).expect(200);
    expect((await details()).description).toBeNull();
    // Another member's board is 404, as every board route.
    await get(`${API}/boards/${boardId}/details`, neha.token).expect(404);
  });

  it('refuses phone numbers and links with BLOCKED_TEXT and never echoes the text', async () => {
    await patch({ description: 'Calm and green.' }).expect(200);
    for (const text of [
      'Call me on 98765 43210',
      'See https://example.com/x',
      'www.shop.in',
      'bit.ly/abc',
    ]) {
      const res = await patch({ description: text });
      expect(res.status, text).toBe(422);
      expect(errorOf(res.body).code).toBe('BLOCKED_TEXT');
      expect(JSON.stringify(res.body)).not.toContain(text);
    }
    expect((await details()).description).toBe('Calm and green.');
  });

  it('shows the description to a conversation recipient under the B-06 rule', async () => {
    await request(server())
      .post(`${API}/boards/${boardId}/shares`)
      .set(bearer(asha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'conversation', conversation_id: conversationId })
      .expect(201);
    const path = `${API}/shared-boards/by-conversation/${conversationId}/${boardId}/details`;
    expect(BoardDetails.parse((await get(path, ravi.token).expect(200)).body)).toEqual({
      board_id: boardId,
      description: 'Calm and green.',
    });
    const outsider = await get(path, neha.token);
    expect(outsider.status).toBe(404);
    expect(errorOf(outsider.body).code).toBe('BOARD_SHARE_NOT_FOUND');
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ravi.userId}, ${asha.userId})`;
    try {
      await get(path, ravi.token).expect(404);
    } finally {
      await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${ravi.userId}`;
    }
  });

  it('refuses a post item as a reserved kind', async () => {
    const res = await request(server())
      .post(`${API}/boards/${boardId}/items`)
      .set(bearer(asha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'post', post_id: randomUUID() });
    expect(res.status).toBe(422);
    expect(errorOf(res.body).code).toBe('BOARD_ITEM_KIND_UNAVAILABLE');
  });
});
