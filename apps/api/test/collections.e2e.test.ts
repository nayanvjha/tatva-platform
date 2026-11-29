import { randomUUID } from 'node:crypto';
import {
  CollectionDetailResponse,
  CollectionItemDetail,
  CollectionItemsResponse,
  CollectionListResponse,
  TaxonomyNodeTree,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-05: the public collections reads on the real AppModule and a migrated database: the node tree
 * and retired replacements, list, detail, items with every filter and sort, cursor stability across
 * pages, a cursor from other filters refused, spec states (AI-read values hidden), similar by
 * facets, the licence guard, expiry hiding, and the feature switch.
 */
let h: Harness;
const server = () => h.app.getHttpServer();
let staffId: string;
const designs: string[] = [];
const items: string[] = [];
let licenceSource: string;

const setOn = (on: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled: on })}::jsonb WHERE key = 'features.design_collections'`;
const live = (kind: string, slug: string) =>
  h.db.sql`UPDATE taxonomy_nodes SET status = 'live' WHERE kind = ${kind} AND slug = ${slug}`;
const nodeId = async (kind: string, slug: string, parent?: string) =>
  (
    await h.db.sql<{ id: string }[]>`
      SELECT n.id FROM taxonomy_nodes n LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
       WHERE n.kind = ${kind} AND n.slug = ${slug} AND coalesce(p.slug, '') = ${parent ?? ''}`
  )[0]!.id;

async function licence(display = true): Promise<string> {
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text, starts_at, review_due_at)
    VALUES (${licenceSource}, 'tatva-assignment', 'Tatva Environment', ${display}, true, false, true,
            'Tatva Environment', now() - interval '1 day', now() + interval '180 days')
    RETURNING id`;
  return l!.id;
}

/** A published Tatva-owned library design; `minutesAgo` sets its publish time (for Newest). */
async function libraryDesign(title: string, minutesAgo: number, lic?: string) {
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${f}/original.jpg`}, 'image/jpeg', 1000,
            2400, 1600, 'clean', 'approved', true, now(), 'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
            ${JSON.stringify({ display: `files/${f}/display.jpg` })}::jsonb)`;
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), ${title},
            '{"label":"tatva_editorial"}'::jsonb, 'published', ${at})
    RETURNING id`;
  const [a] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist,
                                studio_design_id, published_at)
    VALUES ('published', ${licenceSource}, ${lic ?? (await licence())}, ${f}, ${title},
            (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), '{}'::jsonb, ${d!.id}, ${at})
    RETURNING id`;
  return { design: d!.id, asset: a!.id, file: f };
}

let collectionId: string;
let pinnedItem: string;
let specItem: string;
let expiring: { asset: string; item: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  await setOn(true);
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('curator@example.test', 'Curator', 'ops') RETURNING id`;
  staffId = s!.id;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial') RETURNING id`;
  licenceSource = src!.id;
  for (const [k, sl] of [
    ['rooms', 'kitchen'],
    ['styles', 'japandi'],
    ['styles', 'boho'],
    ['colours', 'greens'],
    ['materials', 'marble'],
  ] as const)
    await live(k, sl);
  await h.db
    .sql`UPDATE taxonomy_nodes SET status = 'live' WHERE parent_id = ${await nodeId('rooms', 'kitchen')}`;
  const kitchen = await nodeId('rooms', 'kitchen');
  const [c] = await h.db.sql<{ id: string }[]>`
    INSERT INTO collections (slug, title, kind, primary_node_id, status, published_at, created_by_staff_id)
    VALUES ('kitchens', 'Kitchens', 'taxonomy', ${kitchen}, 'live', now(), ${staffId}) RETURNING id`;
  collectionId = c!.id;
  const lShaped = await nodeId('rooms', 'l-shaped', 'kitchen');
  const island = await nodeId('rooms', 'island', 'kitchen');
  const japandi = await nodeId('styles', 'japandi');
  const marble = await nodeId('materials', 'marble');
  const greensTag = (
    await h.db.sql<{ tag_id: string }[]>`
    SELECT tag_id FROM taxonomy_nodes WHERE kind = 'colours' AND slug = 'greens'`
  )[0]!.tag_id;
  for (let i = 0; i < 25; i++) {
    const d = await libraryDesign(`Kitchen design number ${i + 1}`, i * 10);
    designs.push(d.design);
    const spec =
      i === 0
        ? {
            layout: { value: 'l-shaped', state: 'staff' },
            countertop: { value: 'Quartz', state: 'stated' },
            backsplash: { value: 'Subway tile', state: 'ai_read' },
            room_size: { value: '12 x 10 ft', state: 'staff', band: 'medium' },
          }
        : {};
    const [it] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, studio_design_id, position, pinned, spec, added_by_staff_id)
      VALUES (${collectionId}, ${d.design}, ${i}, ${i === 7}, ${JSON.stringify(spec)}::jsonb, ${staffId}) RETURNING id`;
    items.push(it!.id);
    await h.db
      .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${it!.id}, ${kitchen})`;
    if (i % 2 === 0)
      await h.db
        .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${it!.id}, ${lShaped})`;
    else
      await h.db
        .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${it!.id}, ${island})`;
    if (i < 5)
      await h.db
        .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${it!.id}, ${japandi})`;
    if (i === 3)
      await h.db
        .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${it!.id}, ${marble})`;
    // Colour through the bridge (J-38's families), not an explicit node row.
    if (i >= 20)
      await h.db
        .sql`INSERT INTO file_colour_families (file_id, tag_id, share) VALUES (${d.file}, ${greensTag}, 0.4)`;
    if (i === 24) expiring = { asset: d.asset, item: it!.id };
  }
  pinnedItem = items[7]!;
  specItem = items[0]!;
});
afterAll(async () => {
  await h?.close();
});

