import { IdeaDetail, IdeaList, IdeasSearchResult, RelatedIdeas, StyleList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * MB-4 Ideas feed and detail (prompt 05 section 12) against the real database, Valkey and the
 * SeaweedFS stand-in. Cases 1 to 12 are the eligibility sweep; A2 (D-A2-19) adds unscanned, blocked,
 * deleted-project, Tatva-owned (non-sample) and AI output files.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';

const flag = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.canvas'`;
const server = () => k.server();
const guest = (path: string) => request(server()).get(path);
const asUser = (token: string, path: string) => request(server()).get(path).set(bearer(token));

async function feedAll(path = IDEAS, token?: string): Promise<IdeaList['data']> {
  const out: IdeaList['data'] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const url = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
    const res = token ? await asUser(token, url) : await guest(url);
    expect(res.status).toBe(200);
    const page = IdeaList.parse(res.body);
    out.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

/** A verified professional with one published project of `n` photos; returns the photo ids. */
async function work(name: string, n = 1, title = 'Warm kitchen') {
  const pro = await k.verifiedPro(name);
  const project = await k.kit.published(pro.token, n, title);
  return { pro, project, images: project.images.map((i) => i.id) };
}

let eligible: { images: string[]; projectId: string; token: string; userId: string };
const ineligible: Record<string, string> = {};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9877');
  await flag(true);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  const ok = await work('Meera Shah', 2);
  eligible = {
    images: ok.images,
    projectId: ok.project.id,
    token: ok.pro.token,
    userId: ok.pro.userId,
  };

  // One photo per ineligible case (prompt 05 section 12, cases 2 to 12).
  const draft = await k.verifiedPro('Draft Pro');
  const d = await k.kit.project(draft.token, { title: 'Draft room', rights_confirmed: true });
  ineligible.draft = (await k.kit.photo(draft.token, d.id)).id;

  const hidden = await work('Hidden Pro');
  await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                 WHERE id = ${hidden.project.id}`;
  ineligible.hidden = hidden.images[0]!;

  const held = await work('Held Pro');
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${held.project.id}`;
  ineligible.held = held.images[0]!;

  const unverifiedPro = await k.kit.professional('Unverified Pro');
  const up = await k.kit.project(unverifiedPro.token, {
    title: 'Pending room',
    rights_confirmed: true,
  });
  await k.kit.photo(unverifiedPro.token, up.id);
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'published', published_at = now() WHERE id = ${up.id}`;
  ineligible.unverified = (await k.kit.detail(unverifiedPro.token, up.id)).images[0]!.id;

  const suspended = await work('Suspended Pro');
  await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'fraud_suspected' WHERE id = ${suspended.pro.userId}`;
  ineligible.suspended = suspended.images[0]!;

  const optedOut = await work('Opted Out Pro');
  await k.kit.patch(optedOut.pro.token, optedOut.project.id, { show_in_ideas: false }).expect(200);
  ineligible.optedOut = optedOut.images[0]!;

  const excluded = await work('Excluded Pro');
  await h.db
    .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${excluded.images[0]!}`;
  ineligible.excluded = excluded.images[0]!;

  const pair = await work('Pair Pro', 2);
  await h.db
    .sql`UPDATE portfolio_images SET pair_role = 'before', pair_key = '5f1b8c2e-3a4d-4e5f-8a6b-7c8d9e0f1a2b'
                 WHERE id = ${pair.images[0]!}`;
  await h.db
    .sql`UPDATE portfolio_images SET pair_role = 'after', pair_key = '5f1b8c2e-3a4d-4e5f-8a6b-7c8d9e0f1a2b'
                 WHERE id = ${pair.images[1]!}`;
  ineligible.beforeHalf = pair.images[0]!;
  ineligible.pairAfter = pair.images[1]!; // eligible: kept to assert the after half shows

  const notApproved = await work('Pending Photo Pro');
  const pending = await k.kit.photo(notApproved.pro.token, notApproved.project.id, 'pending');
  ineligible.notApproved = pending.id;

  const ai = await work('AI Pro');
  await h.db.sql`UPDATE portfolio_projects SET ai_edited = true WHERE id = ${ai.project.id}`;
  ineligible.aiEdited = ai.images[0]!;

  const licensed = await work('Licensed Pro');
  const [lf] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE id = ${licensed.images[0]!}`;
  // source_kind is immutable by trigger (0013); a copy of the row with another kind stands in.
  const [copy] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status,
                       exif_stripped, variants, source_kind, rights)
    SELECT owner_user_id, purpose, storage_key || '-licensed', mime, size_bytes, scan_status, moderation_status,
           exif_stripped, variants, 'licensed', '{"licence_id":"cc0"}'::jsonb
      FROM files WHERE id = ${lf!.file_id}
    RETURNING id`;
  await h.db
    .sql`UPDATE portfolio_images SET file_id = ${copy!.id} WHERE id = ${licensed.images[0]!}`;
  ineligible.licensed = licensed.images[0]!;

  // A2 (Part 9, D-A2-19): the four cases the MB-4 sweep did not cover.
  const fileOf = async (imageId: string) =>
    (
      await h.db.sql<{ file_id: string }[]>`
        SELECT file_id FROM portfolio_images WHERE id = ${imageId}`
    )[0]!.file_id;
  const withKind = async (imageId: string, kind: 'tatva_owned' | 'ai_output', tag: string) => {
    const [made] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status,
                         exif_stripped, variants, source_kind, rights)
      SELECT owner_user_id, purpose, storage_key || ${tag}, mime, size_bytes, scan_status, moderation_status,
             exif_stripped, variants, ${kind}, '{"licence_id":"tatva"}'::jsonb
        FROM files WHERE id = ${await fileOf(imageId)}
      RETURNING id`;
    await h.db.sql`UPDATE portfolio_images SET file_id = ${made!.id} WHERE id = ${imageId}`;
  };

  for (const state of ['pending', 'blocked'] as const) {
    const w = await work(`Scan ${state} Pro`);
    await h.db.sql`UPDATE files SET scan_status = ${state}::scan_status
                   WHERE id = ${await fileOf(w.images[0]!)}`;
    ineligible[`scan_${state}`] = w.images[0]!;
  }

  const deleted = await work('Deleted Project Pro');
  // Through the owner's real route: a deleted project leaves `published` (portfolio_deleted_ck).
  await request(server())
    .delete(`/api/v1/professionals/me/portfolio-projects/${deleted.project.id}`)
    .set(bearer(deleted.pro.token))
    .expect(204);
  ineligible.deletedProject = deleted.images[0]!;

  const owned = await work('Tatva Owned Pro');
  await withKind(owned.images[0]!, 'tatva_owned', '-owned');
  ineligible.tatvaOwnedNotSample = owned.images[0]!;

  const aiFile = await work('AI File Pro');
  await withKind(aiFile.images[0]!, 'ai_output', '-ai');
  ineligible.aiOutput = aiFile.images[0]!;
});

