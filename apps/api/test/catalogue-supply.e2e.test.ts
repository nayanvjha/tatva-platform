import {
  AdminCatalogueMaker,
  AdminCatalogueProduct,
  AdminCatalogueProductDetail,
  AdminCatalogueProductList,
  AdminCatalogueSource,
  AdminCatalogueSourceList,
  AdminCatalogueSupplier,
  CatalogueProductList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * EC-004 (TATVA-DOCS/36 Prompt 004; D-EC-05, D-EC-06): supplier onboarding and verification,
 * brands, sources with written-permission records, product entry into review, approval only with a
 * permission on file, member visibility, correction with versions, rejection, duplicates and merge,
 * staff prices and availability, images under the permission, history and audit rows. Every name
 * is a TEST FIXTURE; no real supplier, product or price.
 */

let h: Harness;
let ops: string;
let support: string;
const server = () => h.app.getHttpServer();
const REASON = 'EC-004 catalogue supply e2e';
const A = '/api/v1/admin/studio/catalogue';

const send = (
  method: 'post' | 'patch' | 'put' | 'delete',
  path: string,
  body?: object,
  who = ops,
) => {
  const agent = request(server());
  const r = agent[method](`${A}${path}`)
    .set('Cookie', who)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON));
  return body ? r.send(body) : r;
};
const read = (path: string, who = ops) => request(server()).get(`${A}${path}`).set('Cookie', who);
const memberList = async (q = '') =>
  CatalogueProductList.parse(
    (await request(server()).get(`/api/v1/catalogue/products${q}`).expect(200)).body,
  );
const actionsOf = async (entityId: string) =>
  (
    await h.db.sql<{ action: string; reason: string | null }[]>`
      SELECT action, reason FROM audit_log WHERE entity_id = ${entityId} ORDER BY created_at`
  ).map((r) => r.action);

let supplierId: string;
let makerId: string;
let sourceId: string;
let productId: string;

const variant = (code: string, extra: object = {}) => ({
  code,
  label: `TEST FIXTURE ${code}`,
  width_mm: 1620,
  depth_mm: 2100,
  height_mm: 900,
  front_access: 'none',
  size_provenance: 'manufacturer_confirmed',
  size_evidence_ref: 'TEST FIXTURE spec sheet',
  ...extra,
});

const permission = {
  granted_by_name: 'TEST FIXTURE owner',
  granted_by_role: 'Proprietor',
  granted_on: '2026-11-01',
  evidence_ref: 'TEST FIXTURE signed letter, staff drive',
  allow_display: true,
  allow_download: false,
  allow_transform: false,
  allow_commercial: true,
  allow_ai_training: false,
  removal_terms: 'Remove within 7 days of a written request.',
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  ops = await staffSession(h, 'ec004-ops@tatva.test', 'ops');
  support = await staffSession(h, 'ec004-support@tatva.test', 'support');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_catalogue'`;
});

afterAll(async () => {
  await h?.close();
});

