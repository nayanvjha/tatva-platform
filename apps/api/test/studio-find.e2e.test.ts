import { randomUUID } from 'node:crypto';
import {
  StudioCategoryPage,
  StudioFeedList,
  StudioFindDesigns,
  StudioFindPeople,
  StudioFindResult,
  StudioSearchResult,
  type StudioFeedItem,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { keys } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * One search over idea and library designs, and people (Track C Part 4, TC4.2; D-TC-60 to D-TC-64,
 * D-TC-68) against the real database and Valkey: `POST /studio/find` with chips and text, the
 * C-BL-03 room widening in Studio search only, library gates, the cursor scope, the people scope
 * through Discovery, and `GET /studio/categories/:slug`.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const STUDIO = '/api/v1/studio';
const FIND = `${STUDIO}/find`;

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const find = (body: object, token?: string) => {
  const r = request(server()).post(FIND);
  return (token ? r.set(bearer(token)) : r).send(body);
};
const designs = async (body: object, token?: string) => {
  const res = await find(body, token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return StudioFindDesigns.parse(StudioFindResult.parse(res.body));
};
const people = async (body: object, token?: string) => {
  const res = await find({ ...body, scope: 'people' }, token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return StudioFindPeople.parse(StudioFindResult.parse(res.body));
};
const idsOf = (items: StudioFeedItem[]) => items.map((i) => i.design.id);
/** Every page of a designs search. */
async function all(body: Record<string, unknown>, token?: string) {
  const items: StudioFeedItem[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 30; i += 1) {
    const page = await designs(cursor ? { ...body, cursor } : body, token);
    items.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return items;
}
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

async function categoryId(slug: string): Promise<string> {
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM studio_categories WHERE slug = ${slug}`;
  return c!.id;
}

async function ideaDesign(
  imageId: string,
  title: string,
  summary: string,
  category: string,
  ago: number,
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, status,
                                published_at)
    VALUES ('idea', ${imageId}, ${await categoryId(category)}, ${title}, ${summary}, 'published',
            ${minutesAgo(ago)})
    RETURNING id`;
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${d!.id}`;
  return d!.id;
}

interface LibraryMade {
  design: string;
  asset: string;
  licence: string;
  file: string;
}

/** A published library design as the TC3.3 suite builds it (no storage objects: none are read). */
async function libraryDesign(o: {
  title: string;
  summary: string;
  category: string;
  ago: number;
  room: string | null;
  external?: boolean;
}): Promise<LibraryMade> {
  const channel = o.external ? 'licensed_provider' : 'tatva_editorial';
  const [source] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name)
    VALUES (${channel}::content_channel, ${o.external ? 'A provider' : 'Tatva editorial'}) RETURNING id`;
  const [licence] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text,
                                  starts_at, review_due_at)
    VALUES (${source!.id}, ${o.external ? 'creator-agreement' : 'tatva-assignment'},
            'Tatva Environment', true, true, true, 'Photo for Tatva (test image)',
            now() - interval '30 days', now() + interval '180 days')
    RETURNING id`;
  const fileId = randomUUID();
  const variants = {
    original: keys.variant(fileId, 'original'),
    display: keys.variant(fileId, 'display'),
    thumb: keys.variant(fileId, 'thumb'),
  };
  const meta = {
    display: { w: 2048, h: 1365, bytes: 1000 },
    thumb: { w: 480, h: 320, bytes: 100 },
  };
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height,
                       scan_status, moderation_status, exif_stripped, upload_completed_at,
                       source_kind, rights, variants, variants_meta)
    VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${variants.original}, 'image/jpeg',
            1000, 2400, 1600, 'clean', 'approved', true, now(),
            ${o.external ? 'licensed' : 'tatva_owned'},
            ${JSON.stringify({ licence_id: o.external ? 'creator-agreement' : 'tatva-assignment', licence_record_id: licence!.id })}::jsonb,
            ${JSON.stringify(variants)}::jsonb, ${JSON.stringify(meta)}::jsonb)`;
  const category = await categoryId(o.category);
  const [design] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                status, published_at)
    VALUES ('licensed', ${fileId}, ${category}, ${o.title}, ${o.summary},
            ${JSON.stringify({ creator: 'Tatva Environment', licence_id: licence!.id, source_ref: null, consent_ref: null, label: o.external ? 'licensed' : 'tatva_editorial' })}::jsonb,
            'published', ${minutesAgo(o.ago)})
    RETURNING id`;
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${design!.id}`;
  const [asset] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type, category_id,
                                content_kind, checklist, studio_design_id, published_at)
    VALUES ('published', ${source!.id}, ${licence!.id}, ${fileId}, ${o.title},
            ${o.room}::room_type, ${category}, 'editorial', '{}'::jsonb, ${design!.id}, now())
    RETURNING id`;
  return { design: design!.id, asset: asset!.id, licence: licence!.id, file: fileId };
}

const ideas: Record<string, string> = {};
const lib = {} as Record<'living' | 'poojaInLiving' | 'bathroom', LibraryMade>;
let pro: Awaited<ReturnType<ReturnType<typeof conversationKit>['verifiedPro']>>;
let member: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9893');
  await flag('features.studio', true);
  await flag('features.licensed_content', false);
  await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    ideas_search_guest_per_min: 100_000,
    ideas_search_member_per_min: 100_000,
    discovery_search_per_min: 100_000,
  })}::jsonb WHERE key = 'limits.rate'`;
  await h.db
    .sql`UPDATE styles SET status = 'active' WHERE slug IN ('japandi', 'minimal', 'contemporary')`;

  pro = await k.verifiedPro('Meera Find');
  await h.db.sql`UPDATE professionals SET business_name = 'Vasant Atelier' WHERE id = ${pro.proId}`;
  const project = await k.kit.published(pro.token, 5, 'Courtyard home');
  const photos = project.images.map((i) => i.id);
  const rooms = ['living', 'living', 'pooja', 'study', 'kitchen'];
  for (const [i, room] of rooms.entries()) {
    await h.db
      .sql`UPDATE portfolio_images SET room_type = ${room}::room_type WHERE id = ${photos[i]!}`;
  }
  await h.db.sql`INSERT INTO portfolio_project_styles (project_id, style_id)
                 SELECT ${project.id}, id FROM styles WHERE slug = 'japandi'`;
  member = await k.homeowner('Find Reader', 'homeowner');

  ideas.living = await ideaDesign(
    photos[0]!,
    'Beige living room',
    'A beige curved sofa and teak shelves.',
    'living-rooms',
    2,
  );
  // C-BL-03: a pooja shelf photographed in a living room, filed under Pooja corners.
  ideas.poojaShelf = await ideaDesign(
    photos[1]!,
    'Pooja shelf by the window',
    'A brass shelf for the mandir.',
    'pooja-corners',
    4,
  );
  ideas.pooja = await ideaDesign(
    photos[2]!,
    'Teak pooja niche',
    'Brass bells and a carved teak frame.',
    'pooja-corners',
    6,
  );
  // Wardrobes list several rooms: a bedroom chip must not widen to it.
  ideas.studyWardrobe = await ideaDesign(
    photos[3]!,
    'Study wall wardrobe',
    'Beige shutters over the desk.',
    'wardrobes',
    8,
  );
  ideas.kitchen = await ideaDesign(
    photos[4]!,
    'Olive modular kitchen',
    'Olive shutters with a teak ledge.',
    'modular-kitchens',
    10,
  );

  lib.living = await libraryDesign({
    title: 'Beige living room in lime',
    summary: 'Lime plaster and a beige curved sofa.',
    category: 'living-rooms',
    ago: 3,
    room: 'living',
  });
  lib.poojaInLiving = await libraryDesign({
    title: 'A brass pooja ledge',
    summary: 'A small ledge in the living room.',
    category: 'pooja-corners',
    ago: 5,
    room: 'living',
  });
  lib.bathroom = await libraryDesign({
    title: 'A terrazzo bathroom',
    summary: 'Terrazzo and brass taps.',
    category: 'bathrooms',
    ago: 12,
    room: 'bathroom',
  });
});

