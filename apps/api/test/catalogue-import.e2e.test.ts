import { AdminCatalogueProductList, CatalogueImportResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * DS-032 staff import (BF-092): dry run lists every bad row with row and column and writes no
 * catalogue row; a real run with one bad row writes nothing and answers 422; a clean run writes
 * in one transaction with one audit row; members are refused; the reason is required; a file over
 * the setting answers 413.
 */

let h: Harness;
let ops: string;
let support: string;
let memberToken: string;
const server = () => h.app.getHttpServer();
const REASON = 'BF-092 catalogue import e2e';
const BASE = '/api/v1/admin/studio/catalogue';

const HEADER =
  'maker_slug,maker_name,product_slug,product_name,category,styles,variant_code,variant_label,width_mm,depth_mm,height_mm,front_access,size_provenance,size_evidence_ref,finish_slugs,default_finish_slug';
const GOOD = [
  'example-maker,Example Maker,panel-bed,Panel bed,bed,japandi;minimal,q-1600,Queen,1620,2100,900,none,manufacturer_confirmed,spec sheet 2026-11 page 4,oak-natural;walnut-dark,oak-natural',
  'example-maker,Example Maker,panel-bed,Panel bed,bed,japandi;minimal,k-1900,King,1920,2100,900,none,manufacturer_confirmed,spec sheet 2026-11 page 4,oak-natural,oak-natural',
  'example-maker,Example Maker,sofa-three,"Three-seat sofa, linen",sofa,,s3,Three seats,2100,900,850,seat,demo_template,,,',
];

const post = (body: object, who = ops, reason: string | null = REASON) => {
  const req = request(server())
    .post(`${BASE}/import`)
    .set('Cookie', who)
    .set('Origin', ADMIN_ORIGIN);
  if (reason !== null) req.set('X-Action-Reason', encodeURIComponent(reason));
  return req.send(body);
};

const counts = async () => {
  const [row] = await h.db.sql<{ products: number; variants: number; prices: number }[]>`
    SELECT (SELECT count(*)::int FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
             WHERE m.slug <> 'tatva-demo') AS products,
           (SELECT count(*)::int FROM catalogue_variants WHERE legacy_library_id IS NULL) AS variants,
           (SELECT count(*)::int FROM catalogue_prices) AS prices`;
  return row!;
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  ops = await staffSession(h, 'cat-ops@tatva.test', 'ops');
  support = await staffSession(h, 'cat-support@tatva.test', 'support');
  memberToken = (await memberFactory(h, '98920')('Catalogue Member', 'homeowner')).token;
});

afterAll(async () => {
  await h?.close();
});

describe('catalogue import access (DS-032)', () => {
  it('members cannot reach it; Support may not import; the reason is required', async () => {
    const csv = [HEADER, ...GOOD].join('\n');
    const member = await request(server())
      .post(`${BASE}/import`)
      .set(bearer(memberToken))
      .set('Origin', ADMIN_ORIGIN)
      .send({ kind: 'products', csv, dry_run: true });
    // W0.07 (AC-07): was [401, 403], which also passed on the CSRF refusal (403 CSRF_REJECTED, no
    // Origin header) without reaching the staff check. With the console's Origin a member token is
    // not a staff session, so the answer is 401 exactly.
    expect(member.status).toBe(401);
    const refused = await post({ kind: 'products', csv, dry_run: true }, support).expect(403);
    expect(errorOf(refused.body).code).toBe('STAFF_ROLE_REQUIRED');
    const missing = await post({ kind: 'products', csv, dry_run: true }, ops, null).expect(400);
    expect(errorOf(missing.body).code).toBe('VALIDATION_FAILED');
  });

  it('refuses a file over the byte setting with 413 FILE_TOO_LARGE', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"max_bytes":1024}'::jsonb
                    WHERE key = 'limits.catalogue_import'`;
    try {
      const big = [HEADER, ...Array.from({ length: 20 }, () => GOOD[0])].join('\n');
      const res = await post({ kind: 'products', csv: big, dry_run: true }).expect(413);
      expect(errorOf(res.body).code).toBe('FILE_TOO_LARGE');
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"max_bytes":2097152}'::jsonb
                      WHERE key = 'limits.catalogue_import'`;
    }
  });
});

