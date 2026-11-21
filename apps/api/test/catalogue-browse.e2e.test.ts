import {
  AdminCatalogueProductDetail,
  CatalogueBrowseResult,
  CatalogueCategory,
  CatalogueCategoryList,
  CatalogueItemPage,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * EC-006 (TATVA-DOCS/36 Prompt 006): homeowner browse and search. Only approved products from a
 * permitted source appear; demo templates, products in review, retired products, paused makers,
 * ended suppliers and revoked permissions are hidden. Filters, sort, facets, text search
 * (stemming, typing slips, category and tag words), the product page with its gallery under a
 * permission in force, the public supplier fields only, the two rails, and never a price. Every
 * name is a TEST FIXTURE; no real supplier, product or price.
 */

let h: Harness;
let ops: string;
const server = () => h.app.getHttpServer();
const setting = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const get = (path: string) => request(server()).get(`/api/v1/catalogue${path}`);
const browse = async (q = '') =>
  CatalogueBrowseResult.parse((await get(`/browse${q}`).expect(200)).body);
const names = (r: CatalogueBrowseResult) => r.data.map((c) => c.name);

const ids: Record<string, string> = {};
let sourceId: string;
let permissionId: string;
let supplierId: string;

async function maker(slug: string, name: string, status = 'active') {
  const [m] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name, status) VALUES (${slug}, ${name}, ${status})
    RETURNING id`;
  return m!.id;
}

async function product(o: {
  key: string;
  maker: string;
  name: string;
  category: string;
  styles?: string[];
  materials?: string[];
  colours?: string[];
  description?: string;
  review?: string;
  status?: string;
  widths?: number[];
  provenance?: string;
  source?: string;
}) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category, styles, materials, colours,
                                    description, review_state, status, source_id, supplier_id)
    VALUES (${o.maker}, ${o.key}, ${o.name}, ${o.category}, ${o.styles ?? []}, ${o.materials ?? []},
            ${o.colours ?? []}, ${o.description ?? null}, ${o.review ?? 'approved'},
            ${o.status ?? 'active'}, ${o.source ?? sourceId}, ${supplierId})
    RETURNING id`;
  for (const [i, w] of (o.widths ?? [1000]).entries())
    await h.db.sql`
      INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                      front_access, size_provenance, size_evidence_ref)
      VALUES (${p!.id}, ${`v${i}`}, ${`TEST FIXTURE size ${i}`}, ${w}, 600, 800, 'none',
              ${o.provenance ?? 'manufacturer_confirmed'}, 'TEST FIXTURE spec sheet')`;
  ids[o.key] = p!.id;
  return p!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  ops = await staffSession(h, 'browse-ops@tatva.test', 'ops');
  const [sup] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, city, contact_name, contact_phone, contact_email,
                                     status, verified_at)
    VALUES ('test-browse-supplier', 'TEST FIXTURE supplier', 'gurugram', 'TEST Contact',
            '+919000000001', 'test-contact@tatva.test', 'active', '2026-11-02T10:00:00Z')
    RETURNING id`;
  supplierId = sup!.id;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE browse sheet', ${supplierId}) RETURNING id`;
  sourceId = src!.id;
  const [perm] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial, attribution_text)
    VALUES (${sourceId}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter', true, true,
            false, true, 'Photo: TEST FIXTURE supplier')
    RETURNING id`;
  permissionId = perm!.id;
  // A second source whose permission is revoked: its products must never show.
  const [gone] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE revoked sheet', ${supplierId}) RETURNING id`;
  const [gonePerm] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${gone!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter 2', true, false,
            false, true) RETURNING id`;
  await h.db.sql`UPDATE catalogue_source_permissions SET revoked_at = now(),
                   revoked_reason = 'TEST FIXTURE revoked' WHERE id = ${gonePerm!.id}`;

  const acme = await maker('test-acme', 'TEST Acme Living');
  const other = await maker('test-other', 'TEST Other Works');
  const paused = await maker('test-paused', 'TEST Paused Maker', 'paused');

  await product({
    key: 'walnut-bed',
    maker: acme,
    name: 'TEST Walnut panel bed',
    category: 'bed',
    styles: ['japandi'],
    materials: ['solid_wood'],
    colours: ['walnut'],
    description: 'A low queen bed with a slatted headboard.',
    widths: [1620, 1920],
  });
  await product({
    key: 'oak-bed',
    maker: other,
    name: 'TEST Oak platform bed',
    category: 'bed',
    styles: ['japandi'],
    materials: ['engineered_wood'],
    colours: ['natural_wood'],
    widths: [1600],
    provenance: 'supplier_stated',
  });
  await product({
    key: 'side-table',
    maker: acme,
    name: 'TEST Round side table',
    category: 'side_table',
    styles: ['japandi'],
    materials: ['solid_wood'],
    colours: ['walnut'],
    widths: [450],
  });
  await product({
    key: 'sofa',
    maker: other,
    name: 'TEST Three seat sofa',
    category: 'sofa',
    materials: ['fabric'],
    colours: ['grey'],
    widths: [2100],
  });
  await product({
    key: 'review',
    maker: acme,
    name: 'TEST Waiting bed',
    category: 'bed',
    review: 'in_review',
  });
  await product({
    key: 'retired',
    maker: acme,
    name: 'TEST Retired bed',
    category: 'bed',
    status: 'retired',
  });
  await product({ key: 'paused', maker: paused, name: 'TEST Paused bed', category: 'bed' });
  await product({
    key: 'revoked',
    maker: acme,
    name: 'TEST Revoked bed',
    category: 'bed',
    source: gone!.id,
  });

  // Availability: the walnut bed in Gurugram; the sofa not available anywhere it is listed.
  const [wv] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM catalogue_variants WHERE product_id = ${ids['walnut-bed']!} ORDER BY width_mm LIMIT 1`;
  await h.db.sql`INSERT INTO catalogue_availability (variant_id, city, status, as_of, source)
                 VALUES (${wv!.id}, 'gurugram', 'available', '2026-11-01', 'TEST FIXTURE dealer list')`;
  const [sv] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM catalogue_variants WHERE product_id = ${ids.sofa!}`;
  await h.db.sql`INSERT INTO catalogue_availability (variant_id, city, status, as_of, source)
                 VALUES (${sv!.id}, 'gurugram', 'not_available', '2026-11-01', 'TEST FIXTURE dealer list')`;
  // A staff price exists: it must never reach a member answer.
  await h.db
    .sql`INSERT INTO catalogue_prices (variant_id, amount_paise, currency, city, observed_on,
                   source, price_type)
                 VALUES (${wv!.id}, 4250000, 'INR', 'gurugram', '2026-11-01', 'TEST FIXTURE list', 'list')`;

  // Two images on the walnut bed: one under the current permission, one under the revoked one.
  const file = async (key: string) => {
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                         moderation_status, exif_stripped, width, height, variants)
      VALUES (${LIBRARY_HOLDER_USER_ID}, 'library_asset'::file_purpose, ${key}, 'image/jpeg', 1000,
              'clean'::scan_status, 'approved'::moderation_status, true, 800, 600,
              ${JSON.stringify({ original: `${key}/o`, display: `${key}/d`, thumb: `${key}/t` })}::jsonb)
      RETURNING id`;
    return f!.id;
  };
  await h.db
    .sql`INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text, position)
                 VALUES (${ids['walnut-bed']!}, ${await file('test-browse-a')}, ${permissionId},
                         'TEST walnut bed from the front', 0),
                        (${ids['walnut-bed']!}, ${await file('test-browse-b')}, ${gonePerm!.id},
                         'TEST photo under a revoked permission', 1)`;
});

