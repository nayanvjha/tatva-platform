import { randomUUID } from 'node:crypto';
import {
  AdminCollection,
  AdminCollectionDetail,
  AdminCollectionList,
  AdminTaxonomyNode,
  AdminTaxonomyNodeList,
  CollectionItemsResponse,
  ExpiryList,
  IngestionOverview,
  SpecFieldList,
  TaggingQueue,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * G-06: the staff Collections workspace on the real AppModule. Each route's happy path, support
 * refused on writes, a write without a reason refused, the licence guard, the thin-page rule on
 * publish and on node go-live, retire with and without a replacement, the reorder conflict, the
 * tagging queue confirming an AI-read value, the expiry view, the ingestion view, audit rows with
 * the reason, and the switch.
 */
let h: Harness;
let ops: string;
let support: string;
let opsId: string;
let licenceSource: string;

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
function call(
  cookie: string,
  method: Method,
  path: string,
  reason: string | null = 'Curating the launch set',
) {
  const agent = request(h.app.getHttpServer());
  let r = agent[method](`/api/v1/admin${path}`).set('Cookie', cookie).set('Origin', ADMIN_ORIGIN);
  if (reason) r = r.set('X-Action-Reason', encodeURIComponent(reason));
  return r;
}

async function libraryDesign(title: string, display = true) {
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text, starts_at, review_due_at)
    VALUES (${licenceSource}, 'tatva-assignment', 'Tatva Environment', ${display}, true, false, true, 'Tatva Environment',
            now() - interval '1 day', now() + interval '180 days') RETURNING id`;
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${f}/o.jpg`}, 'image/jpeg', 1, 2000, 1500, 'clean',
            'approved', true, now(), 'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
            ${JSON.stringify({ display: `files/${f}/display.jpg` })}::jsonb)`;
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'pooja-corners'), ${title},
            '{"label":"tatva_editorial"}'::jsonb, 'published', now()) RETURNING id`;
  const [a] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist, studio_design_id, published_at)
    VALUES ('published', ${licenceSource}, ${l!.id}, ${f}, ${title}, (SELECT id FROM studio_categories WHERE slug = 'pooja-corners'),
            '{}'::jsonb, ${d!.id}, now()) RETURNING id`;
  return { design: d!.id, asset: a!.id };
}

const setting = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const auditFor = (action: string, entity: string) =>
  h.db.sql<{ actor_id: string; reason: string }[]>`
    SELECT actor_id, reason FROM audit_log WHERE action = ${action} AND entity_id = ${entity} ORDER BY id`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  await setting('features.design_collections_admin', { enabled: true });
  await setting('features.design_collections', { enabled: true });
  await setting('collections.min_live_items', 2);
  ops = await staffSession(h, 'collections-ops@tatva.test', 'ops');
  support = await staffSession(h, 'collections-support@tatva.test', 'support');
  opsId = (
    await h.db.sql<
      { id: string }[]
    >`SELECT id FROM staff WHERE email = 'collections-ops@tatva.test'`
  )[0]!.id;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial (admin test)') RETURNING id`;
  licenceSource = src!.id;
});
afterAll(async () => {
  await h?.close();
});

describe('switch and roles', () => {
  it('answers 404 FEATURE_OFF while off; support reads but cannot write; a write needs a reason', async () => {
    await setting('features.design_collections_admin', { enabled: false });
    await call(ops, 'get', '/collections')
      .expect(404)
      .expect((r) => expect(r.body.error.code).toBe('FEATURE_OFF'));
    await setting('features.design_collections_admin', { enabled: true });
    AdminCollectionList.parse((await call(support, 'get', '/collections').expect(200)).body);
    await call(support, 'post', '/collections')
      .send({ slug: 'no', title: 'Not allowed' })
      .expect(403);
    await call(ops, 'post', '/collections', null)
      .send({ slug: 'no-reason', title: 'No reason' })
      .expect(400);
    expect(await h.db.sql`SELECT 1 FROM collections WHERE slug = 'no-reason'`).toHaveLength(0);
  });
});