afterAll(async () => {
  await flag('features.licensed_content', false);
  await h?.close();
});

describe('POST /studio/find, designs scope (D-TC-60, D-TC-61, D-TC-63)', () => {
  it('1. chips only: the filtered designs of both kinds in published order', async () => {
    const res = await designs({ chips: [{ kind: 'room', slug: 'living' }] });
    // The photo's room or the asset's room, or a one-room category for it (D-TC-62).
    expect(idsOf(res.data)).toEqual([
      ideas.living,
      lib.living.design,
      ideas.poojaShelf,
      lib.poojaInLiving.design,
    ]);
    expect(res.data.map((i) => i.kind)).toEqual([
      'idea_design',
      'library_design',
      'idea_design',
      'library_design',
    ]);
    expect(res.meta).toEqual({
      interpreted: [{ kind: 'room', slug: 'living', label: 'Living room', source: 'exact' }],
      residual: '',
      result_count: 4,
      truncated: false,
      dropped_count: 0,
    });
  });

  it('2. a category alone is the category in published order; an unknown category is 400', async () => {
    const res = await designs({ category: 'pooja-corners' });
    expect(idsOf(res.data)).toEqual([ideas.poojaShelf, lib.poojaInLiving.design, ideas.pooja]);
    const bad = await find({ category: 'no-such' }).expect(400);
    expect(errorOf(bad.body).code).toBe('VALIDATION_FAILED');
  });

  it('3. idea items are deep-equal to POST /studio/search for the same text, in the same order', async () => {
    for (const q of ['courtyard', 'teak', 'living room beige']) {
      const old = StudioSearchResult.parse(
        (await request(server()).post(`${STUDIO}/search`).send({ q, limit: 50 }).expect(200)).body,
      );
      const now = await designs({ q, limit: 50 });
      const ideaItems = now.data.flatMap((i) => (i.kind === 'idea_design' ? [i.design] : []));
      expect(ideaItems).toEqual(old.data);
      expect(now.meta.interpreted).toEqual(old.meta.interpreted);
      expect(now.meta.residual).toBe(old.meta.residual);
    }
  });

  it('4. text plus chips ranks by score, then newest; library designs carry their kind and attribution', async () => {
    const res = await designs({ q: 'lime plaster', chips: [{ kind: 'room', slug: 'living' }] });
    expect(idsOf(res.data)).toEqual([lib.living.design]);
    const item = res.data[0]!;
    expect(item.kind).toBe('library_design');
    if (item.kind !== 'library_design') throw new Error('kind');
    expect(item.design.label).toBe('tatva_editorial');
    expect(item.design.attribution.text).toBe('Photo for Tatva (test image)');
    expect(res.meta.residual).toBe('lime plaster');
  });

  it('5. a style, trade or area chip leaves library designs out', async () => {
    const styled = await all({ chips: [{ kind: 'style', slug: 'japandi' }] });
    expect(styled.every((i) => i.kind === 'idea_design')).toBe(true);
    expect(idsOf(styled)).toContain(ideas.living);
    const area = await all({
      chips: [
        { kind: 'room', slug: 'living' },
        { kind: 'area', slug: 'dlf-phase-1' },
      ],
    });
    expect(area.some((i) => i.kind === 'library_design')).toBe(false);
    const trade = await all({ chips: [{ kind: 'trade', slug: 'carpenters' }] });
    expect(trade.some((i) => i.kind === 'library_design')).toBe(false);
    expect(idsOf(trade)).toContain(ideas.living);
  });

  it('6. chips narrow and removing one widens: living room, then beige, then curved sofa', async () => {
    const living = { kind: 'room', slug: 'living' };
    const beige = { kind: 'colour_family', slug: 'beige' };
    const n1 = (await designs({ q: 'living room' })).meta.result_count;
    const n2 = (await designs({ chips: [living, beige] })).meta.result_count;
    const step3 = await designs({ q: 'curved sofa', chips: [living, beige] });
    const n4 = (await designs({ q: 'curved sofa', chips: [living] })).meta.result_count;
    expect(n1).toBeGreaterThanOrEqual(n2);
    expect(n2).toBeGreaterThanOrEqual(step3.meta.result_count);
    expect(step3.meta.result_count).toBeGreaterThan(0);
    expect(n4).toBeGreaterThanOrEqual(step3.meta.result_count);
    expect(step3.meta.interpreted.map((c) => `${c.kind}:${c.slug}`).slice(0, 2)).toEqual([
      'room:living',
      'colour_family:beige',
    ]);
  });

  it('7. drops unknown chips (a count only), sends chips past a cap back to the text, lists the merged chips', async () => {
    const res = await designs({
      q: 'teak',
      chips: [
        { kind: 'style', slug: 'no-such-style' },
        { kind: 'room', slug: 'living' },
        { kind: 'trade', slug: 'carpenters' },
        { kind: 'trade', slug: 'interior-designers' },
        { kind: 'room', slug: 'living' },
      ],
    });
    expect(res.meta.dropped_count).toBe(1);
    expect(res.meta.interpreted.map((c) => `${c.kind}:${c.slug}`)).toEqual([
      'room:living',
      'trade:carpenters',
      'material:teak',
    ]);
    expect(res.meta.residual).toBe('interior designer');
    const styles = await designs({
      chips: ['japandi', 'minimal', 'contemporary'].map((slug) => ({ kind: 'style', slug })),
    });
    expect(styles.meta.interpreted.map((c) => c.slug)).toEqual(['japandi', 'minimal']);
    expect(styles.meta.residual).toBe('contemporary');
  });

  it('8. refuses an empty request, a phone number and malformed chips', async () => {
    const empty = await find({}).expect(400);
    expect(JSON.stringify(errorOf(empty.body).details)).toContain('empty');
    expect((await find({ q: 'call 9876543210' })).status).toBe(400);
    expect((await find({ chips: [{ kind: 'colour', slug: 'beige' }] })).status).toBe(400);
    expect((await find({ chips: [{ kind: 'room', slug: 'Living Room' }] })).status).toBe(400);
  });
});