const get = (path: string) => request(server()).get(`/api/v1${path}`);

describe('switch', () => {
  it('answers 404 FEATURE_OFF on every read while off', async () => {
    await setOn(false);
    for (const p of [
      '/taxonomy/nodes',
      '/collections',
      '/collections/kitchens',
      '/collections/kitchens/items',
      `/collections/items/${randomUUID()}`,
    ])
      await get(p)
        .expect(404)
        .expect((r) => expect(r.body.error.code).toBe('FEATURE_OFF'));
    await setOn(true);
  });
});

describe('taxonomy', () => {
  it('shows live nodes as a tree and retired paths with their replacement', async () => {
    const [old] = await h.db.sql<{ id: string }[]>`
      INSERT INTO taxonomy_nodes (kind, slug, title, status, replacement_id)
      VALUES ('rooms', 'cooking-space', 'Cooking space', 'retired', ${await nodeId('rooms', 'kitchen')}) RETURNING id`;
    const tree = TaxonomyNodeTree.parse((await get('/taxonomy/nodes?kind=rooms').expect(200)).body);
    expect(tree.data.map((n) => n.path)).toEqual(['rooms/kitchen']);
    expect(tree.data[0]!.children.map((c) => c.slug)).toEqual([
      'l-shaped',
      'u-shaped',
      'parallel',
      'island',
      'open',
      'straight',
    ]);
    expect(tree.retired).toContainEqual({
      path: 'rooms/cooking-space',
      replacement_path: 'rooms/kitchen',
    });
    const res = await get('/collections?node=rooms/cooking-space').expect(404);
    expect(res.body.error).toMatchObject({
      code: 'TAXONOMY_NODE_NOT_FOUND',
      details: { replacement: 'rooms/kitchen' },
    });
    expect(old!.id).toBeTruthy();
    // A draft node is not public.
    await get('/collections?node=rooms/bathroom').expect(404);
  });
});