describe('taxonomy', () => {
  let nodeId: string;
  it('creates a draft child node, edits spec fields, and refuses going live below the thin-page rule', async () => {
    const tree = AdminTaxonomyNodeList.parse(
      (await call(ops, 'get', '/taxonomy/nodes').expect(200)).body,
    );
    const pooja = tree.data.find((n) => n.path === 'modular/pooja-room')!;
    expect(pooja.status).toBe('draft');
    expect(pooja.spec_field_count).toBe(5);
    const created = AdminTaxonomyNode.parse(
      (
        await call(ops, 'post', '/taxonomy/nodes')
          .send({
            kind: 'modular',
            slug: 'wall-mounted',
            title: 'Wall mounted',
            parent_id: pooja.id,
          })
          .expect(201)
      ).body,
    );
    nodeId = created.id;
    expect(created.path).toBe('modular/pooja-room/wall-mounted');
    expect(await auditFor('taxonomy.node.create', nodeId)).toEqual([
      { actor_id: opsId, reason: 'Curating the launch set' },
    ]);
    const fields = SpecFieldList.parse(
      (
        await call(ops, 'put', `/taxonomy/nodes/${nodeId}/spec-fields`)
          .send({ data: [{ key: 'material', label: 'Material', type: 'text', options: [] }] })
          .expect(200)
      ).body,
    );
    expect(fields.data.map((f) => f.key)).toEqual(['material']);
    const thin = await call(ops, 'patch', `/taxonomy/nodes/${nodeId}`)
      .send({ status: 'live' })
      .expect(422);
    expect(thin.body.error).toMatchObject({
      code: 'COLLECTION_THIN',
      details: { min_live_items: 2, live_items: 0 },
    });
    // Two staff writes from a second-level node are refused (the tree is two levels deep).
    await call(ops, 'post', '/taxonomy/nodes')
      .send({ kind: 'modular', slug: 'deep', title: 'Deep', parent_id: nodeId })
      .expect(400);
  });

  it('retire: refused with filed items and no replacement, accepted with one (items move)', async () => {
    const tree = AdminTaxonomyNodeList.parse(
      (await call(ops, 'get', '/taxonomy/nodes').expect(200)).body,
    );
    const pooja = tree.data.find((n) => n.path === 'modular/pooja-room')!;
    const [c] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, created_by_staff_id) VALUES ('retire-test', 'Retire test', ${opsId}) RETURNING id`;
    const d = await libraryDesign('A brass pooja unit');
    const [i] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
      VALUES (${c!.id}, ${d.design}, 0, ${opsId}) RETURNING id`;
    await h.db
      .sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${i!.id}, ${nodeId})`;
    await call(ops, 'patch', `/taxonomy/nodes/${nodeId}`)
      .send({ status: 'retired' })
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('TAXONOMY_IN_USE'));
    // The replacement must be live (set here directly; the go-live rule is tested above).
    await h.db.sql`UPDATE taxonomy_nodes SET status = 'live' WHERE id = ${pooja.id}`;
    const retired = AdminTaxonomyNode.parse(
      (
        await call(ops, 'patch', `/taxonomy/nodes/${nodeId}`)
          .send({ status: 'retired', replacement_id: pooja.id })
          .expect(200)
      ).body,
    );
    expect(retired).toMatchObject({ status: 'retired', replacement_id: pooja.id, filed_items: 0 });
    expect(
      (
        await h.db
          .sql`SELECT 1 FROM collection_item_nodes WHERE item_id = ${i!.id} AND node_id = ${pooja.id}`
      ).length,
    ).toBe(1);
    expect(await auditFor('taxonomy.node.retire', nodeId)).toHaveLength(1);
  });
});

describe('collection builder', () => {
  let id: string;
  let items: string[] = [];
  it('creates, adds items (licence guard), orders, pins, and publishes only above the thin-page rule', async () => {
    const created = AdminCollection.parse(
      (
        await call(ops, 'post', '/collections')
          .send({
            slug: 'pooja-corners-small-flats',
            title: 'Pooja corners for small flats',
            kind: 'editorial',
          })
          .expect(201)
      ).body,
    );
    id = created.id;
    expect(created.status).toBe('draft');
    const a = await libraryDesign('A teak pooja corner');
    const b = await libraryDesign('A marble pooja niche');
    const hidden = await libraryDesign('Not for display', false);
    const refused = await call(ops, 'post', `/collections/${id}/items`)
      .send({ studio_design_id: hidden.design })
      .expect(422);
    expect(refused.body.error.code).toBe('LICENCE_NOT_DISPLAYABLE');
    // One item: publish is refused (thin-page rule, 2 here).
    AdminCollectionDetail.parse(
      (
        await call(ops, 'post', `/collections/${id}/items`)
          .send({ studio_design_id: a.design })
          .expect(201)
      ).body,
    );
    const thin = await call(ops, 'post', `/collections/${id}/publish`).expect(422);
    expect(thin.body.error).toMatchObject({
      code: 'COLLECTION_THIN',
      details: { min_live_items: 2, visible_items: 1 },
    });
    const detail = AdminCollectionDetail.parse(
      (
        await call(ops, 'post', `/collections/${id}/items`)
          .send({ library_asset_id: b.asset, pinned: true })
          .expect(201)
      ).body,
    );
    items = detail.items.map((x) => x.id);
    await call(ops, 'post', `/collections/${id}/items`)
      .send({ studio_design_id: a.design })
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('COLLECTION_ITEM_EXISTS'));
    const published = AdminCollection.parse(
      (await call(ops, 'post', `/collections/${id}/publish`).expect(200)).body,
    );
    expect(published.status).toBe('live');
    expect(await auditFor('collections.publish', id)).toEqual([
      { actor_id: opsId, reason: 'Curating the launch set' },
    ]);
    // The public read shows it, pinned first.
    const pub = CollectionItemsResponse.parse(
      (
        await request(h.app.getHttpServer())
          .get('/api/v1/collections/pooja-corners-small-flats/items')
          .expect(200)
      ).body,
    );
    expect(pub.data[0]!.id).toBe(items[1]);
  });

  it('reorders with a version check: a stale order answers 409 with the current order', async () => {
    const reversed = [...items].reverse();
    const ok = AdminCollectionDetail.parse(
      (
        await call(ops, 'post', `/collections/${id}/items/reorder`)
          .send({ item_ids: reversed, expected: items })
          .expect(200)
      ).body,
    );
    expect(ok.items.map((x) => x.id)).toEqual(reversed);
    const stale = await call(ops, 'post', `/collections/${id}/items/reorder`)
      .send({ item_ids: items, expected: items })
      .expect(409);
    expect(stale.body.error).toMatchObject({
      code: 'COLLECTION_STALE',
      details: { current: reversed },
    });
  });

  it('edits with expected_updated_at, schedules, unpublishes, and removes an item, each audited', async () => {
    const before = AdminCollectionDetail.parse(
      (await call(ops, 'get', `/collections/${id}`).expect(200)).body,
    ).collection;
    await call(ops, 'patch', `/collections/${id}`)
      .send({ dek: 'Small rooms, calm corners.', expected_updated_at: before.updated_at })
      .expect(200);
    await call(ops, 'patch', `/collections/${id}`)
      .send({ dek: 'Late', expected_updated_at: before.updated_at })
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('COLLECTION_STALE'));
    await call(ops, 'post', `/collections/${id}/unpublish`).expect(200);
    const scheduled = AdminCollection.parse(
      (
        await call(ops, 'patch', `/collections/${id}`)
          .send({
            status: 'scheduled',
            published_at: new Date(Date.now() + 3_600_000).toISOString(),
          })
          .expect(200)
      ).body,
    );
    expect(scheduled.status).toBe('scheduled');
    await call(ops, 'delete', `/collections/${id}/items/${items[0]}`).expect(200);
    for (const action of [
      'collections.update',
      'collections.unpublish',
      'collections.schedule',
      'collections.item.remove',
    ])
      expect((await auditFor(action, id)).length, action).toBeGreaterThanOrEqual(1);
  });
});

describe('tagging, expiry, ingestion', () => {
  it('lists AI-read values and stores them as staff only when confirmed; suggestions not set up while tagging is off', async () => {
    const [c] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, created_by_staff_id) VALUES ('tagging', 'Tagging', ${opsId}) RETURNING id`;
    const d = await libraryDesign('A kitchen to tag');
    const added = AdminCollectionDetail.parse(
      (
        await call(ops, 'post', `/collections/${c!.id}/items`)
          .send({
            studio_design_id: d.design,
            spec: { countertop: { value: 'Quartz', state: 'ai_read' } },
          })
          .expect(201)
      ).body,
    );
    const item = added.items[0]!.id;
    const q = TaggingQueue.parse((await call(ops, 'get', '/collections/tagging').expect(200)).body);
    expect(q.suggestions).toBe('not_set_up');
    expect(q.data.find((x) => x.item_id === item)?.ai_read_keys).toEqual(['countertop']);
    const confirmed = AdminCollectionDetail.parse(
      (
        await call(ops, 'patch', `/collections/${c!.id}/items/${item}`)
          .send({ spec: { countertop: { value: 'Quartz', state: 'staff' } } })
          .expect(200)
      ).body,
    );
    expect(confirmed.items[0]!.spec.countertop).toEqual({ value: 'Quartz', state: 'staff' });
    const [row] = await h.db.sql<{ after: { confirmed?: string[] } }[]>`
      SELECT after FROM audit_log WHERE action = 'collections.item.confirm' AND entity_id = ${c!.id}`;
    expect(row!.after.confirmed).toEqual(['countertop']);
  });

  it('expiry lists items expiring soon and items already hidden; ingestion lists sources, fixture only', async () => {
    const [c] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, created_by_staff_id)
      VALUES ('expiring', 'Expiring', 'live', now(), ${opsId}) RETURNING id`;
    const soon = await libraryDesign('Ends soon');
    const gone = await libraryDesign('Already hidden');
    for (const d of [soon, gone])
      await h.db
        .sql`INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id) VALUES (${c!.id}, ${d.design}, 0, ${opsId})`;
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() + interval '5 days' WHERE id = ${soon.asset}`;
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${gone.asset}`;
    const ex = ExpiryList.parse(
      (await call(support, 'get', '/collections/expiry').expect(200)).body,
    );
    expect(ex.warning_days).toBe(30);
    const mine = ex.data.filter((x) => x.collection_id === c!.id).map((x) => [x.title, x.state]);
    expect(mine).toEqual(
      expect.arrayContaining([
        ['Ends soon', 'expiring'],
        ['Already hidden', 'hidden'],
      ]),
    );
    const ing = IngestionOverview.parse(
      (await call(support, 'get', '/collections/ingestion').expect(200)).body,
    );
    expect(ing.provider).toBe('fixture_only');
    expect(ing.sources.find((s) => s.id === licenceSource)?.licences).toBeGreaterThan(0);
  });
});