describe('library gates in find (D-TC-47, D-TC-63)', () => {
  const shown = async (made: LibraryMade) =>
    idsOf(await all({ chips: [{ kind: 'room', slug: 'bathroom' }] })).includes(made.design) &&
    idsOf(await all({ q: 'terrazzo' })).includes(made.design);
  let n = 0;
  const fresh = (external = false) =>
    libraryDesign({
      title: `A terrazzo bathroom ${(n += 1)}`,
      summary: 'Terrazzo floor.',
      category: 'bathrooms',
      ago: 1,
      room: 'bathroom',
      external,
    });

  it.each([
    [
      'asset not published',
      (m: LibraryMade) =>
        h.db.sql`UPDATE library_assets SET status = 'under_review' WHERE id = ${m.asset}`,
    ],
    [
      'design unpublished',
      (m: LibraryMade) =>
        h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${m.design}`,
    ],
    [
      'asset expired',
      (m: LibraryMade) =>
        h.db
          .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${m.asset}`,
    ],
    [
      'licence expired',
      (m: LibraryMade) =>
        h.db
          .sql`UPDATE content_licences SET expires_at = now() - interval '1 minute' WHERE id = ${m.licence}`,
    ],
    [
      'file not clean',
      (m: LibraryMade) => h.db.sql`UPDATE files SET scan_status = 'pending' WHERE id = ${m.file}`,
    ],
    [
      'file not approved',
      (m: LibraryMade) =>
        h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${m.file}`,
    ],
    [
      'asset removed',
      (m: LibraryMade) =>
        h.db
          .sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${m.asset}`,
    ],
  ])('%s hides it', async (_name, breakIt) => {
    const made = await fresh();
    expect(await shown(made)).toBe(true);
    await breakIt(made);
    expect(await shown(made)).toBe(false);
  });

  it('an external file shows only while features.licensed_content is on', async () => {
    const external = await fresh(true);
    expect(await shown(external)).toBe(false);
    await flag('features.licensed_content', true);
    try {
      expect(await shown(external)).toBe(true);
    } finally {
      await flag('features.licensed_content', false);
    }
  });
});

