import {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  AdminCatalogueProductDetail,
  AdminCatalogueRights,
  AdminCatalogueSource,
  AdminCatalogueSupplier,
  CatalogueImagesRemoved,
  CatalogueSheetPreview,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { CATALOGUE_INGEST_JOB, catalogueIngestJobId } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAINTENANCE_JOBS } from '../src/infra/infra.module';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * EC-005 (TATVA-DOCS/36 Prompt 005; D-EC-05): the console side of catalogue ingestion. Sheet
 * preview with a suggested mapping, starting a sheet or feed import only with a written permission
 * in force (and, for a feed, the fetch use and an address under the source's own), the J-40 job on
 * the queue, history, report, retry and cancel, the source's fetch address rules, the rights page,
 * removal of photos under an ended permission, and field provenance on the product page. The API
 * never fetches: the worker suite covers the job. Every name is a TEST FIXTURE.
 */

let h: Harness;
let ops: string;
let support: string;
const server = () => h.app.getHttpServer();
const REASON = 'EC-005 catalogue ingestion e2e';
const A = '/api/v1/admin/studio/catalogue';
const send = (method: 'post' | 'patch', path: string, body?: object, who = ops) => {
  const agent = request(server());
  const r = agent[method](`${A}${path}`)
    .set('Cookie', who)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON));
  return body ? r.send(body) : r;
};
const read = (path: string, who = ops) => request(server()).get(`${A}${path}`).set('Cookie', who);
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const audits = async (action: string, entityId?: string) =>
  h.db.sql<{ reason: string | null }[]>`
    SELECT reason FROM audit_log WHERE action = ${action}
       AND (${entityId ?? null}::uuid IS NULL OR entity_id = ${entityId ?? null}::uuid)`;

const CSV = [
  'Brand,Product Name,Category,Width (cm),Depth (cm),Height (cm),MRP',
  'TEST FIXTURE Woods,TEST FIXTURE Queen Bed,Bed,165,210,90,"₹45,000"',
].join('\n');
const permission = (fetch: boolean) => ({
  granted_by_name: 'TEST FIXTURE owner',
  granted_on: '2026-11-01',
  evidence_ref: 'TEST FIXTURE signed letter, staff drive',
  allow_display: true,
  allow_download: fetch,
  allow_transform: false,
  allow_commercial: true,
  allow_ai_training: false,
  allow_server_fetch: fetch,
});

let supplierId: string;
let sourceId: string;
let jobId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  ops = await staffSession(h, 'ec005-ops@tatva.test', 'ops');
  support = await staffSession(h, 'ec005-support@tatva.test', 'support');
  const s = AdminCatalogueSupplier.parse(
    (
      await send('post', '/suppliers', {
        slug: 'test-fixture-ec005',
        name: 'TEST FIXTURE Ingest Supplier',
      }).expect(201)
    ).body,
  );
  supplierId = s.id;
  const src = AdminCatalogueSource.parse(
    (
      await send('post', '/sources', {
        kind: 'supplier_sheet',
        name: 'TEST FIXTURE ingest sheet',
        supplier_id: supplierId,
      }).expect(201)
    ).body,
  );
  sourceId = src.id;
  expect(src).toMatchObject({ fetch_base_url: null, fetch_per_hour: 60 });
});
afterAll(async () => {
  await h?.close();
});