describe('supplier onboarding (D-EC-06, EC-A-06)', () => {
  it('creates a supplier in onboarding, refuses a taken slug and support staff', async () => {
    const body = {
      slug: 'test-fixture-woodworks',
      name: 'TEST FIXTURE Woodworks',
      city: 'gurugram',
      contact_name: 'Fixture Person',
      contact_phone: '+919000000001',
    };
    const s = AdminCatalogueSupplier.parse(
      (await send('post', '/suppliers', body).expect(201)).body,
    );
    expect(s).toMatchObject({ status: 'onboarding', verified_at: null, source_count: 0 });
    supplierId = s.id;
    const again = await send('post', '/suppliers', body).expect(409);
    expect(errorOf(again.body).code).toBe('CATALOGUE_SLUG_TAKEN');
    await send('post', '/suppliers', { ...body, slug: 'other-slug' }, support).expect(403);
    const bad = await send('post', '/suppliers', { ...body, slug: 'x2', contact_phone: '98' });
    expect(bad.status).toBe(400);
  });

  it('verifies a supplier when staff list it, stamping who and when once', async () => {
    const s = AdminCatalogueSupplier.parse(
      (await send('patch', `/suppliers/${supplierId}`, { status: 'active' }).expect(200)).body,
    );
    expect(s.status).toBe('active');
    expect(s.verified_at).not.toBeNull();
    const [row] = await h.db.sql<{ verified_by_staff: string | null }[]>`
      SELECT verified_by_staff FROM catalogue_suppliers WHERE id = ${supplierId}`;
    expect(row!.verified_by_staff).not.toBeNull();
    await send('patch', `/suppliers/${supplierId}`, { notes: 'TEST FIXTURE note' }).expect(200);
    expect(await actionsOf(supplierId)).toEqual([
      'catalogue.supplier_create',
      'catalogue.supplier_verify',
      'catalogue.supplier_update',
    ]);
    // The audit row never carries the contact details.
    const [a] = await h.db.sql<{ after: unknown }[]>`
      SELECT after FROM audit_log WHERE entity_id = ${supplierId} ORDER BY created_at LIMIT 1`;
    expect(JSON.stringify(a!.after)).not.toContain('+9190');
  });
});

describe('brands and sources (D-EC-05)', () => {
  it('creates and edits a brand; the demo brand is fixed', async () => {
    const m = AdminCatalogueMaker.parse(
      (
        await send('post', '/makers', {
          slug: 'test-fixture-beds',
          name: 'TEST FIXTURE Beds',
        }).expect(201)
      ).body,
    );
    makerId = m.id;
    await send('patch', `/makers/${makerId}`, { name: 'TEST FIXTURE Beds Co' }).expect(200);
    expect(await actionsOf(makerId)).toEqual(['catalogue.maker_create', 'catalogue.maker_update']);
    const [demo] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'`;
    await send('patch', `/makers/${demo!.id}`, { status: 'paused' }).expect(409);
  });

  it('creates a supplier sheet source with no permission on file, never a social site', async () => {
    const src = AdminCatalogueSource.parse(
      (
        await send('post', '/sources', {
          kind: 'supplier_sheet',
          name: 'TEST FIXTURE Woodworks price sheet',
          supplier_id: supplierId,
        }).expect(201)
      ).body,
    );
    expect(src).toMatchObject({
      permission_on_file: false,
      permissions: [],
      kind: 'supplier_sheet',
    });
    sourceId = src.id;
    await send('post', '/sources', {
      kind: 'supplier_sheet',
      name: 'Pinterest board',
      supplier_id: supplierId,
    }).expect(400);
    await send('post', '/sources', { kind: 'supplier_sheet', name: 'No supplier' }).expect(400);
  });
});