describe('dry run, all-or-nothing and the clean run (DS-032)', () => {
  it('a dry run with three bad rows lists each one and writes no catalogue row', async () => {
    const csv = [
      HEADER,
      GOOD[0],
      // Row 3: a maker size without evidence.
      'example-maker,Example Maker,desk-a,Desk A,desk,,d1,Desk,1200,600,750,drawers,manufacturer_confirmed,,,',
      // Row 4: an unknown category and a size out of range.
      'example-maker,Example Maker,thing,Thing,spaceship,,t1,Thing,5,600,750,none,demo_template,,,',
      // Row 5: a formula in a text cell.
      'example-maker,Example Maker,chair-a,=SUM(A1),chair,,c1,Chair,500,500,800,seat,demo_template,,,',
    ].join('\r\n');
    const before = await counts();
    const res = await post({ kind: 'products', csv, dry_run: true }).expect(200);
    const out = CatalogueImportResult.parse(res.body);
    expect(out.written).toBe(false);
    expect(out.rows_total).toBe(4);
    expect(out.rows_failed).toBe(3);
    expect(out.rows_ok).toBe(1);
    const got = out.errors.map((e) => [e.row, e.column, e.code]);
    expect(got).toEqual(
      expect.arrayContaining([
        [3, 'size_evidence_ref', 'SIZE_EVIDENCE_MISSING'],
        [4, 'category', 'UNKNOWN_CATEGORY'],
        [4, 'width_mm', 'RANGE'],
        [5, 'product_name', 'FORMULA'],
      ]),
    );
    expect(await counts()).toEqual(before);
    const runs = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM catalogue_import_runs WHERE id = ${out.run_id} AND dry_run`;
    expect(runs[0]!.n).toBe(1);
  });

  it('refuses a wrong header with a row 1 error', async () => {
    const res = await post({ kind: 'products', csv: 'a,b\n1,2', dry_run: true }).expect(200);
    const out = CatalogueImportResult.parse(res.body);
    expect(out.errors[0]).toMatchObject({ row: 1, column: '*', code: 'HEADER' });
  });

  it('a real run with one bad row writes nothing and answers 422 with the rows', async () => {
    const csv = [HEADER, ...GOOD, GOOD[0]].join('\n');
    const before = await counts();
    const res = await post({ kind: 'products', csv, dry_run: false }).expect(422);
    const err = errorOf(res.body);
    expect(err.code).toBe('CATALOGUE_IMPORT_INVALID');
    expect((err.details as { rows: { code: string }[] }).rows[0]!.code).toBe('DUPLICATE_IN_FILE');
    expect(await counts()).toEqual(before);
  });

  it('a clean run writes every row in one transaction with one audit row', async () => {
    const csv = [HEADER, ...GOOD].join('\n');
    const res = await post({ kind: 'products', csv, dry_run: false }).expect(200);
    const out = CatalogueImportResult.parse(res.body);
    expect(out).toMatchObject({ written: true, rows_ok: 3, rows_failed: 0, errors: [] });
    expect(await counts()).toMatchObject({ products: 2, variants: 3 });
    const audits = await h.db.sql<{ reason: string }[]>`
      SELECT reason FROM audit_log WHERE action = 'catalogue.import' AND entity_id = ${out.run_id}`;
    expect(audits).toEqual([{ reason: REASON }]);
    // Upsert: the same file again changes nothing in the counts.
    await post({ kind: 'products', csv, dry_run: false }).expect(200);
    expect(await counts()).toMatchObject({ products: 2, variants: 3 });
  });

  it('prices need city, date and source, refuse the future and unknown cities, and write once clean', async () => {
    const PH =
      'maker_slug,product_slug,variant_code,amount_paise,city,observed_on,source,source_ref,price_type';
    const bad = [
      PH,
      'example-maker,panel-bed,q-1600,2500000,,2026-11-03,Example Store,,mrp',
      'example-maker,panel-bed,q-1600,2500000,bengaluru,2999-01-01,Example Store,,mrp',
      'example-maker,panel-bed,q-1600,2500000,atlantis,2026-11-03,Example Store,,mrp',
      'example-maker,panel-bed,q-1600,2500000,bengaluru,2026-11-03,Example Store,,quote',
      'example-maker,no-such,q-1600,2500000,bengaluru,2026-11-03,Example Store,,mrp',
    ].join('\n');
    const out = CatalogueImportResult.parse(
      (await post({ kind: 'prices', csv: bad, dry_run: true }).expect(200)).body,
    );
    expect(out.errors.map((e) => [e.row, e.code])).toEqual(
      expect.arrayContaining([
        [2, 'PRICE_SOURCE_MISSING'],
        [3, 'FUTURE_DATE'],
        [4, 'UNKNOWN_CITY'],
        [5, 'TYPE'],
        [6, 'UNKNOWN_PRODUCT'],
      ]),
    );
    const good = [
      PH,
      'example-maker,panel-bed,q-1600,2500000,bengaluru,2026-11-03,Example Store,brochure p2,mrp',
    ].join('\n');
    await post({ kind: 'prices', csv: good, dry_run: false }).expect(200);
    expect((await counts()).prices).toBe(1);
    // Staff read the price with all four source fields.
    const list = AdminCatalogueProductList.parse(
      (await request(server()).get(`${BASE}/products`).set('Cookie', support).expect(200)).body,
    );
    const bed = list.data.find((p) => p.slug === 'panel-bed')!;
    expect(bed.prices).toEqual([
      expect.objectContaining({
        city: 'bengaluru',
        observed_on: '2026-11-03',
        source: 'Example Store',
        price_type: 'mrp',
      }),
    ]);
    expect(bed.last_price_on).toBe('2026-11-03');
  });

  it('lists the import runs for staff', async () => {
    const res = await request(server()).get(`${BASE}/imports`).set('Cookie', support).expect(200);
    expect((res.body as { data: unknown[] }).data.length).toBeGreaterThan(3);
  });
});