afterAll(async () => {
  await h?.close();
});

describe('ideas (MB-4)', () => {
  describe('eligibility sweep', () => {
    it('1. shows an eligible photo, and the after half of a pair', async () => {
      const ids = (await feedAll()).map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([...eligible.images, ineligible.pairAfter!]));
    });

    it('2 to 12. never shows an ineligible photo in the feed', async () => {
      const ids = new Set((await feedAll()).map((i) => i.id));
      for (const [name, id] of Object.entries(ineligible)) {
        if (name === 'pairAfter') continue;
        expect({ name, shown: ids.has(id) }).toEqual({ name, shown: false });
      }
    });

    it('MB-5. never shows an ineligible photo in search results or related ideas', async () => {
      const found = new Set<string>();
      let cursor: string | null = null;
      for (let i = 0; i < 20; i += 1) {
        const body: Record<string, unknown> = { q: 'warm', limit: 50 };
        if (cursor) body.cursor = cursor;
        const page = IdeasSearchResult.parse(
          (await request(server()).post(`${IDEAS}/search`).send(body).expect(200)).body,
        );
        for (const idea of page.data) found.add(idea.id);
        cursor = page.next_cursor;
        if (!cursor) break;
      }
      expect(found.has(eligible.images[0]!)).toBe(true);
      await h.db.sql`UPDATE settings SET value = value || '{"per_project":8,"per_professional":8}'
                     WHERE key = 'ideas.related'`;
      try {
        const rel = RelatedIdeas.parse(
          (await guest(`${IDEAS}/${ineligible.pairAfter}/related`).expect(200)).body,
        );
        for (const idea of rel.data) found.add(idea.id);
      } finally {
        await h.db.sql`UPDATE settings SET value = value || '{"per_project":1,"per_professional":2}'
                       WHERE key = 'ideas.related'`;
      }
      for (const [name, id] of Object.entries(ineligible)) {
        if (name === 'pairAfter') continue;
        expect({ name, shown: found.has(id) }).toEqual({ name, shown: false });
        expect((await guest(`${IDEAS}/${id}/related`)).status).toBe(404);
      }
    });

    it('13. answers the unknown-id 404 for every ineligible id', async () => {
      const unknown = await guest(`${IDEAS}/2f9c1b7e-0a4b-4c8e-9d2f-6b3a5c7e9f10`).expect(404);
      for (const [name, id] of Object.entries(ineligible)) {
        if (name === 'pairAfter') continue;
        const res = await guest(`${IDEAS}/${id}`);
        expect({ name, status: res.status, code: errorOf(res.body).code }).toEqual({
          name,
          status: 404,
          code: errorOf(unknown.body).code,
        });
      }
      expect(errorOf(unknown.body).code).toBe('IDEA_NOT_FOUND');
      expect((await guest(`${IDEAS}/not-a-uuid`)).status).toBe(404);
    });
  });

  it('14. orders main photos first, newest work first, stable across pages with no gaps', async () => {
    // Three professionals published on different days; the first photo of each project is main.
    const days = [
      '2026-10-01T10:00:00.123456Z',
      '2026-10-05T10:00:00.654321Z',
      '2026-10-03T10:00:00Z',
    ];
    const made = [];
    for (const [i, day] of days.entries()) {
      const w = await work(`Order Pro ${['Asha', 'Bina', 'Chitra'][i]}`, 3, `Order room ${i}`);
      await h.db
        .sql`UPDATE portfolio_projects SET published_at = ${day}::timestamptz WHERE id = ${w.project.id}`;
      made.push(w);
    }
    const all = await feedAll(`${IDEAS}?limit=2`);
    const ids = all.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const mainCount = all.filter((i) => i.is_main).length;
    expect(all.slice(0, mainCount).every((i) => i.is_main)).toBe(true);
    const orderMains = all.filter((i) => i.is_main && i.project_title.startsWith('Order room'));
    expect(orderMains.map((i) => i.project_title)).toEqual([
      'Order room 1',
      'Order room 2',
      'Order room 0',
    ]);
    const single = await feedAll(`${IDEAS}?limit=50`);
    expect(single.map((i) => i.id)).toEqual(ids);
  });

  it('15. refuses a cursor reused with other filters', async () => {
    const first = IdeaList.parse((await guest(`${IDEAS}?limit=1`).expect(200)).body);
    expect(first.next_cursor).not.toBeNull();
    const res = await guest(
      `${IDEAS}?limit=1&room=kitchen&cursor=${encodeURIComponent(first.next_cursor!)}`,
    );
    expect(res.status).toBe(400);
    expect(errorOf(res.body).code).toBe('INVALID_CURSOR');
  });

  it('16. filters by room, style, category, locality and pairs_only', async () => {
    await h.db
      .sql`UPDATE portfolio_images SET room_type = 'bedroom' WHERE id = ${eligible.images[1]!}`;
    const bedrooms = await feedAll(`${IDEAS}?room=bedroom`);
    expect(bedrooms.map((i) => i.id)).toEqual([eligible.images[1]]);
    expect(bedrooms[0]!.room_type).toBe('bedroom');
    // Styles: draft styles never match; an active style tagged on the project does.
    await h.db.sql`UPDATE styles SET status = 'active' WHERE slug = 'japandi'`;
    const [style] = await h.db.sql<{ id: string }[]>`SELECT id FROM styles WHERE slug = 'japandi'`;
    await k.kit.patch(eligible.token, eligible.projectId, { style_ids: [style!.id] }).expect(200);
    const japandi = await feedAll(`${IDEAS}?style=japandi`);
    expect(new Set(japandi.map((i) => i.project_id))).toEqual(new Set([eligible.projectId]));
    expect(japandi[0]!.styles).toEqual([{ slug: 'japandi', name: 'Japandi' }]);
    expect((await guest(`${IDEAS}?style=a&style=b&style=c`)).status).toBe(400);
    const carpenters = await feedAll(`${IDEAS}?category=carpenters`);
    expect(carpenters.length).toBeGreaterThan(0);
    expect(await feedAll(`${IDEAS}?category=no-such-category`)).toEqual([]);
    expect(await feedAll(`${IDEAS}?locality=no-such-area`)).toEqual([]);
    const pairs = await feedAll(`${IDEAS}?pairs_only=true`);
    expect(pairs.map((i) => i.id)).toEqual([ineligible.pairAfter]);
    expect(pairs[0]!.pair).toMatchObject({ role: 'after' });
    await h.db.sql`UPDATE styles SET status = 'draft' WHERE slug = 'japandi'`;
  });

  it('17. limits guests per IP', async () => {
    await h.valkey.flushdb();
    await h.db
      .sql`UPDATE settings SET value = value || '{"ideas_guest_per_ip_min":3}' WHERE key = 'limits.rate'`;
    try {
      for (let i = 0; i < 3; i += 1) await guest(IDEAS).expect(200);
      const res = await guest(IDEAS).expect(429);
      expect(errorOf(res.body).code).toBe('RATE_LIMITED');
      // A signed-in member is not on the guest bucket.
      await asUser(eligible.token, IDEAS).expect(200);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"ideas_guest_per_ip_min":60}' WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('17b. limits guests per IP on detail and related, through the route buckets (D-A2-06)', async () => {
    await h.valkey.flushdb();
    await h.db
      .sql`UPDATE settings SET value = value || '{"ideas_detail_per_min":2,"ideas_related_per_min":2}'
                   WHERE key = 'limits.rate'`;
    try {
      for (const path of [
        `${IDEAS}/${eligible.images[0]}`,
        `${IDEAS}/${eligible.images[0]}/related`,
      ]) {
        for (let i = 0; i < 2; i += 1) await guest(path).expect(200);
        const res = await guest(path).expect(429);
        expect(errorOf(res.body).code).toBe('RATE_LIMITED');
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        // A member has a bucket of their own, so the guests' IP bucket does not block them.
        await asUser(eligible.token, path).expect(200);
      }
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"ideas_detail_per_min":120,"ideas_related_per_min":120}'
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('18. answers 404 everywhere while features.canvas is off', async () => {
    await flag(false);
    try {
      expect(errorOf((await guest(IDEAS).expect(404)).body).code).toBe('NOT_FOUND');
      expect(errorOf((await guest(`${IDEAS}/${eligible.images[0]}`).expect(404)).body).code).toBe(
        'IDEA_NOT_FOUND',
      );
    } finally {
      await flag(true);
    }
  });

  it('19. reports thin supply and hides styles while none is active', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":100000}' WHERE key = 'ideas.feed'`;
    try {
      const page = IdeaList.parse((await guest(IDEAS).expect(200)).body);
      expect(page.meta).toEqual({
        thin_supply: true,
        styles_active: false,
        scope: null,
        widened: false,
      });
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
    }
    const page = IdeaList.parse((await guest(IDEAS).expect(200)).body);
    expect(page.meta).toEqual({
      thin_supply: false,
      styles_active: false,
      scope: null,
      widened: false,
    });
    expect(StyleList.parse((await guest('/api/v1/taxonomy/styles').expect(200)).body).data).toEqual(
      [],
    );
  });

  it('20. returns a detail with colours, position and versioned image addresses', async () => {
    const [f] = await h.db.sql<{ file_id: string }[]>`
      SELECT file_id FROM portfolio_images WHERE id = ${eligible.images[0]!}`;
    await h.db.sql`INSERT INTO file_features (file_id, dominant_colours)
                   VALUES (${f!.file_id}, ${JSON.stringify([{ hex: '#b5543a', weight: 0.6, role: 'dominant' }])}::jsonb)
                   ON CONFLICT (file_id) DO UPDATE SET dominant_colours = EXCLUDED.dominant_colours`;
    const res = await guest(`${IDEAS}/${eligible.images[0]}`).expect(200);
    const idea = IdeaDetail.parse(res.body);
    expect(idea.position).toEqual({ index: 1, count: 2 });
    // H-31 takes ids, so "Find similar professionals" needs them (D-MB4-17).
    expect(idea.category.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(idea.colours[0]).toMatchObject({ hex: '#b5543a' });
    expect(idea.colours[0]!.name).not.toBeNull();
    expect(idea.image.display).toMatch(
      new RegExp(
        `^http://public.localhost:3000/api/v1/public/images/${f!.file_id}/display/[0-9a-f]{8}$`,
      ),
    );
    expect(idea.professional).toEqual({
      id: expect.any(String),
      slug: expect.any(String),
      display_name: 'Meera Shah',
      verified: true,
    });
    // No phone, email or price ever travels (PROFILE-017).
    expect(JSON.stringify(res.body)).not.toMatch(/\+91|@|price/i);
  });

  it('21. hides the work of a blocked member, both ways', async () => {
    const viewer = await k.homeowner('Blocking Homeowner', 'homeowner');
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${viewer.userId}, ${eligible.userId})`;
    const ids = (await feedAll(IDEAS, viewer.token)).map((i) => i.id);
    expect(ids).not.toContain(eligible.images[0]);
    expect((await asUser(viewer.token, `${IDEAS}/${eligible.images[0]}`)).status).toBe(404);
    // Guests and other members still see it.
    expect((await feedAll()).map((i) => i.id)).toContain(eligible.images[0]);
  });
  it('MVP-T2-4. drops a professional whose verification lapsed after publishing from every Ideas read', async () => {
    const lapsed = await work('Lapsed Pro');
    const id = lapsed.images[0]!;
    // A room no other photo in this file uses, so the filtered read is a real match before the lapse.
    await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${id}`;
    const setOrder = (enabled: boolean) =>
      h.db
        .sql`UPDATE settings SET value = ${JSON.stringify({ enabled, refresh_seconds: 300 })}::jsonb
                WHERE key = 'ideas.feed_order'`;
    // Verified now: shown, and the item says so.
    const before = (await feedAll()).find((i) => i.id === id);
    expect(before?.professional.verified).toBe(true);
    expect((await feedAll(`${IDEAS}?room=pooja`)).map((i) => i.id)).toEqual([id]);
    const slug = before!.professional.slug;
    await guest(`/api/v1/professionals/${slug}`).expect(200);
    // The materialised order keys still hold the photo after the lapse (a stale row).
    await h.db.sql`SELECT refresh_ideas_feed_order()`;
    await h.db.sql`UPDATE professionals SET verification_status = 'suspended'
                   WHERE id = ${before!.professional.id}`;
    try {
      for (const order of [false, true]) {
        await setOrder(order);
        const plain = new Set((await feedAll()).map((i) => i.id));
        const filtered = new Set((await feedAll(`${IDEAS}?room=pooja`)).map((i) => i.id));
        expect({ order, plain: plain.has(id), filtered: filtered.has(id) }).toEqual({
          order,
          plain: false,
          filtered: false,
        });
        // Every item still served carries a verified-now professional (the one badge rule).
        for (const idea of await feedAll()) expect(idea.professional.verified).toBe(true);
      }
      expect(errorOf((await guest(`${IDEAS}/${id}`).expect(404)).body).code).toBe('IDEA_NOT_FOUND');
      await guest(`${IDEAS}/${id}/related`).expect(404);
      // The maker's public profile answers "not found", so the phone drops its verified line.
      await guest(`/api/v1/professionals/${slug}`).expect(404);
    } finally {
      await setOrder(false);
      // Out of the other tests' way: verified again, with the project kept out of Ideas.
      await h.db.sql`UPDATE professionals SET verification_status = 'verified'
                     WHERE id = ${before!.professional.id}`;
      await k.kit.patch(lapsed.pro.token, lapsed.project.id, { show_in_ideas: false }).expect(200);
    }
  });
});