describe('list and detail', () => {
  it('lists live collections with a real item count, filtered by node', async () => {
    const list = CollectionListResponse.parse(
      (await get('/collections?node=rooms/kitchen').expect(200)).body,
    );
    expect(list.data.map((c) => [c.slug, c.item_count, c.node_path])).toEqual([
      ['kitchens', 25, 'rooms/kitchen'],
    ]);
    const none = CollectionListResponse.parse(
      (await get('/collections?node=styles/japandi').expect(200)).body,
    );
    expect(none.data).toEqual([]);
  });

  it('detail carries the first page and facet counts; zero options are absent', async () => {
    const d = CollectionDetailResponse.parse(
      (await get('/collections/kitchens?limit=5').expect(200)).body,
    );
    expect(d.collection.title).toBe('Kitchens');
    expect(d.items.data).toHaveLength(5);
    // Recommended: the pinned item first, then the editor's order.
    expect(d.items.data[0]!.id).toBe(pinnedItem);
    expect(d.items.data.slice(1).map((x) => x.id)).toEqual(items.slice(0, 4));
    expect(d.items.facets.nodes.map((o) => [o.slug, o.count])).toEqual([
      ['l-shaped', 13],
      ['island', 12],
    ]);
    expect(d.items.facets.style).toEqual([{ slug: 'japandi', title: 'Japandi', count: 5 }]);
    expect(d.items.facets.colour).toEqual([{ slug: 'greens', title: 'Greens', count: 5 }]);
    expect(d.items.facets.material).toEqual([{ slug: 'marble', title: 'Marble', count: 1 }]);
    expect(d.items.data[0]!.credit).toBe('Photo: Tatva Environment');
    await get('/collections/no-such-collection')
      .expect(404)
      .expect((r) => expect(r.body.error.code).toBe('COLLECTION_NOT_FOUND'));
  });
});

