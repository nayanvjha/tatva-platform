import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { permitAndApproveImported } from './catalogue-fixtures';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * BF-092 (D-BF-0920): before SD-12 (rate data) is decided, no member answer carries a price, a
 * rate, a currency or a rupee figure, even when the catalogue holds prices. Walks every member
 * catalogue route, signed out and signed in, and searches the raw JSON.
 */

let h: Harness;
let memberToken: string;
const server = () => h.app.getHttpServer();
const REASON = 'BF-092 no member price e2e';

const PRICE_KEYS = /"(price|prices|amount_paise|amount|currency|price_type|mrp|rate|rates)"\s*:/i;
const RUPEE = /₹|\bRs\.?\s|\bINR\b/;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const ops = await staffSession(h, 'catp-ops@tatva.test', 'ops');
  memberToken = (await memberFactory(h, '98922')('Price Checker', 'homeowner')).token;
  const send = (kind: string, csv: string) =>
    request(server())
      .post('/api/v1/admin/studio/catalogue/import')
      .set('Cookie', ops)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent(REASON))
      .send({ kind, csv, dry_run: false })
      .expect(200);
  await send(
    'products',
    [
      'maker_slug,maker_name,product_slug,product_name,category,styles,variant_code,variant_label,width_mm,depth_mm,height_mm,front_access,size_provenance,size_evidence_ref,finish_slugs,default_finish_slug',
      'priced-co,Priced Co,priced-bed,Priced bed,bed,,q,Queen,1600,2050,900,none,manufacturer_confirmed,spec 1,oak-natural,oak-natural',
    ].join('\n'),
  );
  await send(
    'prices',
    [
      'maker_slug,product_slug,variant_code,amount_paise,city,observed_on,source,source_ref,price_type',
      'priced-co,priced-bed,q,4599900,gurugram,2026-11-02,Example Store,,mrp',
      'priced-co,priced-bed,q,4299900,delhi,2026-11-02,Example Store,,list',
    ].join('\n'),
  );
  await permitAndApproveImported(h);
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_catalogue'`;
});

afterAll(async () => {
  await h?.close();
});

describe('no price reaches a member before SD-12 (D-BF-0920)', () => {
  it('the catalogue holds prices (staff can read them)', async () => {
    const [row] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM catalogue_prices`;
    expect(row!.n).toBe(2);
  });

  it('no member catalogue route returns a price field, a currency or a rupee figure', async () => {
    const list = await request(server()).get('/api/v1/catalogue/products?q=priced').expect(200);
    const id = (list.body as { data: { id: string }[] }).data[0]!.id;
    const paths = [
      '/api/v1/catalogue/products',
      '/api/v1/catalogue/products?verified=true',
      '/api/v1/catalogue/products?q=priced&sort=width',
      `/api/v1/catalogue/products/${id}`,
      '/api/v1/catalogue/finishes',
      '/api/v1/catalogue/finishes?surface=floor',
    ];
    for (const path of paths)
      for (const auth of [{}, bearer(memberToken)]) {
        const res = await request(server()).get(path).set(auth).expect(200);
        expect(res.text, path).not.toMatch(PRICE_KEYS);
        expect(res.text, path).not.toMatch(RUPEE);
        expect(res.text, path).not.toContain('4599900');
        expect(res.text, path).not.toContain('4299900');
      }
  });

  it('a price band filter is refused', async () => {
    await request(server()).get('/api/v1/catalogue/products?price_band=low').expect(400);
  });
});