describe('C-BL-03 room widening, Studio search only (D-TC-62)', () => {
  it('"pooja" finds pooja corner designs photographed in other rooms, in search and in find', async () => {
    const old = StudioSearchResult.parse(
      (await request(server()).post(`${STUDIO}/search`).send({ q: 'pooja' }).expect(200)).body,
    );
    expect(old.data.map((d) => d.id)).toEqual([ideas.poojaShelf, ideas.pooja]);
    const now = await designs({ chips: [{ kind: 'room', slug: 'pooja' }] });
    expect(idsOf(now.data)).toEqual([ideas.poojaShelf, lib.poojaInLiving.design, ideas.pooja]);
  });

  it('"bedroom" does not widen to the wardrobes category; feeds do not widen', async () => {
    const bedroom = await designs({ q: 'bedroom' });
    expect(idsOf(bedroom.data)).not.toContain(ideas.studyWardrobe);
    const feed = StudioFeedList.parse(
      (await request(server()).get(`${STUDIO}/feed?room=pooja`).expect(200)).body,
    );
    expect(idsOf(feed.data)).toEqual([ideas.pooja]);
  });
});

describe('the cursor scope studio_find', () => {
  it('refuses a studio_search or studio_feed cursor, and the reverse; the people scope refuses a designs cursor', async () => {
    const first = await designs({ q: 'teak', limit: 1 });
    expect(first.next_cursor).toBeTruthy();
    const next = await designs({ q: 'teak', limit: 1, cursor: first.next_cursor });
    expect(next.data).toHaveLength(1);
    expect(idsOf(next.data)).not.toEqual(idsOf(first.data));

    const search = StudioSearchResult.parse(
      (await request(server()).post(`${STUDIO}/search`).send({ q: 'teak', limit: 1 }).expect(200))
        .body,
    );
    const feed = StudioFeedList.parse(
      (await request(server()).get(`${STUDIO}/feed?limit=1`).expect(200)).body,
    );
    const refused = [
      await find({ q: 'teak', limit: 1, cursor: search.next_cursor }),
      await find({ q: 'teak', limit: 1, cursor: feed.next_cursor }),
      await request(server())
        .post(`${STUDIO}/search`)
        .send({ q: 'teak', limit: 1, cursor: first.next_cursor }),
      await request(server()).get(
        `${STUDIO}/feed?limit=1&cursor=${encodeURIComponent(first.next_cursor!)}`,
      ),
      await find({ q: 'vasant atelier', limit: 1, cursor: first.next_cursor, scope: 'people' }),
    ];
    for (const [i, r] of refused.entries()) {
      expect(r.status, String(i)).toBe(400);
      expect(errorOf(r.body).code).toBe('INVALID_CURSOR');
    }
  });
});