describe('items: filters, sorts, cursor', () => {
  const ids = async (q: string) =>
    CollectionItemsResponse.parse(
      (await get(`/collections/kitchens/items?limit=48&${q}`).expect(200)).body,
    ).data.map((x) => x.id);

  it('filters by child node, style, colour (bridge), material, room size, source and AI', async () => {
    expect((await ids('node=l-shaped')).sort()).toEqual(items.filter((_, i) => i % 2 === 0).sort());
    expect((await ids('style=japandi')).sort()).toEqual(items.slice(0, 5).sort());
    expect((await ids('colour=greens')).sort()).toEqual(items.slice(20).sort());
    expect(await ids('material=marble')).toEqual([items[3]]);
    expect(await ids('room_size=medium')).toEqual([items[0]]);
    expect(await ids('style=japandi&node=island')).toEqual([items[1], items[3]]);
    expect(await ids('real_projects_only=true')).toEqual([]);
    expect(await ids('hide_ai=true')).toHaveLength(25);
    // A draft node or an unknown slug filters to nothing.
    expect(await ids('style=boho')).toEqual([]);
    await get('/collections/kitchens/items?sort=price').expect(400);
  });

  it('sorts by newest and by real saves in 30 days', async () => {
    const newest = await ids('sort=newest');
    expect(newest.slice(0, 3)).toEqual(items.slice(0, 3));
    const [u1] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919776012001') RETURNING id`;
    const [u2] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919776012002') RETURNING id`;
    for (const u of [u1!.id, u2!.id]) {
      const [b] = await h.db.sql<
        { id: string }[]
      >`INSERT INTO boards (owner_user_id, name) VALUES (${u}, 'Saves') RETURNING id`;
      await h.db.sql`
        INSERT INTO board_items (board_id, kind, studio_design_id, added_by_user_id)
        VALUES (${b!.id}, 'library_design', ${designs[12]!}, ${u})`;
    }
    const saved = await ids('sort=most_saved');
    expect(saved[0]).toBe(items[12]);
  });

  it('pages with a stable cursor: no repeat and no gap across pages', async () => {
    for (const sort of ['recommended', 'newest', 'most_saved']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const q: string = `sort=${sort}&limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page = CollectionItemsResponse.parse(
          (await get(`/collections/kitchens/items?${q}`).expect(200)).body,
        );
        seen.push(...page.data.map((x) => x.id));
        cursor = page.next_cursor;
      } while (cursor);
      expect(seen).toHaveLength(25);
      expect(new Set(seen).size).toBe(25);
    }
  });

  it('refuses a cursor from another filter set or sort', async () => {
    const page = CollectionItemsResponse.parse(
      (await get('/collections/kitchens/items?limit=5&sort=newest').expect(200)).body,
    );
    const c = encodeURIComponent(page.next_cursor!);
    await get(`/collections/kitchens/items?limit=5&sort=newest&style=japandi&cursor=${c}`)
      .expect(400)
      .expect((r) => expect(r.body.error.code).toBe('INVALID_CURSOR'));
    await get(`/collections/kitchens/items?limit=5&sort=recommended&cursor=${c}`).expect(400);
  });
});

describe('item detail', () => {
  it('shows stated and staff spec values with labels, hides AI-read values, and lists similar items', async () => {
    const d = CollectionItemDetail.parse(
      (await get(`/collections/items/${specItem}`).expect(200)).body,
    );
    expect(d.spec).toEqual([
      { key: 'layout', label: 'Layout', value: 'l-shaped', state: 'staff' },
      { key: 'room_size', label: 'Room size', value: '12 x 10 ft', state: 'staff' },
      { key: 'countertop', label: 'Countertop', value: 'Quartz', state: 'stated' },
    ]);
    expect(JSON.stringify(d)).not.toContain('Subway tile');
    expect(d.label).toBe('Photo: Tatva Environment');
    expect(d.nodes.map((n) => n.path)).toEqual(
      expect.arrayContaining(['rooms/kitchen', 'rooms/kitchen/l-shaped', 'styles/japandi']),
    );
    expect(d.similar.length).toBeGreaterThan(0);
    expect(d.similar.map((s) => s.design_id)).not.toContain(d.item.design_id);
    await get(`/collections/items/${randomUUID()}`).expect(404);
    await get('/collections/items/not-a-uuid').expect(404);
  });
});

describe('rights', () => {
  it('a licence without display is refused at write (LICENCE_NOT_DISPLAYABLE) and never read', async () => {
    const d = await libraryDesign('Not for display', 1, await licence(false));
    await expect(
      h.db
        .sql`INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
               VALUES (${collectionId}, ${d.design}, 99, ${staffId})`,
    ).rejects.toThrow(/LICENCE_NOT_DISPLAYABLE/);
  });

  it('an expired asset leaves every read at once, and its row is kept', async () => {
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${expiring.asset}`;
    const all = CollectionItemsResponse.parse(
      (await get('/collections/kitchens/items?limit=48').expect(200)).body,
    );
    expect(all.data.map((x) => x.id)).not.toContain(expiring.item);
    await get(`/collections/items/${expiring.item}`).expect(404);
    const list = CollectionListResponse.parse((await get('/collections').expect(200)).body);
    expect(list.data[0]!.item_count).toBe(24);
  });

  it('G-07 gap: an item whose picture has no display variant yet is left out of every read until it is ready', async () => {
    const d = await libraryDesign('Picture still processing', 2);
    const [it] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
      VALUES (${collectionId}, ${d.design}, 98, ${staffId}) RETURNING id`;
    await h.db.sql`UPDATE files SET variants = '{}'::jsonb WHERE id = ${d.file}`;
    const ids = async () =>
      CollectionItemsResponse.parse(
        (await get('/collections/kitchens/items?limit=48').expect(200)).body,
      ).data.map((x) => x.id);
    const count = async () =>
      CollectionListResponse.parse((await get('/collections').expect(200)).body).data[0]!
        .item_count;
    expect(await ids()).not.toContain(it!.id);
    await get(`/collections/items/${it!.id}`).expect(404);
    expect(await count()).toBe(24);
    // A thumbnail alone is not enough: the card draws `display`.
    await h.db
      .sql`UPDATE files SET variants = ${JSON.stringify({ thumb: `files/${d.file}/thumb.jpg` })}::jsonb WHERE id = ${d.file}`;
    expect(await ids()).not.toContain(it!.id);
    // Once J-12 has made the display variant it shows with no staff step.
    await h.db
      .sql`UPDATE files SET variants = ${JSON.stringify({ display: `files/${d.file}/display.jpg` })}::jsonb WHERE id = ${d.file}`;
    expect(await ids()).toContain(it!.id);
    await get(`/collections/items/${it!.id}`).expect(200);
    expect(await count()).toBe(25);
    // Leave the collection as the later cases expect it.
    await h.db.sql`DELETE FROM collection_items WHERE id = ${it!.id}`;
  });
});

describe('G-07: home, numbered pages, views, save, sitemaps', () => {
  it('numbered pages: page 2 differs from page 1; past the last page is 404', async () => {
    const p1 = CollectionItemsResponse.parse(
      (await get('/collections/kitchens/items?limit=10&page=1').expect(200)).body,
    );
    const p2 = CollectionItemsResponse.parse(
      (await get('/collections/kitchens/items?limit=10&page=2').expect(200)).body,
    );
    expect(p1.page_count).toBe(3);
    expect(p1.data.map((x) => x.id).filter((id) => p2.data.some((y) => y.id === id))).toEqual([]);
    await get('/collections/kitchens/items?limit=10&page=9').expect(404);
    expect(p1.data[0]!.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it('cards carry the room size with its label and the style chip, never a price', async () => {
    await live('styles', 'japandi');
    const page = CollectionItemsResponse.parse(
      (await get('/collections/kitchens/items?limit=48').expect(200)).body,
    );
    const first = page.data.find((x) => x.id === specItem)!;
    expect(first.chips).toEqual(['12 x 10 ft · Estimated', 'Japandi']);
    expect(JSON.stringify(page)).not.toMatch(/price|₹|rating/i);
  });

  it('home: only sections that meet their minimum; Recently added from live items; no Featured', async () => {
    const home = (await get('/collections/home').expect(200)).body as {
      sections: { key: string; items: unknown[]; tiles: unknown[] }[];
    };
    const keys = home.sections.map((s) => s.key);
    expect(keys).toContain('recent');
    expect(keys).not.toContain('featured');
    expect(keys).not.toContain('trending');
    // Styles needs 6 live style nodes with items; only Japandi has items, so it is absent.
    expect(keys).not.toContain('styles');
  });

  it('views: one per visitor per day; a member counts by id; unknown item 404', async () => {
    const id = items[2]!;
    const session = 'abcdefghijklmnop1234';
    await request(server())
      .post(`/api/v1/collections/items/${id}/views`)
      .send({ session_id: session })
      .expect(204);
    await request(server())
      .post(`/api/v1/collections/items/${id}/views`)
      .send({ session_id: session })
      .expect(204);
    const [n] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM design_views WHERE design_id = ${designs[2]!}`;
    expect(n!.n).toBe(1);
    const [row] = await h.db.sql<
      { viewer_key: string }[]
    >`SELECT viewer_key FROM design_views WHERE design_id = ${designs[2]!}`;
    expect(row!.viewer_key).toMatch(/^a:[0-9a-f]{64}$/);
    expect(row!.viewer_key).not.toContain(session);
    await request(server())
      .post(`/api/v1/collections/items/${randomUUID()}/views`)
      .send({})
      .expect(404);
  });

  it('save: signed out 401; to a new board; idempotent retry; to the latest board by default', async () => {
    const id = items[3]!;
    await request(server()).post(`/api/v1/collections/items/${id}/save`).send({}).expect(401);
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
    const member = await memberFactory(h, '97106')('Saving Member', 'homeowner');
    const key = randomUUID();
    const first = await request(server())
      .post(`/api/v1/collections/items/${id}/save`)
      .set(bearer(member.token))
      .set('Idempotency-Key', key)
      .send({ new_board_name: 'Kitchen ideas' });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.already_present).toBe(false);
    const again = await request(server())
      .post(`/api/v1/collections/items/${id}/save`)
      .set(bearer(member.token))
      .set('Idempotency-Key', key)
      .send({ new_board_name: 'Kitchen ideas' });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.board_id).toBe(first.body.board_id);
    const [boards] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM boards WHERE owner_user_id = ${member.userId}`;
    expect(boards!.n).toBe(1);
    const other = await request(server())
      .post(`/api/v1/collections/items/${items[4]!}/save`)
      .set(bearer(member.token))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    expect(other.body.board_id).toBe(first.body.board_id);
  });

  it('sitemaps: collections and designs list only what may be shown, with real lastmod', async () => {
    await h.db.sql`UPDATE settings SET value = '2'::jsonb WHERE key = 'collections.min_live_items'`;
    const col = (await get('/seo/sitemap/collections').expect(200)).body as {
      entries: { path: string; lastmod: string }[];
    };
    const paths = col.entries.map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/collections',
        '/collections/rooms',
        '/collections/rooms/kitchen',
        '/collections/rooms/kitchen/l-shaped',
      ]),
    );
    expect(paths).not.toContain('/collections/rooms/bathroom');
    const des = (await get('/seo/sitemap/designs').expect(200)).body as {
      entries: { path: string }[];
    };
    expect(des.entries.length).toBe(24);
    expect(des.entries.every((e) => /^\/designs\/[0-9a-f-]{36}\/[a-z0-9-]+$/.test(e.path))).toBe(
      true,
    );
    await setOn(false);
    expect(
      ((await get('/seo/sitemap/designs').expect(200)).body as { entries: unknown[] }).entries,
    ).toEqual([]);
    await setOn(true);
  });
});
