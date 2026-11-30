import { DEMO_LIBRARY, DEMO_MATERIALS } from '@tatva/design';
import {
  AdminCatalogueProduct,
  CatalogueProductDetail,
  CatalogueProductList,
  DesignLibrary,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { permitAndApproveImported } from './catalogue-fixtures';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * DS-032 catalogue reads (BF-092): the switch, the demo mapping, list and filters, detail with
 * availability, retired products and paused makers hidden, retire and restore with reasons, and
 * `/design/library` still parsing with today's phone schema.
 */

let h: Harness;
let ops: string;
let memberToken: string;
const server = () => h.app.getHttpServer();
const REASON = 'BF-092 catalogue reads e2e';
const setting = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const get = (path: string) => request(server()).get(`/api/v1/catalogue${path}`);

const HEADER =
  'maker_slug,maker_name,product_slug,product_name,category,styles,variant_code,variant_label,width_mm,depth_mm,height_mm,front_access,size_provenance,size_evidence_ref,finish_slugs,default_finish_slug';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  ops = await staffSession(h, 'catr-ops@tatva.test', 'ops');
  memberToken = (await memberFactory(h, '98921')('Catalogue Reader', 'homeowner')).token;
  const csv = [
    HEADER,
    'acme-beds,Acme Beds,panel-bed,Panel bed,bed,japandi,q-1600,Queen,1620,2100,900,none,manufacturer_confirmed,spec sheet 4,oak-natural;walnut-dark,oak-natural',
    'acme-beds,Acme Beds,panel-bed,Panel bed,bed,japandi,s-900,Single,950,2000,900,none,demo_template,,,',
    'acme-beds,Acme Beds,teak-wardrobe,Teak wardrobe,wardrobe,warm-modern,w2,Two doors,1200,600,2100,hinged_doors,manufacturer_confirmed,spec sheet 9,teak-honey,teak-honey',
    'other-co,Other Co,low-sofa,Low sofa,sofa,minimal,s3,Three seats,2100,900,800,seat,manufacturer_confirmed,brochure 2,,',
  ].join('\n');
  await request(server())
    .post('/api/v1/admin/studio/catalogue/import')
    .set('Cookie', ops)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON))
    .send({ kind: 'products', csv, dry_run: false })
    .expect(200);
  await permitAndApproveImported(h);
  const [v] = await h.db.sql<{ id: string }[]>`
    SELECT v.id FROM catalogue_variants v JOIN catalogue_products p ON p.id = v.product_id
     WHERE p.slug = 'panel-bed' AND v.code = 'q-1600'`;
  await h.db.sql`INSERT INTO catalogue_availability (variant_id, city, status, as_of, source)
                 VALUES (${v!.id}, 'gurugram', 'available', '2026-11-01', 'Acme Beds dealer list')`;
});

afterAll(async () => {
  await h?.close();
});

describe('switch and demo mapping (DS-032)', () => {
  it('answers 404 while features.plan_catalogue is off', async () => {
    const res = await get('/products').expect(404);
    expect(errorOf(res.body).code).toBe('NOT_FOUND');
    await get('/finishes').expect(404);
  });

  it('every demo item and material resolves to a catalogue row with demo provenance', async () => {
    const variants = await h.db.sql<{ legacy_library_id: string; size_provenance: string }[]>`
      SELECT legacy_library_id, size_provenance FROM catalogue_variants WHERE legacy_library_id IS NOT NULL`;
    expect(variants.map((v) => v.legacy_library_id).sort()).toEqual(
      DEMO_LIBRARY.map((i) => i.id).sort(),
    );
    expect(new Set(variants.map((v) => v.size_provenance))).toEqual(new Set(['demo_template']));
    const finishes = await h.db.sql<{ slug: string }[]>`SELECT slug FROM catalogue_finishes`;
    const slugs = finishes.map((f) => f.slug);
    for (const m of DEMO_MATERIALS) expect(slugs).toContain(m.id);
    // Sizes copied exactly.
    const [bed] = await h.db.sql<{ width_mm: number; depth_mm: number; height_mm: number }[]>`
      SELECT width_mm, depth_mm, height_mm FROM catalogue_variants WHERE legacy_library_id = 'bed-queen-panel'`;
    const demo = DEMO_LIBRARY.find((i) => i.id === 'bed-queen-panel')!;
    expect(bed).toEqual({
      width_mm: demo.width_mm,
      depth_mm: demo.depth_mm,
      height_mm: demo.height_mm,
    });
  });

  it('/design/library still parses with the phone schema, switch on and off', async () => {
    await setting('features.design_studio', { enabled: true });
    for (const on of [false, true]) {
      await setting('features.plan_catalogue', { enabled: on });
      const res = await request(server())
        .get('/api/v1/design/library')
        .set(bearer(memberToken))
        .expect(200);
      const lib = DesignLibrary.parse(res.body);
      expect(lib.items.map((i) => i.id)).toEqual(DEMO_LIBRARY.map((i) => i.id));
    }
  });
});