describe('sheet preview (EC-005)', () => {
  it('reads the columns and suggests a mapping, with an audit row', async () => {
    const p = CatalogueSheetPreview.parse(
      (
        await send('post', '/ingest/preview', {
          file_name: 'fixture.csv',
          content_base64: b64(CSV),
        }).expect(200)
      ).body,
    );
    expect(p).toMatchObject({
      format: 'csv',
      rows_total: 1,
      missing: [],
      suggested_mapping: {
        brand: 'Brand',
        product_name: 'Product Name',
        width: 'Width (cm)',
        price: 'MRP',
      },
    });
    expect(p.sample[0]![0]).toBe('TEST FIXTURE Woods');
    expect(await audits('catalogue.ingest_preview')).toEqual([{ reason: REASON }]);
  });

  it('refuses a file that is not a sheet, and support staff', async () => {
    const bad = await send('post', '/ingest/preview', {
      file_name: 'fixture.exe',
      content_base64: Buffer.from([0x4d, 0x5a, 0, 0, 1, 2]).toString('base64'),
    }).expect(422);
    expect(errorOf(bad.body)).toMatchObject({
      code: 'CATALOGUE_INGEST_FILE',
      details: { reason: 'format' },
    });
    await send(
      'post',
      '/ingest/preview',
      { file_name: 'a.csv', content_base64: b64(CSV) },
      support,
    ).expect(403);
  });
});