describe('product review (EC-A-02, EC-A-03)', () => {
  it('enters a product into review, hidden from members', async () => {
    const before = (await memberList()).total;
    const d = AdminCatalogueProductDetail.parse(
      (
        await send('post', '/products', {
          maker_id: makerId,
          supplier_id: supplierId,
          source_id: sourceId,
          slug: 'fixture-panel-bed',
          name: 'TEST FIXTURE panel bed',
          category: 'bed',
          description: 'TEST FIXTURE description',
          variants: [variant('q-1600', { gtin: '89012345678901', maker_sku: 'FX-Q' })],
        }).expect(201)
      ).body,
    );
    productId = d.id;
    expect(d).toMatchObject({
      review_state: 'in_review',
      data_state: 'unverified',
      version: 1,
      supplier: 'TEST FIXTURE Woodworks',
    });
    expect(d.source).toMatchObject({ id: sourceId, permission_on_file: false });
    expect(d.events.map((e) => e.kind)).toEqual(['created']);
    expect(d.asset_slots.map((s) => [s.kind, s.file_id])).toEqual([
      ['model_glb', null],
      ['model_usdz', null],
      ['plan_symbol', null],
    ]);
    expect((await memberList()).total).toBe(before);
    await request(server()).get(`/api/v1/catalogue/products/${productId}`).expect(404);
  });

  it('refuses approval until the source has a written permission on file', async () => {
    const res = await send('post', `/products/${productId}/approve`).expect(409);
    expect(errorOf(res.body).code).toBe('CATALOGUE_PERMISSION_MISSING');
    const future = await send('post', `/sources/${sourceId}/permissions`, {
      ...permission,
      granted_on: '2099-01-01',
    });
    expect(future.status).toBe(400);
    const src = AdminCatalogueSource.parse(
      (await send('post', `/sources/${sourceId}/permissions`, permission).expect(201)).body,
    );
    expect(src.permission_on_file).toBe(true);
    expect(src.permissions[0]).toMatchObject({ state: 'current', allow_download: false });
    const d = AdminCatalogueProductDetail.parse(
      (await send('post', `/products/${productId}/approve`).expect(200)).body,
    );
    expect(d).toMatchObject({ review_state: 'approved', data_state: 'verified', version: 2 });
    await send('post', `/products/${productId}/approve`).expect(409);
  });

  it('shows the approved product to members, without a price or the supplier contact', async () => {
    const list = await memberList('?q=fixture panel');
    const p = list.data.find((x) => x.id === productId)!;
    expect(p).toBeTruthy();
    const detail = await request(server())
      .get(`/api/v1/catalogue/products/${productId}`)
      .expect(200);
    expect(JSON.stringify(detail.body)).not.toMatch(/\+9190|contact|evidence/);
  });

  it('corrects with the version the editor saw and refuses a stale one', async () => {
    const stale = await send('patch', `/products/${productId}`, {
      expected_version: 1,
      name: 'TEST FIXTURE panel bed, stale',
    }).expect(409);
    expect(errorOf(stale.body).code).toBe('CATALOGUE_VERSION_STALE');
    const d = AdminCatalogueProductDetail.parse(
      (
        await send('patch', `/products/${productId}`, {
          expected_version: 2,
          name: 'TEST FIXTURE panel bed, low',
          styles: ['japandi'],
        }).expect(200)
      ).body,
    );
    expect(d).toMatchObject({
      name: 'TEST FIXTURE panel bed, low',
      version: 3,
      review_state: 'approved',
    });
  });

  it('records staff prices and availability with date and source; never a future date', async () => {
    const d = AdminCatalogueProductDetail.parse(
      (await read(`/products/${productId}`).expect(200)).body,
    );
    const v = d.variants[0]!.id;
    await send('post', `/variants/${v}/prices`, {
      amount_paise: 100,
      city: 'gurugram',
      observed_on: '2099-01-01',
      source: 'TEST FIXTURE sheet',
      price_type: 'list',
    }).expect(400);
    const priced = AdminCatalogueProduct.parse(
      (
        await send('post', `/variants/${v}/prices`, {
          amount_paise: 100,
          city: 'gurugram',
          observed_on: '2026-11-02',
          source: 'TEST FIXTURE sheet',
          price_type: 'list',
          source_id: sourceId,
        }).expect(201)
      ).body,
    );
    expect(priced.prices[0]).toMatchObject({ city: 'gurugram', observed_on: '2026-11-02' });
    const gone = AdminCatalogueProduct.parse(
      (
        await send('put', `/variants/${v}/availability/gurugram`, {
          status: 'not_available',
          as_of: '2026-11-03',
          source: 'TEST FIXTURE sheet',
        }).expect(200)
      ).body,
    );
    expect(gone.data_state).toBe('unavailable');
    await send('put', `/variants/${v}/availability/gurugram`, {
      status: 'available',
      as_of: '2026-11-04',
      source: 'TEST FIXTURE sheet',
    }).expect(200);
    // Members still never read a price (D-BF-0920).
    const member = await request(server())
      .get(`/api/v1/catalogue/products/${productId}`)
      .expect(200);
    expect(JSON.stringify(member.body)).not.toMatch(/amount_paise|"prices"/);
  });

  it('attaches an image only from a scanned library file under the permission', async () => {
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, sniffed_mime, size_bytes, width,
                         height, scan_status, source_kind, rights)
      VALUES (${LIBRARY_HOLDER_USER_ID}, 'library_asset'::file_purpose, ${`test/${randomUUID()}.png`},
              'image/png', 'image/png', 200000, 1200, 900, 'clean'::scan_status, 'licensed', '{}'::jsonb)
      RETURNING id`;
    const d = AdminCatalogueProductDetail.parse(
      (
        await send('post', `/products/${productId}/images`, {
          file_id: f!.id,
          alt_text: 'TEST FIXTURE bed photo',
        }).expect(200)
      ).body,
    );
    expect(d.images).toHaveLength(1);
    expect(d.image_count).toBe(1);
    await send('post', `/products/${productId}/images`, {
      file_id: f!.id,
      alt_text: 'TEST FIXTURE again',
    }).expect(409);
    const out = AdminCatalogueProductDetail.parse(
      (await send('delete', `/products/${productId}/images/${d.images[0]!.id}`).expect(200)).body,
    );
    expect(out.images).toEqual([]);
  });

  it('hides the product from members at once when the permission is revoked', async () => {
    const all = AdminCatalogueSourceList.parse((await read('/sources').expect(200)).body);
    const src = all.data.find((s) => s.id === sourceId)!;
    const permId = src.permissions[0]!.id;
    const after = AdminCatalogueSource.parse(
      (await send('post', `/permissions/${permId}/revoke`).expect(200)).body,
    );
    expect(after.permission_on_file).toBe(false);
    expect(after.permissions[0]!.state).toBe('revoked');
    await send('post', `/permissions/${permId}/revoke`).expect(409);
    await request(server()).get(`/api/v1/catalogue/products/${productId}`).expect(404);
    expect((await memberList('?q=fixture panel')).data.some((p) => p.id === productId)).toBe(false);
    const missing = AdminCatalogueProductList.parse(
      (await read('/products?missing=permission').expect(200)).body,
    );
    expect(missing.data.some((p) => p.id === productId)).toBe(true);
    // Record a fresh permission for the rest of the suite.
    await send('post', `/sources/${sourceId}/permissions`, permission).expect(201);
    expect(await actionsOf(permId)).toEqual([
      'catalogue.permission_record',
      'catalogue.permission_revoke',
    ]);
  });

  it('rejects with a note, and a correction sends it back to review', async () => {
    await send('post', `/products/${productId}/reject`, { note: 'x' }).expect(400);
    const r = AdminCatalogueProductDetail.parse(
      (
        await send('post', `/products/${productId}/reject`, {
          note: 'TEST FIXTURE size evidence unreadable',
        }).expect(200)
      ).body,
    );
    expect(r).toMatchObject({
      review_state: 'rejected',
      review_note: 'TEST FIXTURE size evidence unreadable',
    });
    const c = AdminCatalogueProductDetail.parse(
      (
        await send('patch', `/products/${productId}`, {
          expected_version: r.version,
          description: 'TEST FIXTURE corrected',
        }).expect(200)
      ).body,
    );
    expect(c).toMatchObject({ review_state: 'in_review', review_note: null });
    await send('post', `/products/${productId}/approve`).expect(200);
    const queue = AdminCatalogueProductList.parse(
      (await read('/products?review=approved&q=woodworks').expect(200)).body,
    );
    expect(queue.data.map((p) => p.id)).toContain(productId);
  });
});

describe('duplicates and merge', () => {
  let dupId: string;

  it('refuses a GTIN already on another variant', async () => {
    const res = await send('post', '/products', {
      maker_id: makerId,
      supplier_id: supplierId,
      source_id: sourceId,
      slug: 'fixture-panel-bed-copy',
      name: 'TEST FIXTURE panel bed copy',
      category: 'bed',
      variants: [variant('k-1800', { gtin: '89012345678901' })],
    }).expect(409);
    expect(errorOf(res.body)).toMatchObject({ code: 'CATALOGUE_DUPLICATE' });
  });

  it('lists a similar product as a possible duplicate and merges it', async () => {
    const d = AdminCatalogueProductDetail.parse(
      (
        await send('post', '/products', {
          maker_id: makerId,
          supplier_id: supplierId,
          source_id: sourceId,
          slug: 'fixture-panel-bed-2',
          name: 'TEST FIXTURE panel bed, low',
          category: 'bed',
          variants: [variant('k-1800')],
        }).expect(201)
      ).body,
    );
    dupId = d.id;
    expect(d.duplicates).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: productId, reason: 'similar_name' })]),
    );
    await send('post', `/products/${dupId}/merge`, { into_id: dupId }).expect(409);
    const merged = AdminCatalogueProductDetail.parse(
      (await send('post', `/products/${dupId}/merge`, { into_id: productId }).expect(200)).body,
    );
    expect(merged.id).toBe(productId);
    expect(merged.variants.map((v) => v.code).sort()).toEqual(['k-1800', 'q-1600']);
    expect(merged.events[0]!.kind).toBe('merged_in');
    const [gone] = await h.db.sql<{ status: string; merged_into_id: string }[]>`
      SELECT status, merged_into_id FROM catalogue_products WHERE id = ${dupId}`;
    expect(gone).toEqual({ status: 'retired', merged_into_id: productId });
    const again = await send('post', `/products/${dupId}/merge`, { into_id: productId }).expect(
      409,
    );
    expect(errorOf(again.body)).toMatchObject({ code: 'CATALOGUE_MERGE_REFUSED' });
  });

  it('refuses a merge when both products use the same variant code', async () => {
    const d = AdminCatalogueProductDetail.parse(
      (
        await send('post', '/products', {
          maker_id: makerId,
          source_id: sourceId,
          supplier_id: supplierId,
          slug: 'fixture-clash',
          name: 'TEST FIXTURE clash bed',
          category: 'bed',
          variants: [variant('q-1600')],
        }).expect(201)
      ).body,
    );
    const res = await send('post', `/products/${d.id}/merge`, { into_id: productId }).expect(409);
    expect(errorOf(res.body).details).toMatchObject({ reason: 'variant_code_clash' });
  });

  it('keeps a numbered history and one audit row per write', async () => {
    const d = AdminCatalogueProductDetail.parse(
      (await read(`/products/${productId}`).expect(200)).body,
    );
    const versions = d.events.map((e) => e.version);
    expect(versions).toEqual([...versions].sort((a, b) => b - a));
    expect(d.version).toBe(versions[0]);
    const actions = new Set(await actionsOf(productId));
    for (const a of [
      'catalogue.product_create',
      'catalogue.product_approve',
      'catalogue.product_correct',
      'catalogue.product_reject',
      'catalogue.price_add',
      'catalogue.availability_set',
      'catalogue.image_attach',
      'catalogue.image_detach',
    ])
      expect(actions).toContain(a);
    expect(await actionsOf(dupId)).toContain('catalogue.product_merge');
    expect(await actionsOf(sourceId)).toEqual(expect.arrayContaining(['catalogue.source_create']));
    await send('patch', `/sources/${sourceId}`, { notes: 'TEST FIXTURE note' }).expect(200);
    expect(await actionsOf(sourceId)).toContain('catalogue.source_update');
  });

  it('refuses review actions on the demo templates', async () => {
    const [demo] = await h.db.sql<{ id: string }[]>`
      SELECT p.id FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE m.slug = 'tatva-demo' LIMIT 1`;
    await send('post', `/products/${demo!.id}/reject`, { note: 'TEST FIXTURE' }).expect(409);
    const list = AdminCatalogueProductList.parse(
      (await read('/products?review=approved').expect(200)).body,
    );
    const demoRow = list.data.find((p) => p.id === demo!.id)!;
    expect(demoRow.source).toMatchObject({ kind: 'tatva_own', permission_on_file: true });
    expect(demoRow.data_state).toBe('indicative');
  });
});