describe('member reads (DS-032, DS-034 filters)', () => {
  beforeAll(async () => {
    await setting('features.plan_catalogue', { enabled: true });
  });

  it('lists products signed out, with variants, provenance and finishes', async () => {
    const list = CatalogueProductList.parse((await get('/products').expect(200)).body);
    expect(list.total).toBe(DEMO_LIBRARY.length + 3);
    const bed = list.data.find((p) => p.slug === 'panel-bed')!;
    expect(bed.demo).toBe(false);
    expect(bed.variants.map((v) => [v.code, v.size_provenance])).toEqual([
      ['s-900', 'demo_template'],
      ['q-1600', 'manufacturer_confirmed'],
    ]);
    expect(bed.variants[1]!.finishes[0]).toMatchObject({ slug: 'oak-natural', is_default: true });
    const demo = list.data.find((p) => p.slug === 'bed-queen-panel')!;
    expect(demo.demo).toBe(true);
  });

  it('filters by category, size, verified, text, style and city, and sorts', async () => {
    const q = async (s: string) =>
      CatalogueProductList.parse((await get(`/products?${s}`).expect(200)).body);
    expect((await q('category=wardrobe')).data.map((p) => p.slug)).toContain('teak-wardrobe');
    expect((await q('category=wardrobe')).data.every((p) => p.category === 'wardrobe')).toBe(true);
    const verified = await q('verified=true');
    expect(verified.data.map((p) => p.slug).sort()).toEqual(
      ['low-sofa', 'panel-bed', 'teak-wardrobe'].sort(),
    );
    // Verified only returns verified variants.
    expect(verified.data.find((p) => p.slug === 'panel-bed')!.variants.map((v) => v.code)).toEqual([
      'q-1600',
    ]);
    expect((await q('verified=true&min_width_mm=2000')).data.map((p) => p.slug)).toEqual([
      'low-sofa',
    ]);
    expect((await q('verified=true&max_depth_mm=700')).data.map((p) => p.slug)).toEqual([
      'teak-wardrobe',
    ]);
    expect((await q('q=acme')).data.map((p) => p.slug).sort()).toEqual(
      ['panel-bed', 'teak-wardrobe'].sort(),
    );
    expect((await q('q=50%25')).data).toEqual([]);
    expect((await q('style=minimal&verified=true')).data.map((p) => p.slug)).toEqual(['low-sofa']);
    expect((await q('city=gurugram')).data.map((p) => p.slug)).toEqual(['panel-bed']);
    const byWidth = (await q('verified=true&sort=width')).data.map((p) => p.slug);
    expect(byWidth).toEqual(['teak-wardrobe', 'panel-bed', 'low-sofa']);
    await get('/products?price_band=b1').expect(400);
    await get('/products?q=a').expect(400);
  });

  it('detail carries availability with its date and source; unknown ids are 404', async () => {
    const list = CatalogueProductList.parse((await get('/products?q=panel').expect(200)).body);
    const id = list.data[0]!.id;
    const d = CatalogueProductDetail.parse((await get(`/products/${id}`).expect(200)).body);
    expect(d.availability).toEqual([
      expect.objectContaining({ city: 'gurugram', as_of: '2026-11-01', status: 'available' }),
    ]);
    await get('/products/00000000-0000-4000-8000-000000000000').expect(404);
    await get('/products/not-a-uuid').expect(404);
  });

  it('hides retired products and paused makers; staff retire and restore with a reason', async () => {
    const list = CatalogueProductList.parse((await get('/products?q=teak').expect(200)).body);
    const id = list.data.find((p) => p.slug === 'teak-wardrobe')!.id;
    const write = (path: string, reason: string | null = REASON) => {
      const r = request(server())
        .post(`/api/v1/admin/studio/catalogue/products/${id}/${path}`)
        .set('Cookie', ops)
        .set('Origin', ADMIN_ORIGIN);
      if (reason) r.set('X-Action-Reason', encodeURIComponent(reason));
      return r;
    };
    await write('retire', null).expect(400);
    const retired = AdminCatalogueProduct.parse((await write('retire').expect(200)).body);
    expect(retired.status).toBe('retired');
    await write('retire').expect(409);
    await get(`/products/${id}`).expect(404);
    expect(
      CatalogueProductList.parse((await get('/products?q=teak').expect(200)).body).data,
    ).toEqual([]);
    await write('restore').expect(200);
    await get(`/products/${id}`).expect(200);
    const audits = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${id} ORDER BY created_at`;
    expect(audits.map((a) => a.action)).toEqual([
      'catalogue.product_retire',
      'catalogue.product_restore',
    ]);
    await h.db.sql`UPDATE catalogue_makers SET status = 'paused' WHERE slug = 'other-co'`;
    const after = CatalogueProductList.parse(
      (await get('/products?verified=true').expect(200)).body,
    );
    expect(after.data.map((p) => p.slug)).not.toContain('low-sofa');
    await h.db.sql`UPDATE catalogue_makers SET status = 'active' WHERE slug = 'other-co'`;
  });

  it('members never reach the staff routes', async () => {
    const res = await request(server())
      .get('/api/v1/admin/studio/catalogue/products')
      .set(bearer(memberToken));
    // W0.07 (AC-07): was [401, 403]; a member token is not a staff session, so 401 exactly.
    expect(res.status).toBe(401);
  });
});
