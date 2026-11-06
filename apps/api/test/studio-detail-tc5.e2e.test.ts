import { randomUUID } from 'node:crypto';
import {
  BoardDetail,
  StudioDesignAttribution,
  StudioDesignCommunity,
  StudioDesignList,
  StudioFeedList,
  StudioSameMakerList,
  type StudioDesign,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { keys } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { JPEG, uploads } from './uploads';

/**
 * The detail page's three reads (Track C Part 5, TC-5b; D-TC-78 to D-TC-86) against the real
 * database, Valkey and the SeaweedFS stand-in: `GET /studio/designs/{id}/attribution`,
 * `/community` and `/same-maker` for both design kinds; the same 404 as the detail routes for every
 * hidden, blocked, expired or unsupported design; no external URL and no unbacked badge; the guest
 * bucket. The frozen routes' byte-for-byte suites (studio, studio-library, studio-find, canvas-feed)
 * run unchanged beside this file.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const STUDIO = '/api/v1/studio';
const DESIGNS = `${STUDIO}/designs`;
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
const PORTFOLIO_LINE = 'Shared by the professional under the Tatva portfolio terms';
const LICENSED_LINE = 'Licensed to Tatva';
const NO_BADGES = { reviewed: false, site_verified_sizes: false };

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const rightsLine = (enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({ enabled })}::jsonb
            WHERE key = 'studio.rights_line'`;
const server = () => k.server();
const get = (path: string, token?: string) =>
  token ? request(server()).get(path).set(bearer(token)) : request(server()).get(path);
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const attribution = async (id: string, token?: string) =>
  StudioDesignAttribution.parse(
    (await get(`${DESIGNS}/${id}/attribution`, token).expect(200)).body,
  );
const community = async (id: string, token?: string) =>
  StudioDesignCommunity.parse((await get(`${DESIGNS}/${id}/community`, token).expect(200)).body);
const sameMaker = async (id: string, token?: string) =>
  StudioSameMakerList.parse((await get(`${DESIGNS}/${id}/same-maker`, token).expect(200)).body);

/** Each of the three routes answers 404 STUDIO_DESIGN_NOT_FOUND for this id. */
async function allMiss(id: string, token?: string): Promise<void> {
  for (const route of ['attribution', 'community', 'same-maker']) {
    const res = await get(`${DESIGNS}/${id}/${route}`, token);
    expect(res.status, `${route} ${id}`).toBe(404);
    expect(errorOf(res.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
  }
}

async function categoryId(slug: string): Promise<string> {
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM studio_categories WHERE slug = ${slug}`;
  return c!.id;
}

async function ideaDesign(
  imageId: string,
  title: string,
  ago: number,
  opts: { category?: string; seed?: boolean } = {},
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, is_seed,
                                status, published_at)
    VALUES ('idea', ${imageId}, ${await categoryId(opts.category ?? 'living-rooms')}, ${title},
            'Lime plaster and teak.', ${opts.seed ?? false}, 'published', ${minutesAgo(ago)})
    RETURNING id`;
  return d!.id;
}

interface LibraryOpts {
  title: string;
  ago: number;
  channel?: 'tatva_editorial' | 'creator_direct' | 'manufacturer' | 'licensed_provider';
  sourceName?: string;
  contentKind?: 'editorial' | 'product_photo' | 'designer_concept';
  attributionText?: string;
  attributionUrl?: string | null;
  attributionRequired?: boolean;
}
interface LibraryMade {
  design: string;
  asset: string;
  licence: string;
  file: string;
}

/** A published library design as the TC3.2 publish leaves it (the TC3.3 fixture). */
async function libraryDesign(o: LibraryOpts): Promise<LibraryMade> {
  const channel = o.channel ?? 'tatva_editorial';
  const tatva = channel === 'tatva_editorial';
  const [source] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name)
    VALUES (${channel}::content_channel, ${o.sourceName ?? 'Tatva editorial'}) RETURNING id`;
  const [licence] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text,
                                  attribution_url, starts_at, review_due_at)
    VALUES (${source!.id}, ${tatva ? 'tatva-assignment' : 'creator-agreement'},
            ${o.sourceName ?? 'Tatva Environment'}, true, true, ${o.attributionRequired ?? true},
            ${o.attributionText ?? 'Photo for Tatva (test image)'}, ${o.attributionUrl ?? null},
            now() - interval '30 days', now() + interval '180 days')
    RETURNING id`;
  const fileId = randomUUID();
  const variants = {
    original: keys.variant(fileId, 'original'),
    display: keys.variant(fileId, 'display'),
    thumb: keys.variant(fileId, 'thumb'),
    w400: `files/${fileId}/w400.webp`,
    w800: `files/${fileId}/w800.webp`,
  };
  const storage = uploads(h).storage;
  for (const [name, key] of Object.entries(variants)) {
    if (name.startsWith('w')) await storage.write(key, WEBP, 'image/webp');
    else await storage.write(key, JPEG, 'image/jpeg');
  }
  const meta = {
    display: { w: 2048, h: 1365, bytes: JPEG.length },
    thumb: { w: 480, h: 320, bytes: JPEG.length },
    w400: { w: 400, h: 267, bytes: WEBP.length },
    w800: { w: 800, h: 533, bytes: WEBP.length },
  };
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height,
                       scan_status, moderation_status, exif_stripped, upload_completed_at,
                       source_kind, rights, variants, variants_meta)
    VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${variants.original}, 'image/jpeg',
            ${JPEG.length}, 2400, 1600, 'clean', 'approved', true, now(),
            ${tatva ? 'tatva_owned' : 'licensed'},
            ${JSON.stringify({ licence_id: tatva ? 'tatva-assignment' : 'creator-agreement', licence_record_id: licence!.id })}::jsonb,
            ${JSON.stringify(variants)}::jsonb, ${JSON.stringify(meta)}::jsonb)`;
  const category = await categoryId('living-rooms');
  const [design] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                is_seed, status, published_at)
    VALUES ('licensed', ${fileId}, ${category}, ${o.title}, 'A calm corner in lime plaster.',
            ${JSON.stringify({ creator: o.sourceName ?? 'Tatva Environment', licence_id: licence!.id, source_ref: null, consent_ref: null, label: tatva ? 'tatva_editorial' : 'licensed' })}::jsonb,
            false, 'published', ${minutesAgo(o.ago)})
    RETURNING id`;
  const [asset] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type, category_id,
                                content_kind, checklist, studio_design_id, published_at)
    VALUES ('published', ${source!.id}, ${licence!.id}, ${fileId}, ${o.title}, 'living'::room_type,
            ${category}, ${o.contentKind ?? 'editorial'}, '{}'::jsonb, ${design!.id}, now())
    RETURNING id`;
  return { design: design!.id, asset: asset!.id, licence: licence!.id, file: fileId };
}

/** A published `studio_designs` row of a kind the Studio does not read yet (D-TC-58). */
async function otherKind(kind: 'ai_concept' | 'member_post', fileId: string): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status,
                                published_at)
    VALUES (${kind}::studio_source_kind, ${fileId}, ${await categoryId('living-rooms')},
            ${`An unsupported ${kind}`}, ${JSON.stringify({ label: kind })}::jsonb, 'published', now())
    RETURNING id`;
  return d!.id;
}