afterAll(async () => {
  await h?.close();
});

describe('switch (EC-006)', () => {
  it('answers 404 while the catalogue is off', async () => {
    for (const path of ['/categories', '/browse', `/items/${ids['walnut-bed']!}`]) {
      const res = await get(path).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    }
  });

  it('turns on with the catalogue switch', async () => {
    await setting('features.plan_catalogue', { enabled: true });
    await get('/categories').expect(200);
  });
});

describe('products home and browse (EC-P-01, EC-P-02)', () => {
  it('lists every category with its count, without demo templates or hidden products', async () => {
    const res = CatalogueCategoryList.parse((await get('/categories').expect(200)).body);
    expect(res.categories.map((c) => c.category)).toEqual(CatalogueCategory.options);
    const count = (c: string) => res.categories.find((x) => x.category === c)!.count;
    expect(count('bed')).toBe(2);
    expect(count('sofa')).toBe(1);
    expect(count('wardrobe')).toBe(0);
    expect(res.total).toBe(4);
    expect(res).toMatchObject({
      text_search: true,
      visual_search: 'not_set_up',
      price_display: 'not_shown',
    });
  });

  it('shows only approved products of active makers from a permitted source', async () => {
    const all = await browse();
    expect(names(all).sort()).toEqual([
      'TEST Oak platform bed',
      'TEST Round side table',
      'TEST Three seat sofa',
      'TEST Walnut panel bed',
    ]);
    expect(all.total).toBe(4);
    for (const c of all.data) expect(c.brand).not.toBe('Tatva demo');
  });

  it('labels each card with its data state from the record', async () => {
    const all = await browse();
    const state = (n: string) => all.data.find((c) => c.name === n)!.data_state;
    expect(state('TEST Walnut panel bed')).toBe('verified');
    expect(state('TEST Oak platform bed')).toBe('indicative');
    expect(state('TEST Three seat sofa')).toBe('unavailable');
    const bed = all.data.find((c) => c.name === 'TEST Walnut panel bed')!;
    expect(bed.size).toMatchObject({ min_width_mm: 1620, max_width_mm: 1920 });
    expect(bed.size_count).toBe(2);
    expect(bed.cover?.credit).toBe('Photo: TEST FIXTURE supplier');
    expect(bed.cover?.image.alt).toBe('TEST walnut bed from the front');
  });

  it('filters by category, brand, material, colour, style, size, city and Verified', async () => {
    expect(names(await browse('?category=bed')).sort()).toEqual([
      'TEST Oak platform bed',
      'TEST Walnut panel bed',
    ]);
    expect(names(await browse('?brand=test-other')).sort()).toEqual([
      'TEST Oak platform bed',
      'TEST Three seat sofa',
    ]);
    expect(names(await browse('?material=solid_wood')).sort()).toEqual([
      'TEST Round side table',
      'TEST Walnut panel bed',
    ]);
    expect(names(await browse('?colour=grey'))).toEqual(['TEST Three seat sofa']);
    expect(names(await browse('?style=japandi')).length).toBe(3);
    expect(names(await browse('?min_width_mm=1700&max_width_mm=2000'))).toEqual([
      'TEST Walnut panel bed',
    ]);
    expect(names(await browse('?in_city=gurugram'))).toEqual(['TEST Walnut panel bed']);
    expect(names(await browse('?verified_only=true')).sort()).toEqual([
      'TEST Round side table',
      'TEST Walnut panel bed',
    ]);
  });

  it('answers an empty category with an empty page, not an error', async () => {
    const res = await browse('?category=wardrobe');
    expect(res.data).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.facets.brands).toEqual([]);
  });

  it('counts facets over the current results', async () => {
    const res = await browse('?category=bed');
    expect(res.facets.brands.map((b) => [b.value, b.count]).sort()).toEqual([
      ['test-acme', 1],
      ['test-other', 1],
    ]);
    expect(res.facets.materials).toEqual(
      expect.arrayContaining([{ value: 'solid_wood', label: 'Solid wood', count: 1 }]),
    );
    expect(res.facets.categories).toEqual([{ value: 'bed', label: 'Beds', count: 2 }]);
  });

  it('sorts by name, width and newest; never by price', async () => {
    expect(names(await browse('?sort=width'))[0]).toBe('TEST Round side table');
    expect(names(await browse('?sort=name'))[0]).toBe('TEST Oak platform bed');
    await get('/browse?sort=price').expect(400);
    await get('/browse?price_band=low').expect(400);
    await get('/browse?min_width_mm=2000&max_width_mm=1000').expect(400);
  });
});

