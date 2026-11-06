import { randomUUID } from 'node:crypto';
import {
  StudioFacets,
  StudioFindDesigns,
  StudioFindResult,
  type StudioFeedItem,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { keys } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Material and colour facets (Track C Part 4, TC4.4; D-TC-69) against the real database:
 * `GET /studio/facets` and the facet predicates in `POST /studio/find`, behind
 * `features.studio_facets`; sources limited to professional, staff and confirmed tag rows; the
 * interim word list behind `studio.facets.material_words` (off); measured colours behind
 * `studio.facets.colour_derived`.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const STUDIO = '/api/v1/studio';

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const facetSetting = (patch: Record<string, unknown>) =>
  h.db
    .sql`UPDATE settings SET value = value || ${JSON.stringify(patch)}::jsonb WHERE key = 'studio.facets'`;
const server = () => k.server();
const facets = async (query = '', token?: string) => {
  const r = request(server()).get(`${STUDIO}/facets${query}`);
  const res = await (token ? r.set(bearer(token)) : r);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return StudioFacets.parse(res.body).groups;
};
const options = (groups: StudioFacets['groups'], kind: 'material' | 'colour') =>
  (groups.find((g) => g.kind === kind)?.options ?? []).map((o) => `${o.slug}:${o.basis}`);
const find = async (body: object, token?: string) => {
  const r = request(server()).post(`${STUDIO}/find`);
  const res = await (token ? r.set(bearer(token)) : r).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return StudioFindDesigns.parse(StudioFindResult.parse(res.body));
};
const idsOf = (items: StudioFeedItem[]) => items.map((i) => i.design.id).sort();
const chip = (kind: string, slug: string) => ({ kind, slug });
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

async function tagId(kind: string, slug: string): Promise<string> {
  const [t] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM tags WHERE kind = ${kind}::tag_kind AND slug = ${slug}`;
  return t!.id;
}
async function tag(fileId: string, kind: string, slug: string, source: string) {
  await h.db.sql`INSERT INTO file_tags (file_id, tag_id, source, confidence)
                 VALUES (${fileId}, ${await tagId(kind, slug)}, ${source}::tag_source,
                         ${source === 'model_suggested' ? 0.9 : null})`;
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

const d: Record<string, string> = {};
const f: Record<string, string> = {};
let libTeak: LibraryMade;
let libWhite: LibraryMade;
let libExpired: LibraryMade;
let pro: Awaited<ReturnType<ReturnType<typeof conversationKit>['verifiedPro']>>;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9895');
  await flag('features.studio', true);
  await flag('features.studio_facets', false);
  await h.db.sql`UPDATE settings SET value = value || ${JSON.stringify({
    studio_guest_per_ip_min: 100_000,
    studio_member_per_min: 100_000,
    ideas_search_guest_per_min: 100_000,
    ideas_search_member_per_min: 100_000,
  })}::jsonb WHERE key = 'limits.rate'`;
  pro = await k.verifiedPro('Facet Maker');
  const project = await k.kit.published(pro.token, 5, 'Courtyard home');
  const photos = project.images.map((i) => i.id);
  const files = await h.db.sql<{ id: string; file_id: string }[]>`
    SELECT id, file_id FROM portfolio_images WHERE id = ANY(${photos}::uuid[])`;
  const fileOf = (photo: string) => files.find((r) => r.id === photo)!.file_id;

  d.tagged = await ideaDesign(photos[0]!, 'Quiet living room', 'A calm room.', 'living-rooms', 2);
  f.tagged = fileOf(photos[0]!);
  d.guess = await ideaDesign(photos[1]!, 'Brass guess room', 'Plain walls.', 'living-rooms', 3);
  f.guess = fileOf(photos[1]!);
  d.words = await ideaDesign(
    photos[2]!,
    'Cane chair corner',
    'A cane chair by a window.',
    'pooja-corners',
    4,
  );
  f.words = fileOf(photos[2]!);
  d.hidden = await ideaDesign(photos[3]!, 'Hidden teak room', 'Hidden.', 'living-rooms', 5);
  f.hidden = fileOf(photos[3]!);
  d.blocked = await ideaDesign(photos[4]!, 'Another room', 'Plain.', 'living-rooms', 6);
  f.blocked = fileOf(photos[4]!);
  await h.db.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${d.hidden}`;

  await tag(f.tagged, 'material', 'teak', 'professional');
  await tag(f.tagged, 'colour_family', 'beige', 'confirmed');
  await tag(f.guess, 'material', 'brass', 'model_suggested');
  await tag(f.hidden, 'material', 'granite', 'professional');

  libTeak = await libraryDesign({
    title: 'A library room',
    summary: 'Plaster walls.',
    category: 'living-rooms',
    ago: 1,
    room: 'living',
  });
  await tag(libTeak.file, 'material', 'teak', 'confirmed');
  libWhite = await libraryDesign({
    title: 'A pale bathroom',
    summary: 'Plaster walls.',
    category: 'bathrooms',
    ago: 7,
    room: 'bathroom',
  });
  await h.db.sql`INSERT INTO file_colour_families (file_id, tag_id, share)
                 VALUES (${libWhite.file}, ${await tagId('colour_family', 'white')}, 0.6),
                        (${libWhite.file}, ${await tagId('colour_family', 'black')}, 0.1)`;
  libExpired = await libraryDesign({
    title: 'An expired room',
    summary: 'Plaster walls.',
    category: 'living-rooms',
    ago: 8,
    room: 'living',
  });
  await tag(libExpired.file, 'material', 'terracotta', 'confirmed');
  await h.db
    .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${libExpired.asset}`;
});

afterAll(async () => {
  await flag('features.studio_facets', false);
  await facetSetting({ material_words: false, colour_derived: true });
  await h?.close();
});

describe('features.studio_facets off (the default)', () => {
  it('answers 404 on GET /studio/facets', async () => {
    expect((await request(server()).get(`${STUDIO}/facets`)).status).toBe(404);
  });

  it('material and colour chips only join the text; nothing filters', async () => {
    const res = await find({ chips: [chip('material', 'teak')] });
    // The tagged design has no "teak" in its text, so text matching alone cannot find it.
    expect(idsOf(res.data)).not.toContain(d.tagged);
    const white = await find({ chips: [chip('colour_family', 'white')] });
    expect(idsOf(white.data)).not.toContain(libWhite.design);
  });
});

describe('features.studio_facets on', () => {
  beforeAll(async () => {
    await flag('features.studio_facets', true);
  });
  afterAll(async () => {
    await flag('features.studio_facets', false);
  });

  it('lists only materials and colours with an allowed tag row on an eligible design file', async () => {
    const groups = await facets();
    expect(groups.map((g) => g.kind)).toEqual(['material', 'colour']);
    // brass is a model guess, granite sits on a hidden design, terracotta on an expired one.
    expect(options(groups, 'material')).toEqual(['teak:tagged']);
    // In the vocabulary's order (white before beige).
    expect(options(groups, 'colour')).toEqual(['white:measured', 'beige:tagged']);
  });

  it('a material chip filters idea and library designs by their file; a model guess never filters', async () => {
    expect(idsOf((await find({ chips: [chip('material', 'teak')] })).data)).toEqual(
      [d.tagged!, libTeak.design].sort(),
    );
    expect((await find({ chips: [chip('material', 'brass')] })).data).toEqual([]);
    // OR within a kind, AND across kinds.
    expect(
      idsOf((await find({ chips: [chip('material', 'teak'), chip('material', 'brass')] })).data),
    ).toEqual([d.tagged!, libTeak.design].sort());
    expect(
      idsOf(
        (await find({ chips: [chip('material', 'teak'), chip('colour_family', 'beige')] })).data,
      ),
    ).toEqual([d.tagged]);
  });

  it('scopes options by category; a group with nothing is omitted', async () => {
    const living = await facets('?category=living-rooms');
    expect(options(living, 'material')).toEqual(['teak:tagged']);
    expect(options(living, 'colour')).toEqual(['beige:tagged']);
    const bath = await facets('?category=bathrooms');
    expect(bath.map((g) => g.kind)).toEqual(['colour']);
    expect(options(bath, 'colour')).toEqual(['white:measured']);
    expect(await facets('?category=balconies')).toEqual([]);
    expect((await request(server()).get(`${STUDIO}/facets?category=no-such`)).status).toBe(400);
  });

  it('measured colours list and filter only with colour_derived on and at or above the floor', async () => {
    expect(idsOf((await find({ chips: [chip('colour_family', 'white')] })).data)).toEqual([
      libWhite.design,
    ]);
    // black is measured at 0.1, below the 0.25 floor.
    expect((await find({ chips: [chip('colour_family', 'black')] })).data).toEqual([]);
    expect(options(await facets(), 'colour')).not.toContain('black:measured');
    await facetSetting({ colour_derived: false });
    try {
      expect(options(await facets(), 'colour')).toEqual(['beige:tagged']);
      expect((await find({ chips: [chip('colour_family', 'white')] })).data).toEqual([]);
    } finally {
      await facetSetting({ colour_derived: true });
    }
  });

  it('the word list stays off: a description word never matches until material_words is on', async () => {
    expect((await find({ chips: [chip('material', 'cane')] })).data).toEqual([]);
    expect(options(await facets(), 'material')).not.toContain('cane:mentioned');
    await facetSetting({ material_words: true });
    try {
      expect(idsOf((await find({ chips: [chip('material', 'cane')] })).data)).toEqual([d.words]);
      // "Brass guess room" names brass in its title: a mention, labelled as one.
      expect(options(await facets(), 'material').sort()).toEqual([
        'brass:mentioned',
        'cane:mentioned',
        'teak:tagged',
      ]);
    } finally {
      await facetSetting({ material_words: false });
    }
  });

  it('never widens eligibility: hidden, blocked and expired designs stay out', async () => {
    expect((await find({ chips: [chip('material', 'granite')] })).data).toEqual([]);
    expect((await find({ chips: [chip('material', 'terracotta')] })).data).toEqual([]);
    const viewer = await k.homeowner('Facet Blocker', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${viewer.userId}, ${pro.userId})`;
    expect(idsOf((await find({ chips: [chip('material', 'teak')] }, viewer.token)).data)).toEqual([
      libTeak.design,
    ]);
    expect(options(await facets('', viewer.token), 'colour')).toEqual(['white:measured']);
  });
});