async function designsAll(token?: string): Promise<StudioDesign[]> {
  const out: StudioDesign[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const url: string = cursor
      ? `${DESIGNS}?limit=50&cursor=${encodeURIComponent(cursor)}`
      : `${DESIGNS}?limit=50`;
    const page = StudioDesignList.parse((await get(url, token).expect(200)).body);
    out.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

/** Every http(s) address in a JSON body. */
const urlsIn = (body: unknown): string[] =>
  JSON.stringify(body).match(/https?:\/\/[^"\\]{1,500}/g) ?? [];

type Pro = Awaited<ReturnType<ReturnType<typeof conversationKit>['verifiedPro']>>;
let meera: Pro;
let kavya: Pro;
const ideas: Record<string, string> = {};
const photos: Record<string, string> = {};
const lib = {} as Record<'editorial' | 'creator' | 'noLink' | 'product' | 'concept', LibraryMade>;
let member: { token: string; userId: string };
let other: { token: string; userId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9893');
  await flag('features.studio', true);
  await flag('features.licensed_content', false);
  await rightsLine(false);
  await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    studio_detail_per_min: 100_000,
  })}::jsonb WHERE key = 'limits.rate'`;

  meera = await k.verifiedPro('Meera Shah');
  kavya = await k.verifiedPro('Kavya Rao');
  const project = async (token: string, n: number, title: string, rooms: string[]) => {
    const p = await k.kit.published(token, n, title);
    for (const [i, room] of rooms.entries()) {
      await h.db.sql`UPDATE portfolio_images SET room_type = ${room}::room_type
                     WHERE id = ${p.images[i]!.id}`;
    }
    return p.images.map((im) => im.id);
  };
  // Meera: four projects. A is the design under test; B, C and D are her other work.
  const [a0, a1] = await project(meera.token, 2, 'Courtyard home', ['living', 'kitchen']);
  const [b0] = await project(meera.token, 1, 'Galley kitchen', ['kitchen']);
  const [c0, c1] = await project(meera.token, 2, 'Garden flat', ['living', 'bedroom']);
  const [d0] = await project(meera.token, 1, 'Spa bathroom', ['bathroom']);
  const [k0, k1] = await project(kavya.token, 2, 'Compact flat', ['living', 'balcony']);
  Object.assign(photos, { a0, a1, b0, c0, c1, d0, k0, k1 });

  ideas.a0 = await ideaDesign(a0!, 'Courtyard living room', 1);
  ideas.a1 = await ideaDesign(a1!, 'Courtyard kitchen', 2, { category: 'modular-kitchens' });
  ideas.b0 = await ideaDesign(b0!, 'Galley kitchen in olive', 3, { category: 'modular-kitchens' });
  ideas.c1 = await ideaDesign(c1!, 'Garden flat bedroom', 4, { category: 'bedrooms' });
  ideas.c0 = await ideaDesign(c0!, 'Garden flat living room', 5);
  ideas.d0 = await ideaDesign(d0!, 'Spa bathroom in terrazzo', 6, { category: 'bathrooms' });
  ideas.k0 = await ideaDesign(k0!, 'Compact living room', 7);
  ideas.seed = await ideaDesign(k1!, 'Sample balcony garden', 8, {
    category: 'balconies',
    seed: true,
  });

  lib.editorial = await libraryDesign({ title: 'Courtyard living room in lime', ago: 9 });
  lib.noLink = await libraryDesign({
    title: 'A courtyard living corner',
    ago: 10,
    attributionRequired: false,
    attributionUrl: 'https://tatva.example/credits',
  });
  lib.creator = await libraryDesign({
    title: 'A living room in brass',
    ago: 11,
    channel: 'creator_direct',
    sourceName: 'Asha Creator Studio',
    attributionText: 'Photo by Asha Creator Studio, used under licence',
    attributionUrl: 'https://asha.example/portfolio',
  });
  lib.product = await libraryDesign({
    title: 'A sofa by a maker',
    ago: 12,
    channel: 'manufacturer',
    sourceName: 'Sofa Works',
    contentKind: 'product_photo',
    attributionText: 'Product photo courtesy of Sofa Works',
  });
  lib.concept = await libraryDesign({
    title: 'A living room concept',
    ago: 13,
    channel: 'creator_direct',
    sourceName: 'Studio Nila',
    contentKind: 'designer_concept',
    attributionText: 'Concept by Studio Nila, used under licence',
  });

  member = await k.homeowner('Priya Mehta', 'homeowner');
  other = await k.homeowner('Rohan Iyer', 'homeowner');
});

afterAll(async () => {
  await flag('features.licensed_content', false);
  await rightsLine(false);
  await h?.close();
});

describe('GET /studio/designs/{id}/attribution: idea designs (D-TC-78 to D-TC-81)', () => {
  it('names a completed project, credits the professional and serves no badge', async () => {
    const a = await attribution(ideas.a0!);
    const slug = (
      await h.db.sql<{ slug: string }[]>`SELECT slug FROM professionals WHERE id = ${meera.proId}`
    )[0]!.slug;
    expect(a).toEqual({
      design_id: ideas.a0,
      content_kind: 'completed_project',
      tag: null,
      credit: { kind: 'professional', role: 'photo', name: 'Meera Shah', slug },
      rights_line: null,
      badges: NO_BADGES,
    });
    // A member reads the same answer.
    expect(await attribution(ideas.a0!, member.token)).toEqual(a);
  });

  it('tags a seed design "sample"', async () => {
    const a = await attribution(ideas.seed!);
    expect(a.content_kind).toBe('completed_project');
    expect(a.tag).toBe('sample');
    expect(a.credit).toMatchObject({ kind: 'professional', name: 'Kavya Rao' });
  });

  it('serves the portfolio rights line only while studio.rights_line is on', async () => {
    expect((await attribution(ideas.a0!)).rights_line).toBeNull();
    await rightsLine(true);
    try {
      expect((await attribution(ideas.a0!)).rights_line).toBe(PORTFOLIO_LINE);
    } finally {
      await rightsLine(false);
    }
    expect((await attribution(ideas.a0!)).rights_line).toBeNull();
  });
});

describe('GET /studio/designs/{id}/attribution: library designs (D-TC-77, D-TC-79)', () => {
  it('gives each library kind its tag and the licence text verbatim, with a link only when required', async () => {
    await flag('features.licensed_content', true);
    try {
      expect(await attribution(lib.editorial.design)).toEqual({
        design_id: lib.editorial.design,
        content_kind: 'editorial',
        tag: 'tatva_editorial',
        credit: {
          kind: 'source',
          source_name: 'Tatva editorial',
          text: 'Photo for Tatva (test image)',
          url: null,
        },
        rights_line: null,
        badges: NO_BADGES,
      });
      expect((await attribution(lib.noLink.design)).credit).toEqual({
        kind: 'source',
        source_name: 'Tatva editorial',
        text: 'Photo for Tatva (test image)',
        url: null,
      });
      const creator = await attribution(lib.creator.design);
      expect(creator).toMatchObject({ content_kind: 'editorial', tag: 'licensed' });
      expect(creator.credit).toEqual({
        kind: 'source',
        source_name: 'Asha Creator Studio',
        text: 'Photo by Asha Creator Studio, used under licence',
        url: 'https://asha.example/portfolio',
      });
      const product = await attribution(lib.product.design);
      expect(product).toMatchObject({ content_kind: 'product_photo', tag: 'product_photo' });
      expect(product.credit).toMatchObject({ text: 'Product photo courtesy of Sofa Works' });
    } finally {
      await flag('features.licensed_content', false);
    }
  });

  it('calls a designer concept a concept while the feed still labels it licensed (D-TC-77, TC5-Q5)', async () => {
    await flag('features.licensed_content', true);
    try {
      const a = await attribution(lib.concept.design);
      expect(a).toMatchObject({ content_kind: 'designer_concept', tag: 'concept' });
      expect(a.credit).toEqual({
        kind: 'source',
        source_name: 'Studio Nila',
        text: 'Concept by Studio Nila, used under licence',
        url: null,
      });
      const feed = StudioFeedList.parse((await get(`${STUDIO}/feed?limit=50`).expect(200)).body);
      const tile = feed.data.find((i) => i.design.id === lib.concept.design);
      expect(tile?.kind).toBe('library_design');
      expect(tile?.kind === 'library_design' ? tile.design.label : null).toBe('licensed');
    } finally {
      await flag('features.licensed_content', false);
    }
  });

  it('serves the licensed rights line for a library design while on', async () => {
    await rightsLine(true);
    await flag('features.licensed_content', true);
    try {
      expect((await attribution(lib.editorial.design)).rights_line).toBe(LICENSED_LINE);
      expect((await attribution(lib.concept.design)).rights_line).toBe(LICENSED_LINE);
    } finally {
      await rightsLine(false);
      await flag('features.licensed_content', false);
    }
  });

  it('serves no URL but Tatva public images and the licence URL on any of the three routes', async () => {
    await flag('features.licensed_content', true);
    try {
      for (const id of [ideas.a0!, ideas.seed!, lib.creator.design, lib.product.design]) {
        for (const route of ['attribution', 'community', 'same-maker']) {
          const body = (await get(`${DESIGNS}/${id}/${route}`).expect(200)).body as unknown;
          for (const url of urlsIn(body)) {
            expect(
              url.includes('/api/v1/public/images/') || url === 'https://asha.example/portfolio',
              `${route} ${url}`,
            ).toBe(true);
          }
        }
      }
    } finally {
      await flag('features.licensed_content', false);
    }
  });
});

describe('the same 404 as the detail routes', () => {
  it('for an unknown id, a malformed id and while features.studio is off', async () => {
    await allMiss(randomUUID());
    for (const route of ['attribution', 'community', 'same-maker']) {
      const res = await get(`${DESIGNS}/not-a-uuid/${route}`);
      expect(res.status).toBe(404);
      expect(errorOf(res.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    }
    await flag('features.studio', false);
    try {
      await allMiss(ideas.a0!);
      await allMiss(lib.editorial.design);
    } finally {
      await flag('features.studio', true);
    }
  });

  it('for a withdrawn photo and a hidden design', async () => {
    await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${photos.k0!}`;
    try {
      await allMiss(ideas.k0!);
    } finally {
      await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${photos.k0!}`;
    }
    await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${ideas.k0!}`;
    try {
      await allMiss(ideas.k0!);
    } finally {
      await h.db.sql`UPDATE studio_designs SET status = 'published' WHERE id = ${ideas.k0!}`;
    }
    expect((await attribution(ideas.k0!)).content_kind).toBe('completed_project');
  });

  it('for an external library design while the licensed switch is off', async () => {
    await allMiss(lib.creator.design);
  });

  it('for a studio_designs row of kind ai_concept or member_post (D-TC-58)', async () => {
    for (const kind of ['ai_concept', 'member_post'] as const) {
      const id = await otherKind(kind, lib.editorial.file);
      await allMiss(id);
      await allMiss(id, member.token);
    }
  });

  it('for a blocked maker, both ways; guests and others still see the design', async () => {
    const viewer = await k.homeowner('Blocked Viewer', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${meera.userId}, ${viewer.userId})`;
    const blocker = await k.homeowner('Blocking Viewer', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${blocker.userId}, ${meera.userId})`;
    for (const token of [viewer.token, blocker.token]) {
      await allMiss(ideas.a0!, token);
      await allMiss(ideas.c0!, token);
      // Another maker's design is still there.
      expect((await attribution(ideas.k0!, token)).credit).toMatchObject({ name: 'Kavya Rao' });
    }
    expect((await attribution(ideas.a0!)).content_kind).toBe('completed_project');
  });

  describe('each library gate broken alone', () => {
    let n = 0;
    const fresh = () => libraryDesign({ title: `A living room in terrazzo ${(n += 1)}`, ago: 20 });
    it.each([
      [
        'asset not published',
        (m: LibraryMade) =>
          h.db.sql`UPDATE library_assets SET status = 'under_review' WHERE id = ${m.asset}`,
      ],
      [
        'design hidden',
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
    ])('%s', async (_name, breakIt) => {
      const made = await fresh();
      expect((await attribution(made.design)).content_kind).toBe('editorial');
      await breakIt(made);
      await allMiss(made.design);
    });
  });
});

