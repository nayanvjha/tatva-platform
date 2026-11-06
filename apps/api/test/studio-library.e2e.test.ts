import { randomUUID } from 'node:crypto';
import {
  LibraryDesignDetail,
  StudioDesignDetail,
  StudioDesignList,
  StudioFeedList,
  type StudioDesign,
  type StudioFeedItem,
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
 * The rights-first reader (Track C Part 3, TC3.3; D-TC-46 to D-TC-49) against the real database,
 * Valkey and the SeaweedFS stand-in: `GET /studio/feed` mixes idea and library designs in published
 * order; `GET /studio/library-designs/:id` shows the source name, kind tag and licence attribution;
 * every gate of `library_designs_eligible` hides a library design from the feed, the detail and
 * related at once; the frozen routes (`GET /studio/designs`, its detail, `POST /studio/search`,
 * `GET /canvas/feed`) answer byte for byte as before; and the public image route serves a library
 * file's public variants only while it is eligible, never the original.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const STUDIO = '/api/v1/studio';
const FEED = `${STUDIO}/feed`;
const DESIGNS = `${STUDIO}/designs`;
const LIBRARY = `${STUDIO}/library-designs`;
const IMAGES = '/api/v1/public/images';
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const guest = (path: string) => request(server()).get(path);
const asUser = (token: string, path: string) => request(server()).get(path).set(bearer(token));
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
  category: string,
  ago: number,
  seed = false,
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, is_seed,
                                status, published_at)
    VALUES ('idea', ${imageId}, ${await categoryId(category)}, ${title}, 'Lime plaster and teak.',
            ${seed}, 'published', ${minutesAgo(ago)})
    RETURNING id`;
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${d!.id}`;
  return d!.id;
}

interface LibraryOpts {
  title: string;
  category: string;
  ago: number;
  channel?: 'tatva_editorial' | 'creator_direct' | 'manufacturer' | 'licensed_provider';
  sourceName?: string;
  contentKind?: 'editorial' | 'product_photo';
  room?: string | null;
  attributionText?: string;
  attributionUrl?: string | null;
  attributionRequired?: boolean;
  seed?: boolean;
}
interface LibraryMade {
  design: string;
  asset: string;
  licence: string;
  file: string;
}

/**
 * A published library design as the TC3.2 publish leaves it: a source, a licence, a holder-owned
 * `library_asset` file (clean, approved, with its derivatives in storage), the `licensed` Studio
 * design and the published asset. A Tatva editorial source gets a `tatva_owned` file under a Tatva
 * licence; every other channel an external (`licensed`) file under an agreement.
 */
async function libraryDesign(o: LibraryOpts): Promise<LibraryMade> {
  const channel = o.channel ?? 'tatva_editorial';
  const tatva = channel === 'tatva_editorial';
  const [source] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name)
    VALUES (${channel}::content_channel, ${o.sourceName ?? 'Tatva editorial'}) RETURNING id`;
  const required = o.attributionRequired ?? true;
  const [licence] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text,
                                  attribution_url, starts_at, review_due_at)
    VALUES (${source!.id},
            ${tatva ? 'tatva-assignment' : channel === 'manufacturer' ? 'manufacturer-agreement' : 'creator-agreement'},
            ${o.sourceName ?? 'Tatva Environment'}, true, true, ${required},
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
  const category = await categoryId(o.category);
  const [design] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                is_seed, status, published_at)
    VALUES ('licensed', ${fileId}, ${category}, ${o.title}, 'A calm corner in lime plaster.',
            ${JSON.stringify({ creator: o.sourceName ?? 'Tatva Environment', licence_id: licence!.id, source_ref: null, consent_ref: null, label: tatva ? 'tatva_editorial' : 'licensed' })}::jsonb,
            ${o.seed ?? false}, 'published', ${minutesAgo(o.ago)})
    RETURNING id`;
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${design!.id}`;
  const [asset] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type, category_id,
                                content_kind, checklist, studio_design_id, published_at)
    VALUES ('published', ${source!.id}, ${licence!.id}, ${fileId}, ${o.title},
            ${o.room === undefined ? 'living' : o.room}::room_type, ${category},
            ${o.contentKind ?? 'editorial'}, '{}'::jsonb, ${design!.id}, now())
    RETURNING id`;
  return { design: design!.id, asset: asset!.id, licence: licence!.id, file: fileId };
}