describe('POST /studio/find, people scope (D-TC-64)', () => {
  const performed = async () => {
    const [r] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE name = 'search_performed'`;
    return r!.n;
  };

  it('finds a verified professional by business name, with card fields only; one search_performed', async () => {
    const before = await performed();
    const res = await people({ q: 'vasant atelier', chips: [{ kind: 'room', slug: 'kitchen' }] });
    expect(res.data.map((c) => c.business_name)).toEqual(['Vasant Atelier']);
    expect(res.data[0]!.id).toBe(pro.proId);
    expect(Object.keys(res).sort()).toEqual(['data', 'next_cursor', 'scope']);
    expect(await performed()).toBe(before + 1);
  });

  it('hides a blocked professional both ways', async () => {
    const a = await k.homeowner('People Blocker', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${a.userId}, ${pro.userId})`;
    expect((await people({ q: 'vasant atelier' }, a.token)).data).toEqual([]);
    const b = await k.homeowner('People Blocked', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${pro.userId}, ${b.userId})`;
    expect((await people({ q: 'vasant atelier' }, b.token)).data).toEqual([]);
    expect((await people({ q: 'vasant atelier' }, member.token)).data).toHaveLength(1);
  });

  it('answers an empty page without calling Discovery when under 2 characters are left', async () => {
    const before = await performed();
    expect(await people({ q: 'pooja' })).toEqual({ scope: 'people', data: [], next_cursor: null });
    expect(await people({ chips: [{ kind: 'room', slug: 'living' }] })).toEqual({
      scope: 'people',
      data: [],
      next_cursor: null,
    });
    expect(await performed()).toBe(before);
  });
});

describe('switches, limits and events', () => {
  it('answers 404 on find and the category page while features.studio is off', async () => {
    await flag('features.studio', false);
    try {
      expect((await find({ q: 'teak' })).status).toBe(404);
      expect((await find({ q: 'vasant', scope: 'people' })).status).toBe(404);
      expect((await request(server()).get(`${STUDIO}/categories/pooja-corners`)).status).toBe(404);
    } finally {
      await flag('features.studio', true);
    }
  });

  it('limits guests per IP with Retry-After', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":2}'::jsonb
                   WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
    try {
      await find({ q: 'teak' }).expect(200);
      await find({ q: 'teak' }).expect(200);
      const third = await find({ q: 'teak' });
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      await find({ q: 'teak' }, member.token).expect(200);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":100000}'::jsonb
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('writes studio_search_results and search_chips_used on the first designs page only, never the text', async () => {
    const rows = (name: string) =>
      h.db.sql<{ props: Record<string, unknown> }[]>`
        SELECT props FROM analytics_events WHERE name = ${name} ORDER BY id`;
    const r0 = (await rows('studio_search_results')).length;
    const c0 = (await rows('search_chips_used')).length;
    const first = await designs({
      q: 'teak shelves',
      limit: 1,
      chips: [{ kind: 'room', slug: 'living' }],
    });
    if (first.next_cursor) {
      await designs({
        q: 'teak shelves',
        limit: 1,
        chips: [{ kind: 'room', slug: 'living' }],
        cursor: first.next_cursor,
      });
    }
    const results = (await rows('studio_search_results')).slice(r0);
    const chips = (await rows('search_chips_used')).slice(c0);
    expect(results).toEqual([{ props: { result_count: first.meta.result_count, chip_count: 2 } }]);
    expect(chips).toEqual([
      { props: { surface: 'studio', chip_keys: ['room:living', 'material:teak'] } },
    ]);
    expect(JSON.stringify([...results, ...chips])).not.toMatch(/shelves/);
  });
});

describe('GET /studio/categories/:slug (D-TC-68)', () => {
  const page = (slug: string) => request(server()).get(`${STUDIO}/categories/${slug}`);

  it('serves an active category with its rooms', async () => {
    const res = StudioCategoryPage.parse((await page('pooja-corners').expect(200)).body);
    expect(res).toEqual({
      id: await categoryId('pooja-corners'),
      slug: 'pooja-corners',
      name: expect.any(String),
      descriptor: expect.anything(),
      rooms: ['pooja'],
    });
    const bedrooms = StudioCategoryPage.parse((await page('bedrooms').expect(200)).body);
    expect(bedrooms.rooms.sort()).toEqual(['bedroom', 'kids_bedroom', 'master_bedroom']);
    const small = StudioCategoryPage.parse((await page('small-homes').expect(200)).body);
    expect(small.rooms).toEqual([]);
  });

  it('answers 404 for an unknown, malformed, draft or inactive slug', async () => {
    for (const slug of ['no-such', 'Pooja_Corners', '%20']) {
      expect((await page(slug)).status, slug).toBe(404);
    }
    for (const status of ['draft', 'inactive']) {
      await h.db.sql`UPDATE studio_categories SET status = ${status}::style_status
                     WHERE slug = 'balconies'`;
      try {
        const res = await page('balconies');
        expect(res.status, status).toBe(404);
        expect(errorOf(res.body).code).toBe('NOT_FOUND');
      } finally {
        await h.db.sql`UPDATE studio_categories SET status = 'active' WHERE slug = 'balconies'`;
      }
    }
  });
});