describe('GET /studio/designs/{id}/community (D-TC-82)', () => {
  const ZERO = { likes_count: 0, liked: false, comments_count: 0 };

  it('is zeros and saved false before anything is saved', async () => {
    expect(await community(ideas.a0!)).toEqual({ ...ZERO, saved: false });
    expect(await community(ideas.a0!, member.token)).toEqual({ ...ZERO, saved: false });
    expect(await community(lib.editorial.design, member.token)).toEqual({ ...ZERO, saved: false });
  });

  it('is saved true for the viewer who saved the photo, and only for them; false while boards are off', async () => {
    await flag('features.boards', true);
    const created = await request(server())
      .post('/api/v1/boards')
      .set(bearer(member.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Our living room', room_type: 'living' })
      .expect(201);
    const board = BoardDetail.parse(created.body);
    await request(server())
      .post(`/api/v1/boards/${board.id}/items`)
      .set(bearer(member.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'idea', portfolio_image_id: photos.a0 })
      .expect(201);

    expect((await community(ideas.a0!, member.token)).saved).toBe(true);
    expect((await community(ideas.a0!, other.token)).saved).toBe(false);
    expect((await community(ideas.a0!)).saved).toBe(false);
    // Another design of the same maker is not saved.
    expect((await community(ideas.c0!, member.token)).saved).toBe(false);
    // The same rule as GET /boards/saved-in.
    const savedIn = (
      await get(`/api/v1/boards/saved-in?portfolio_image_id=${photos.a0}`, member.token).expect(200)
    ).body as { board_ids: string[] };
    expect(savedIn.board_ids).toEqual([board.id]);

    await flag('features.boards', false);
    try {
      expect(await community(ideas.a0!, member.token)).toEqual({ ...ZERO, saved: false });
    } finally {
      await flag('features.boards', true);
    }
    // A deleted board no longer counts.
    await h.db.sql`UPDATE boards SET deleted_at = now() WHERE id = ${board.id}`;
    expect((await community(ideas.a0!, member.token)).saved).toBe(false);
  });
});

describe('GET /studio/designs/{id}/same-maker (D-TC-86)', () => {
  it('serves the maker’s other projects only, one per project, in tier then published order', async () => {
    const list = await sameMaker(ideas.a0!);
    // c0 shares the room (tier 0, and wins over c1 in its project); b0 and d0 follow by published order.
    expect(list.data.map((d) => d.id)).toEqual([ideas.c0, ideas.b0, ideas.d0]);
    // Never this design's own project, never another maker.
    expect(list.data.map((d) => d.id)).not.toContain(ideas.a1);
    expect(list.data.every((d) => d.idea.professional.display_name === 'Meera Shah')).toBe(true);
  });

  it('serves items deep-equal to GET /studio/designs for the same ids', async () => {
    const list = await sameMaker(ideas.a0!, member.token);
    const all = new Map((await designsAll(member.token)).map((d) => [d.id, d]));
    for (const d of list.data) expect(d).toEqual(all.get(d.id));
  });

  it('stops at studio.feed.same_maker_limit and is empty at 0', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"same_maker_limit":2}'::jsonb
                   WHERE key = 'studio.feed'`;
    try {
      expect((await sameMaker(ideas.a0!)).data.map((d) => d.id)).toEqual([ideas.c0, ideas.b0]);
      await h.db.sql`UPDATE settings SET value = value || '{"same_maker_limit":0}'::jsonb
                     WHERE key = 'studio.feed'`;
      expect((await sameMaker(ideas.a0!)).data).toEqual([]);
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"same_maker_limit":6}'::jsonb
                     WHERE key = 'studio.feed'`;
    }
  });

  it('is empty for a maker with one project and for a library design', async () => {
    expect((await sameMaker(ideas.k0!)).data).toEqual([]);
    expect(await sameMaker(lib.editorial.design)).toEqual({ data: [] });
  });

  it('drops a design whose photo left Ideas', async () => {
    await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${photos.c0!}`;
    try {
      // c1 now stands for its project.
      expect((await sameMaker(ideas.a0!)).data.map((d) => d.id)).toEqual([
        ideas.b0,
        ideas.c1,
        ideas.d0,
      ]);
    } finally {
      await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${photos.c0!}`;
    }
  });
});

describe('buckets', () => {
  it('limits guests per IP on the three routes, with Retry-After', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"studio_guest_per_ip_min":2}'::jsonb
                   WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
    try {
      await get(`${DESIGNS}/${ideas.a0}/attribution`).expect(200);
      await get(`${DESIGNS}/${ideas.a0}/community`).expect(200);
      const third = await get(`${DESIGNS}/${ideas.a0}/same-maker`);
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
      expect(third.headers['retry-after']).toBeDefined();
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"studio_guest_per_ip_min":100000}'::jsonb
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });
});