async function walk<T extends { next_cursor: string | null }>(
  path: string,
  parse: (b: unknown) => T,
  token?: string,
): Promise<{ pages: T[]; texts: string[] }> {
  const pages: T[] = [];
  const texts: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 40; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const url = cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path;
    const res = token ? await asUser(token, url) : await guest(url);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    texts.push(res.text);
    const page = parse(res.body);
    pages.push(page);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return { pages, texts };
}
const feedItems = async (path: string) =>
  (await walk(path, (b) => StudioFeedList.parse(b))).pages.flatMap((p) => p.data);
const designList = async (path: string) =>
  (await walk(path, (b) => StudioDesignList.parse(b))).pages.flatMap((p) => p.data);
const idsOf = (items: StudioFeedItem[]) => items.map((i) => i.design.id);

const ideas: Record<string, string> = {};
const lib = {} as Record<'editorial' | 'noRoom' | 'creator' | 'product', LibraryMade>;
let memberToken: string;
let frozenBefore: string[];

/**
 * A response body with its cursor's expiry stamped out: a cursor carries `exp` (issue time plus its
 * lifetime) and a signature over it, so two reads a moment apart differ there and nowhere else. The
 * cursor's position, filter hash and every other byte are compared as they are.
 */
function stable(text: string): string {
  return text.replace(/"next_cursor":"([^".]+)\.[^"]+"/, (_m, payload: string) => {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    delete decoded.exp;
    return `"next_cursor":${JSON.stringify(JSON.stringify(decoded))}`;
  });
}