describe('text search (EC-P-03)', () => {
  it('finds plural words, category words, tag words, brand names and typing slips', async () => {
    expect(names(await browse('?q=beds')).sort()).toEqual([
      'TEST Oak platform bed',
      'TEST Walnut panel bed',
    ]);
    expect(names(await browse('?q=walnut'))).toEqual(
      expect.arrayContaining(['TEST Walnut panel bed', 'TEST Round side table']),
    );
    expect(names(await browse('?q=Other%20Works')).sort()).toEqual([
      'TEST Oak platform bed',
      'TEST Three seat sofa',
    ]);
    expect(names(await browse('?q=sofaa'))).toContain('TEST Three seat sofa');
    expect(names(await browse('?q=slatted%20headboard'))).toEqual(['TEST Walnut panel bed']);
    expect((await browse('?q=zzqqxx')).data).toEqual([]);
  });

  it('orders by relevance when searching and never shows a hidden product', async () => {
    const res = await browse('?q=walnut%20bed');
    expect(res.sort).toBe('relevance');
    expect(res.data[0]!.name).toBe('TEST Walnut panel bed');
    expect(names(res)).not.toContain('TEST Waiting bed');
    expect(names(res)).not.toContain('TEST Revoked bed');
    expect(names(res)).not.toContain('TEST Retired bed');
    expect(names(res)).not.toContain('TEST Paused bed');
  });

  it('treats search text literally and refuses a too-short query', async () => {
    expect((await browse('?q=%25%25')).data).toEqual([]);
    await get('/browse?q=a').expect(400);
  });

  it('answers 404 for a search while product search is off, browsing still works', async () => {
    await setting('features.flags', { overrides: { product_search: false } });
    await get('/browse?q=bed').expect(404);
    await get('/browse?category=bed').expect(200);
    const cats = CatalogueCategoryList.parse((await get('/categories').expect(200)).body);
    expect(cats.text_search).toBe(false);
    await setting('features.flags', { overrides: {} });
  });
});