describe('starting an import needs the written permission (D-EC-05)', () => {
  it("refuses without a permission on file, and Tatva's own source", async () => {
    const res = await send('post', '/ingest/sheet', {
      source_id: sourceId,
      file_name: 'fixture.csv',
      content_base64: b64(CSV),
    }).expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'CATALOGUE_INGEST_NOT_PERMITTED',
      details: { reason: 'no_permission' },
    });
    const [own] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM catalogue_sources WHERE kind = 'tatva_own' LIMIT 1`;
    const o = await send('post', '/ingest/sheet', {
      source_id: own!.id,
      file_name: 'fixture.csv',
      content_base64: b64(CSV),
    }).expect(409);
    expect(errorOf(o.body).details).toEqual({ reason: 'tatva_own' });
    expect(await h.db.sql`SELECT 1 FROM catalogue_ingest_jobs`).toHaveLength(0);
  });

  it('queues J-40 once a permission is recorded, holding the sheet until it runs', async () => {
    const src = AdminCatalogueSource.parse(
      (await send('post', `/sources/${sourceId}/permissions`, permission(false)).expect(201)).body,
    );
    expect(src.permissions[0]).toMatchObject({ allow_server_fetch: false, state: 'current' });
    const bad = await send('post', '/ingest/sheet', {
      source_id: sourceId,
      file_name: 'fixture.csv',
      content_base64: b64(CSV),
      mapping: { brand: 'Not a column' },
    }).expect(400);
    expect(errorOf(bad.body).details).toMatchObject({ reason: 'column_not_in_sheet' });
    const job = AdminCatalogueIngestJob.parse(
      (
        await send('post', '/ingest/sheet', {
          source_id: sourceId,
          file_name: 'fixture.csv',
          content_base64: b64(CSV),
          price_city: 'gurugram',
          price_observed_on: '2026-11-01',
          dry_run: true,
        }).expect(201)
      ).body,
    );
    jobId = job.id;
    expect(job).toMatchObject({
      kind: 'sheet',
      status: 'queued',
      format: 'csv',
      dry_run: true,
      attempts: 1,
      can_cancel: true,
      can_retry: false,
      supplier_name: 'TEST FIXTURE Ingest Supplier',
    });
    const queued = await h.app.get<Queue>(MAINTENANCE_JOBS).getJob(catalogueIngestJobId(job.id, 1));
    expect(queued?.name).toBe(CATALOGUE_INGEST_JOB);
    expect(queued?.data).toEqual({ jobId: job.id });
    const [row] = await h.db.sql<{ bytes: number }[]>`
      SELECT octet_length(payload) AS bytes FROM catalogue_ingest_jobs WHERE id = ${job.id}`;
    expect(row!.bytes).toBe(Buffer.byteLength(CSV));
    expect(await audits('catalogue.ingest_start', job.id)).toEqual([{ reason: REASON }]);
  });

  it('lists the import, cancels it, and runs it again as a new attempt', async () => {
    const list = AdminCatalogueIngestJobList.parse(
      (await read('/ingest', support).expect(200)).body,
    );
    expect(list.data.map((j) => j.id)).toContain(jobId);
    const cancelled = AdminCatalogueIngestJob.parse(
      (await send('post', `/ingest/${jobId}/cancel`).expect(200)).body,
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', can_retry: true, can_cancel: false });
    const again = await send('post', `/ingest/${jobId}/cancel`).expect(409);
    expect(errorOf(again.body).code).toBe('CATALOGUE_INGEST_STATE');
    const retried = AdminCatalogueIngestJob.parse(
      (
        await send('post', `/ingest/${jobId}/retry`, {
          dry_run: false,
          mapping: {
            brand: 'Brand',
            product_name: 'Product Name',
            width: 'Width (cm)',
            depth: 'Depth (cm)',
            height: 'Height (cm)',
          },
        }).expect(200)
      ).body,
    );
    expect(retried).toMatchObject({ status: 'queued', attempts: 2, dry_run: false });
    expect(
      await h.app.get<Queue>(MAINTENANCE_JOBS).getJob(catalogueIngestJobId(jobId, 2)),
    ).toBeTruthy();
    expect(await audits('catalogue.ingest_cancel', jobId)).toHaveLength(1);
    expect(await audits('catalogue.ingest_retry', jobId)).toHaveLength(1);
    const busy = await send('post', `/ingest/${jobId}/retry`, {}).expect(409);
    expect(errorOf(busy.body).code).toBe('CATALOGUE_INGEST_STATE');
  });

  it('reads the report with every row and photo', async () => {
    await h.db.sql`
      INSERT INTO catalogue_ingest_rows (job_id, row_no, outcome, product_name, messages)
      VALUES (${jobId}, 2, 'warning', 'TEST FIXTURE Queen Bed',
              ${JSON.stringify([
                {
                  field: 'price_type',
                  code: 'PRICE_TYPE_DEFAULT',
                  severity: 'warning',
                  message: 'Price type not given; recorded as a list price.',
                },
              ])}::jsonb)`;
    await h.db.sql`
      INSERT INTO catalogue_ingest_images (job_id, row_no, url, status, reason)
      VALUES (${jobId}, 2, 'https://cdn.fixture.test/a.png', 'refused', 'NOT_LICENSED')`;
    const r = AdminCatalogueIngestReport.parse((await read(`/ingest/${jobId}`).expect(200)).body);
    expect(r.rows).toEqual([
      expect.objectContaining({
        row: 2,
        outcome: 'warning',
        product_name: 'TEST FIXTURE Queen Bed',
      }),
    ]);
    expect(r.images).toEqual([
      expect.objectContaining({ status: 'refused', reason: 'NOT_LICENSED', file_id: null }),
    ]);
    expect(r.job.images_refused).toBe(1);
    await read(`/ingest/${randomUUID()}`).expect(404);
  });
});

describe('feeds: the fetch use and the fetch address', () => {
  const FEED = 'https://feeds.fixture-supplier.test/tatva/products.json';

  it('accepts only a public https fetch address on the source', async () => {
    for (const bad of [
      'http://feeds.fixture-supplier.test/',
      'https://10.0.0.5/',
      'https://localhost/',
      'https://feeds.fixture-supplier.test',
      'https://www.pinterest.com/',
    ])
      await send('patch', `/sources/${sourceId}`, { fetch_base_url: bad }).expect(400);
    const s = AdminCatalogueSource.parse(
      (
        await send('patch', `/sources/${sourceId}`, {
          fetch_base_url: 'https://feeds.fixture-supplier.test/tatva/',
          fetch_per_hour: 30,
        }).expect(200)
      ).body,
    );
    expect(s).toMatchObject({
      fetch_base_url: 'https://feeds.fixture-supplier.test/tatva/',
      fetch_per_hour: 30,
    });
  });

  it('refuses a feed without the permission to fetch, or outside the address', async () => {
    const no = await send('post', '/ingest/feed', { source_id: sourceId, feed_url: FEED }).expect(
      409,
    );
    expect(errorOf(no.body).details).toEqual({ reason: 'no_fetch_use' });
    await send('post', `/sources/${sourceId}/permissions`, permission(true)).expect(201);
    const out = await send('post', '/ingest/feed', {
      source_id: sourceId,
      feed_url: 'https://feeds.fixture-supplier.test/other/products.json',
    }).expect(409);
    expect(errorOf(out.body).details).toEqual({ reason: 'outside_fetch_address' });
    const job = AdminCatalogueIngestJob.parse(
      (await send('post', '/ingest/feed', { source_id: sourceId, feed_url: FEED }).expect(201))
        .body,
    );
    expect(job).toMatchObject({ kind: 'feed', feed_url: FEED, file_name: null, status: 'queued' });
  });
});

describe('rights and removal (EC-A-05)', () => {
  it('lists permissions with what depends on them, and removes photos only once a permission ends', async () => {
    const [mk] = await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_makers (slug, name) VALUES ('test-fixture-ec005-brand', 'TEST FIXTURE Brand')
      RETURNING id`;
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_products (maker_id, slug, name, category, source_id, supplier_id)
      VALUES (${mk!.id}, 'test-fixture-ec005-bed', 'TEST FIXTURE Bed', 'bed', ${sourceId},
              ${supplierId}) RETURNING id`;
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, sniffed_mime, size_bytes, width,
                         height, scan_status, source_kind, rights)
      VALUES (${LIBRARY_HOLDER_USER_ID}, 'library_asset'::file_purpose, ${`test/${randomUUID()}.png`},
              'image/png', 'image/png', 2000, 20, 20, 'clean'::scan_status, 'licensed', '{}'::jsonb)
      RETURNING id`;
    const [perm] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM catalogue_source_permissions WHERE source_id = ${sourceId}
       ORDER BY created_at DESC LIMIT 1`;
    await h.db.sql`
      INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text)
      VALUES (${p!.id}, ${f!.id}, ${perm!.id}, 'TEST FIXTURE photo')`;
    await h.db.sql`
      INSERT INTO catalogue_field_provenance (product_id, field, source_id, job_id, row_no,
                                              source_column, raw_value, how)
      VALUES (${p!.id}, 'category', ${sourceId}, ${jobId}, 2, 'Category', 'Bed', 'parsed')`;

    const rights = AdminCatalogueRights.parse((await read('/rights', support).expect(200)).body);
    const row = rights.data.find((r) => r.permission_id === perm!.id)!;
    expect(row).toMatchObject({
      state: 'current',
      images: 1,
      products: 1,
      allow_server_fetch: true,
    });

    const live = await send('post', `/permissions/${perm!.id}/remove-images`).expect(409);
    expect(errorOf(live.body).code).toBe('INVALID_STATE');
    await send('post', `/permissions/${perm!.id}/revoke`).expect(200);
    const removed = CatalogueImagesRemoved.parse(
      (await send('post', `/permissions/${perm!.id}/remove-images`).expect(200)).body,
    );
    expect(removed).toEqual({ permission_id: perm!.id, removed: 1 });
    expect(await audits('catalogue.permission_images_remove', perm!.id)).toEqual([
      { reason: REASON },
    ]);

    const detail = AdminCatalogueProductDetail.parse(
      (await read(`/products/${p!.id}`).expect(200)).body,
    );
    expect(detail.images).toEqual([]);
    expect(detail.events[0]).toMatchObject({ kind: 'image_removed' });
    expect(detail.field_sources).toEqual([
      expect.objectContaining({
        field: 'category',
        source_name: 'TEST FIXTURE ingest sheet',
        job_id: jobId,
        row: 2,
        column: 'Category',
        how: 'parsed',
      }),
    ]);
  });
});