/** Every frozen route this Part must not change, as raw response bodies (cursor expiry aside). */
async function frozen(): Promise<string[]> {
  const out: string[] = [];
  for (const path of [
    `${DESIGNS}?limit=2`,
    `${DESIGNS}?limit=50&category=living-rooms`,
    `${DESIGNS}?limit=50&room=living`,
    '/api/v1/canvas/feed?limit=3',
    '/api/v1/canvas/feed?limit=50&category=living-rooms',
  ]) {
    out.push(...(await walk(path, (b) => b as { next_cursor: string | null })).texts.map(stable));
  }
  out.push((await guest(`${DESIGNS}/${ideas.living}`).expect(200)).text);
  out.push((await asUser(memberToken, `${DESIGNS}/${ideas.pooja}`).expect(200)).text);
  for (const body of [
    { q: 'courtyard living' },
    { q: 'living room', filters: { category: 'living-rooms' } },
    { q: 'pooja' },
  ]) {
    out.push(
      stable((await request(server()).post(`${STUDIO}/search`).send(body).expect(200)).text),
    );
  }
  return out;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9891');
  await flag('features.studio', true);
  await flag('features.canvas', true);
  await flag('features.licensed_content', false);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  // This suite reads far more pages than a person would; lift the per-minute buckets.
  await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    studio_detail_per_min: 100_000,
    ideas_search_guest_per_min: 100_000,
    ideas_member_per_min: 100_000,
    ideas_guest_per_ip_min: 100_000,
    public_images_per_ip_min: 100_000,
    public_default_per_ip_min: 100_000,
  })}::jsonb WHERE key = 'limits.rate'`;
  const pro = await k.verifiedPro('Meera Shah');
  const project = await k.kit.published(pro.token, 4, 'Courtyard home');
  const photos = project.images.map((i) => i.id);
  await h.db.sql`UPDATE portfolio_images SET room_type = 'living' WHERE id = ${photos[0]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${photos[1]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'kitchen' WHERE id = ${photos[2]!}`;
  await h.db.sql`UPDATE styles SET status = 'active' WHERE slug = 'japandi'`;
  await h.db.sql`INSERT INTO portfolio_project_styles (project_id, style_id)
                 SELECT ${project.id}, id FROM styles WHERE slug = 'japandi'`;
  memberToken = (await k.homeowner('Library Reader', 'homeowner')).token;

  ideas.living = await ideaDesign(photos[0]!, 'Courtyard living room', 'living-rooms', 2);
  ideas.pooja = await ideaDesign(photos[1]!, 'Teak pooja niche', 'pooja-corners', 6);
  ideas.kitchen = await ideaDesign(photos[2]!, 'Olive modular kitchen', 'modular-kitchens', 10);
  ideas.seed = await ideaDesign(photos[3]!, 'Sample balcony garden', 'balconies', 14, true);

  // The frozen routes, before any library design exists.
  frozenBefore = await frozen();

  // Library designs in the same categories and words as the idea designs, so a leak would show.
  lib.editorial = await libraryDesign({
    title: 'Courtyard living room in lime',
    category: 'living-rooms',
    ago: 4,
  });
  lib.noRoom = await libraryDesign({
    title: 'A courtyard living corner',
    category: 'living-rooms',
    ago: 5,
    room: null,
    attributionRequired: false,
    attributionUrl: 'https://tatva.example/credits',
  });
  lib.creator = await libraryDesign({
    title: 'A pooja niche in brass',
    category: 'pooja-corners',
    ago: 8,
    room: 'pooja',
    channel: 'creator_direct',
    sourceName: 'Asha Creator Studio',
    attributionText: 'Photo by Asha Creator Studio, used under licence',
    attributionUrl: 'https://asha.example/portfolio',
  });
  lib.product = await libraryDesign({
    title: 'A modular kitchen by a maker',
    category: 'modular-kitchens',
    ago: 12,
    room: 'kitchen',
    channel: 'manufacturer',
    sourceName: 'Kitchen Works',
    contentKind: 'product_photo',
    attributionText: 'Product photo courtesy of Kitchen Works',
  });
});

afterAll(async () => {
  await flag('features.licensed_content', false);
  await h?.close();
});

describe('GET /studio/feed (D-TC-46)', () => {
  it('mixes idea and library designs in published order with no duplicates; external files wait for the switch', async () => {
    const off = await feedItems(`${FEED}?limit=2`);
    expect(idsOf(off)).toEqual([
      ideas.living,
      lib.editorial.design,
      lib.noRoom.design,
      ideas.pooja,
      ideas.kitchen,
      ideas.seed,
    ]);
    expect(off.map((i) => i.kind)).toEqual([
      'idea_design',
      'library_design',
      'library_design',
      'idea_design',
      'idea_design',
      'idea_design',
    ]);
    await flag('features.licensed_content', true);
    try {
      const on = await feedItems(`${FEED}?limit=3`);
      expect(idsOf(on)).toEqual([
        ideas.living,
        lib.editorial.design,
        lib.noRoom.design,
        ideas.pooja,
        lib.creator.design,
        ideas.kitchen,
        lib.product.design,
        ideas.seed,
      ]);
      expect(new Set(idsOf(on)).size).toBe(on.length);
      const labels = Object.fromEntries(
        on.flatMap((i) => (i.kind === 'library_design' ? [[i.design.id, i.design.label]] : [])),
      );
      expect(labels).toEqual({
        [lib.editorial.design]: 'tatva_editorial',
        [lib.noRoom.design]: 'tatva_editorial',
        [lib.creator.design]: 'licensed',
        [lib.product.design]: 'product_photo',
      });
    } finally {
      await flag('features.licensed_content', false);
    }
  });

  it('serves idea items deep-equal to GET /studio/designs for the same filters', async () => {
    for (const q of [
      '',
      'category=living-rooms',
      'room=living',
      'room=pooja&room=kitchen',
      'style=japandi',
    ]) {
      const mixed = await feedItems(`${FEED}?limit=2${q ? `&${q}` : ''}`);
      const plain = await designList(`${DESIGNS}?limit=50${q ? `&${q}` : ''}`);
      const ideaItems = mixed.flatMap((i): StudioDesign[] =>
        i.kind === 'idea_design' ? [i.design] : [],
      );
      expect(ideaItems, q).toEqual(plain);
    }
    // Room and category filters apply to library designs; a style filter leaves them out.
    expect(idsOf(await feedItems(`${FEED}?room=living`))).toEqual([
      ideas.living,
      lib.editorial.design,
    ]);
    expect(idsOf(await feedItems(`${FEED}?category=living-rooms`))).toEqual([
      ideas.living,
      lib.editorial.design,
      lib.noRoom.design,
    ]);
    const styled = await feedItems(`${FEED}?style=japandi`);
    expect(styled.every((i) => i.kind === 'idea_design')).toBe(true);
  });

  it('binds its cursor to scope studio_feed: a GET /studio/designs cursor is refused, and the reverse', async () => {
    const feedPage = StudioFeedList.parse((await guest(`${FEED}?limit=1`).expect(200)).body);
    const designPage = StudioDesignList.parse((await guest(`${DESIGNS}?limit=1`).expect(200)).body);
    const a = await guest(`${FEED}?limit=1&cursor=${encodeURIComponent(designPage.next_cursor!)}`);
    expect(a.status).toBe(400);
    expect(errorOf(a.body).code).toBe('INVALID_CURSOR');
    const b = await guest(`${DESIGNS}?limit=1&cursor=${encodeURIComponent(feedPage.next_cursor!)}`);
    expect(b.status).toBe(400);
    expect(errorOf(b.body).code).toBe('INVALID_CURSOR');
    // And a feed cursor is bound to its filters, as every Studio cursor.
    const c = await guest(
      `${FEED}?limit=1&category=living-rooms&cursor=${encodeURIComponent(feedPage.next_cursor!)}`,
    );
    expect(c.status).toBe(400);
  });

  it('answers 404 on both new routes while features.studio is off', async () => {
    await flag('features.studio', false);
    try {
      expect((await guest(FEED)).status).toBe(404);
      const detail = await guest(`${LIBRARY}/${lib.editorial.design}`);
      expect(detail.status).toBe(404);
      expect(errorOf(detail.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    } finally {
      await flag('features.studio', true);
    }
  });

  it('writes one studio_feed_served event per page, with the existing props only', async () => {
    const [before] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE name = 'studio_feed_served'`;
    await asUser(memberToken, `${FEED}?limit=4`).expect(200);
    const rows = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'studio_feed_served'
       ORDER BY occurred_at DESC, event_id DESC LIMIT 1`;
    const [after] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE name = 'studio_feed_served'`;
    expect(after!.n).toBe(before!.n + 1);
    expect(rows[0]!.props).toEqual({ page_size: 4, cursor_depth: 0, filtered: false });
  });
});