describe('product page (EC-P-04, EC-P-05)', () => {
  it('shows the gallery under the permission in force, sizes, availability and the supplier', async () => {
    const res = await get(`/items/${ids['walnut-bed']!}`).expect(200);
    const page = CatalogueItemPage.parse(res.body);
    expect(page.card.name).toBe('TEST Walnut panel bed');
    expect(page.description).toBe('A low queen bed with a slatted headboard.');
    expect(page.gallery.map((g) => g.image.alt)).toEqual(['TEST walnut bed from the front']);
    expect(page.gallery[0]!.credit).toBe('Photo: TEST FIXTURE supplier');
    expect(page.variants.map((v) => v.width_mm)).toEqual([1620, 1920]);
    expect(page.availability).toEqual([
      expect.objectContaining({ city: 'gurugram', status: 'available', as_of: '2026-11-01' }),
    ]);
    expect(page.supplier).toEqual({
      name: 'TEST FIXTURE supplier',
      city: 'gurugram',
      verified_on: '2026-11-02',
      // EC-017: no member to answer yet and no supplier page address on file.
      slug: 'test-browse-supplier',
      public_url: null,
      takes_enquiries: false,
    });
    const text = JSON.stringify(res.body);
    for (const secret of ['+919000000001', 'test-contact@tatva.test', 'TEST Contact'])
      expect(text).not.toContain(secret);
  });

  it('never carries a price, rate or currency', async () => {
    const res = await get(`/items/${ids['walnut-bed']!}`).expect(200);
    const list = await get('/browse').expect(200);
    for (const body of [res.body, list.body]) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/paise|amount|INR|₹|4250000|42,500/);
      expect(body.price_display).toBe('not_shown');
    }
  });

  it('rails: similar is the same category, related is the paired categories', async () => {
    const page = CatalogueItemPage.parse(
      (await get(`/items/${ids['walnut-bed']!}`).expect(200)).body,
    );
    expect(page.similar.map((c) => c.name)).toEqual(['TEST Oak platform bed']);
    expect(page.related.map((c) => c.name)).toEqual(['TEST Round side table']);
    const sofa = CatalogueItemPage.parse((await get(`/items/${ids.sofa!}`).expect(200)).body);
    expect(sofa.similar).toEqual([]);
  });

  it('answers 404 for a product members may not see', async () => {
    for (const key of ['review', 'retired', 'paused', 'revoked'])
      await get(`/items/${ids[key]!}`).expect(404);
    await get('/items/not-a-uuid').expect(404);
    const [demo] = await h.db.sql<{ id: string }[]>`
      SELECT p.id FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE m.slug = 'tatva-demo' LIMIT 1`;
    await get(`/items/${demo!.id}`).expect(404);
  });

  it('hides products the moment their supplier is paused', async () => {
    await h.db.sql`UPDATE catalogue_suppliers SET status = 'paused' WHERE id = ${supplierId}`;
    expect((await browse()).total).toBe(0);
    await h.db.sql`UPDATE catalogue_suppliers SET status = 'active' WHERE id = ${supplierId}`;
    expect((await browse()).total).toBe(4);
  });
});

describe('staff tags (D-EC-0603)', () => {
  const A = '/api/v1/admin/studio/catalogue';
  it('corrects materials and colours from the fixed lists, with history', async () => {
    const detail = AdminCatalogueProductDetail.parse(
      (await request(server()).get(`${A}/products/${ids.sofa!}`).set('Cookie', ops).expect(200))
        .body,
    );
    expect(detail.materials).toEqual(['fabric']);
    const res = await request(server())
      .patch(`${A}/products/${ids.sofa!}`)
      .set('Cookie', ops)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent('EC-006 tags'))
      .send({
        expected_version: detail.version,
        materials: ['fabric', 'solid_wood'],
        colours: ['beige'],
      })
      .expect(200);
    const after = AdminCatalogueProductDetail.parse(res.body);
    expect(after.materials).toEqual(['fabric', 'solid_wood']);
    expect(after.colours).toEqual(['beige']);
    expect(names(await browse('?colour=beige'))).toEqual(['TEST Three seat sofa']);
    await request(server())
      .patch(`${A}/products/${ids.sofa!}`)
      .set('Cookie', ops)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent('EC-006 tags'))
      .send({ expected_version: after.version, colours: ['chartreuse'] })
      .expect(400);
  });
});