describe('portfolio Ideas tagging (MB-4)', () => {
  it('refuses inactive styles and a third style, and reads the tagging state back', async () => {
    const ids = (await h.db.sql<{ id: string }[]>`SELECT id FROM styles ORDER BY sort_order`).map(
      (r) => r.id,
    );
    const draft = await k.kit
      .patch(eligible.token, eligible.projectId, { style_ids: [ids[1]!] })
      .expect(422);
    expect(errorOf(draft.body).code).toBe('STYLE_NOT_ACTIVE');
    await h.db.sql`UPDATE styles SET status = 'active'`;
    try {
      const three = await k.kit.patch(eligible.token, eligible.projectId, {
        style_ids: ids.slice(0, 3),
      });
      expect(three.status).toBe(400);
      await k.kit
        .patch(eligible.token, eligible.projectId, {
          style_ids: ids.slice(0, 2),
          show_in_ideas: true,
        })
        .expect(200);
      await request(server())
        .patch(
          `/api/v1/professionals/me/portfolio-projects/${eligible.projectId}/images/${eligible.images[0]}`,
        )
        .set(bearer(eligible.token))
        .send({
          room_type: 'dining',
          caption: 'Call 98123 45678 or meera@example.com for oak shelves',
        })
        .expect(200);
      const tags = (
        await asUser(
          eligible.token,
          `/api/v1/professionals/me/portfolio-projects/${eligible.projectId}/ideas-tags`,
        ).expect(200)
      ).body;
      expect(tags.style_ids).toEqual([...ids.slice(0, 2)].sort());
      expect(tags.show_in_ideas).toBe(true);
      expect(tags.images[0]).toEqual({ id: eligible.images[0], room_type: 'dining' });
      const [row] = await h.db.sql<{ search_text: string }[]>`
        SELECT search_text FROM portfolio_projects WHERE id = ${eligible.projectId}`;
      expect(row!.search_text).toContain('oak shelves');
      expect(row!.search_text).toContain('dining');
      expect(row!.search_text).toContain('warm modern');
      expect(row!.search_text).not.toMatch(/98123|45678|@|example\.com/);
      // Another professional cannot read the state.
      const other = await k.verifiedPro('Other Owner');
      expect(
        (
          await asUser(
            other.token,
            `/api/v1/professionals/me/portfolio-projects/${eligible.projectId}/ideas-tags`,
          )
        ).status,
      ).toBe(404);
      const styles = StyleList.parse((await guest('/api/v1/taxonomy/styles').expect(200)).body);
      // Every style is active here, including those later seeds add (064): the list follows the
      // catalogue order, with the five launch styles first.
      const active = await h.db.sql<{ slug: string }[]>`
        SELECT slug::text AS slug FROM styles WHERE status = 'active' ORDER BY sort_order, name`;
      const slugs = styles.data.map((s) => s.slug);
      expect(slugs).toEqual(active.map((r) => r.slug));
      expect(slugs.slice(0, 5)).toEqual([
        'warm-modern',
        'japandi',
        'contemporary',
        'modern-indian',
        'minimal',
      ]);
    } finally {
      await h.db.sql`UPDATE styles SET status = 'draft'`;
    }
  });
});