describe('GET /studio/library-designs/:id (D-TC-48)', () => {
  it('shows the source name, kind tag and attribution verbatim, with a link only when required', async () => {
    await flag('features.licensed_content', true);
    try {
      const creator = LibraryDesignDetail.parse(
        (await guest(`${LIBRARY}/${lib.creator.design}`).expect(200)).body,
      );
      expect(creator).toMatchObject({
        id: lib.creator.design,
        title: 'A pooja niche in brass',
        label: 'licensed',
        source_name: 'Asha Creator Studio',
        attribution: {
          text: 'Photo by Asha Creator Studio, used under licence',
          url: 'https://asha.example/portfolio',
        },
        room: 'pooja',
        category: { slug: 'pooja-corners', name: 'Pooja corners' },
      });
      // No maker or professional field of any kind.
      expect(Object.keys(creator).sort()).toEqual([
        'attribution',
        'category',
        'colours',
        'id',
        'image',
        'is_seed',
        'label',
        'published_at',
        'related',
        'room',
        'source_name',
        'summary',
        'title',
      ]);
      expect(JSON.stringify({ ...creator, related: [] })).not.toMatch(
        /professional|maker|portfolio_image/,
      );
      // Images are Tatva's own public addresses, never the source's URL.
      expect(creator.image.display).toMatch(
        new RegExp(`/api/v1/public/images/${lib.creator.file}/display/[0-9a-f]{8}$`),
      );
      expect(JSON.stringify(creator.image)).not.toContain('asha.example');
      // Related: the same category, both kinds, never itself.
      expect(creator.related.map((r) => r.design.id)).toEqual([ideas.pooja]);
      const product = LibraryDesignDetail.parse(
        (await guest(`${LIBRARY}/${lib.product.design}`).expect(200)).body,
      );
      expect(product).toMatchObject({ label: 'product_photo', source_name: 'Kitchen Works' });
      expect(product.attribution).toEqual({
        text: 'Product photo courtesy of Kitchen Works',
        url: null,
      });
    } finally {
      await flag('features.licensed_content', false);
    }
    const noLink = LibraryDesignDetail.parse(
      (await asUser(memberToken, `${LIBRARY}/${lib.noRoom.design}`).expect(200)).body,
    );
    // A URL on a licence that does not require attribution is never shown.
    expect(noLink.attribution).toEqual({ text: 'Photo for Tatva (test image)', url: null });
    expect(noLink.room).toBeNull();
    expect(noLink.related.map((r) => [r.kind, r.design.id])).toEqual([
      ['idea_design', ideas.living],
      ['library_design', lib.editorial.design],
    ]);
  });

  it('keeps the two kinds on their own routes: each answers 404 for the other', async () => {
    const a = await guest(`${LIBRARY}/${ideas.living}`);
    expect(a.status).toBe(404);
    expect(errorOf(a.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    const b = await guest(`${DESIGNS}/${lib.editorial.design}`);
    expect(b.status).toBe(404);
    expect(errorOf(b.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    expect((await guest(`${LIBRARY}/not-a-uuid`)).status).toBe(404);
    expect((await guest(`${LIBRARY}/${randomUUID()}`)).status).toBe(404);
  });
});

describe('the gates (D-TC-47): each broken alone hides a design from the feed, detail and related', () => {
  const visible = async (made: LibraryMade, control: LibraryMade) => {
    const inFeed = idsOf(await feedItems(`${FEED}?category=bathrooms`)).includes(made.design);
    const detail = (await guest(`${LIBRARY}/${made.design}`)).status;
    const related = LibraryDesignDetail.parse(
      (await guest(`${LIBRARY}/${control.design}`).expect(200)).body,
    ).related.map((r) => r.design.id);
    const image = (await guest(`${IMAGES}/${made.file}/display`)).status;
    return {
      inFeed,
      detail,
      inRelated: related.includes(made.design),
      image,
    };
  };
  const SHOWN = { inFeed: true, detail: 200, inRelated: true, image: 302 };
  const HIDDEN = { inFeed: false, detail: 404, inRelated: false, image: 404 };
  let control: LibraryMade;
  let n = 0;
  const fresh = (o: Partial<LibraryOpts> = {}) =>
    libraryDesign({
      title: `A bathroom in terrazzo ${(n += 1)}`,
      category: 'bathrooms',
      ago: 1,
      ...o,
    });

  beforeAll(async () => {
    control = await libraryDesign({
      title: 'A control bathroom',
      category: 'bathrooms',
      ago: 3,
      room: 'bathroom',
    });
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
  ])('%s', async (_name, breakIt) => {
    const made = await fresh();
    expect(await visible(made, control)).toEqual(SHOWN);
    await breakIt(made);
    expect(await visible(made, control)).toEqual(HIDDEN);
  });

  it('an external file shows only while features.licensed_content is on; Tatva editorial shows with it off', async () => {
    const external = await fresh({ channel: 'licensed_provider', sourceName: 'A provider' });
    const editorial = await fresh();
    expect(await visible(external, control)).toEqual(HIDDEN);
    expect(await visible(editorial, control)).toEqual(SHOWN);
    await flag('features.licensed_content', true);
    try {
      expect(await visible(external, control)).toEqual(SHOWN);
    } finally {
      await flag('features.licensed_content', false);
    }
    expect(await visible(external, control)).toEqual(HIDDEN);
  });
});

describe('the frozen routes (D-FO-06, TC3-PLAN 5.4)', () => {
  it('answer byte for byte as before library designs existed, with the switch off and on, and never carry one', async () => {
    const libraryIds = Object.values(lib).map((m) => m.design);
    const after = await frozen();
    expect(after).toEqual(frozenBefore);
    await flag('features.licensed_content', true);
    try {
      const on = await frozen();
      expect(on).toEqual(frozenBefore);
      for (const text of on) for (const id of libraryIds) expect(text).not.toContain(id);
    } finally {
      await flag('features.licensed_content', false);
    }
    const detail = StudioDesignDetail.parse(
      (await guest(`${DESIGNS}/${ideas.living}`).expect(200)).body,
    );
    expect(detail.related.map((r) => r.id)).not.toContain(lib.editorial.design);
  });
});

describe('public images of library files (D-TC-47)', () => {
  const versioned = async (fileId: string, variant: string) => {
    const res = await guest(`${IMAGES}/${fileId}/${variant}`).expect(302);
    const location = res.headers.location as string;
    expect(location).toMatch(new RegExp(`^${IMAGES}/${fileId}/${variant}/[0-9a-f]{8}$`));
    return location;
  };

  it('serves display, thumb, w400 and w800 of a published library file, and never the original', async () => {
    const f = lib.editorial.file;
    for (const variant of ['display', 'thumb']) {
      const res = await guest(`${IMAGES}/${f}/${variant}`).expect(302);
      expect(res.headers.location).toContain(`files/${f}/${variant}.jpg`);
    }
    for (const variant of ['w400', 'w800']) {
      const path = await versioned(f, variant);
      const res = await guest(path)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(Buffer.compare(res.body as Buffer, WEBP)).toBe(0);
    }
    await guest(`${IMAGES}/${f}/original`).expect(404);
    await guest(`${IMAGES}/${f}/original/12345678`).expect(404);
  });

  // TC14.4 item 2: every name outside display, thumb, w400 and w800 is refused on both routes.
  it.each([
    'original',
    'crop_display',
    'crop_thumb',
    'crop-v1-display',
    'w1600',
    'Display',
    'ORIGINAL',
    'display.jpg',
    'original.jpg',
    '..%2Foriginal',
    'display%00',
  ])('never serves the variant %s of a published library file', async (variant) => {
    const f = lib.editorial.file;
    const plain = await guest(`${IMAGES}/${f}/${variant}`);
    expect(plain.status).toBe(404);
    expect(plain.headers.location).toBeUndefined();
    const v = await guest(`${IMAGES}/${f}/${variant}/12345678`);
    expect(v.status).toBe(404);
    expect(v.headers.location).toBeUndefined();
  });

  it('answers 404 for an external file while the switch is off, and for every file while the Studio is off', async () => {
    await guest(`${IMAGES}/${lib.creator.file}/w400`).expect(404);
    await flag('features.licensed_content', true);
    try {
      await versioned(lib.creator.file, 'w400');
    } finally {
      await flag('features.licensed_content', false);
    }
    const path = await versioned(lib.editorial.file, 'w800');
    await flag('features.studio', false);
    try {
      await guest(`${IMAGES}/${lib.editorial.file}/display`).expect(404);
      await guest(path).expect(404);
    } finally {
      await flag('features.studio', true);
    }
    await guest(path).expect(200);
  });

  it('answers 404 for an expired, removed or unpublished library file', async () => {
    const cases = [
      await libraryDesign({ title: 'An expiring study', category: 'study-and-work', ago: 30 }),
      await libraryDesign({ title: 'A removed study', category: 'study-and-work', ago: 31 }),
      await libraryDesign({ title: 'An unpublished study', category: 'study-and-work', ago: 32 }),
    ];
    const paths = [];
    for (const c of cases) paths.push(await versioned(c.file, 'w400'));
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${cases[0]!.asset}`;
    await h.db
      .sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${cases[1]!.asset}`;
    await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${cases[2]!.design}`;
    for (const [i, c] of cases.entries()) {
      await guest(paths[i]!).expect(404);
      await guest(`${IMAGES}/${c.file}/display`).expect(404);
      await guest(`${IMAGES}/${c.file}/thumb`).expect(404);
    }
  });
});
