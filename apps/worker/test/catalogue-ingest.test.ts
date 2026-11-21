import { deflateRawSync } from 'node:zlib';
import { createTempDatabase } from '@tatva/db/testing';
import type { CatalogueIngestData } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCatalogueHeldSheetSweep } from '../src/catalogue/held-sheet-sweep';
import { runCatalogueIngest, type CatalogueIngestDeps } from '../src/catalogue/ingest';

/**
 * EC-005 J-40 (TATVA-DOCS/36 Prompt 005; D-EC-05) against a real database. File storage and the
 * network are stand-ins: `fetch` is never the real one (every fetch goes to `fetchImpl`, which
 * answers only for the fixture supplier's address), and photo bytes go to an in-memory store.
 * All suppliers, products and addresses here are test fixtures, not real businesses.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const realFetch = vi.fn(() => Promise.reject(new Error('no real network in this suite')));
let png: Buffer;

beforeAll(async () => {
  vi.stubGlobal('fetch', realFetch);
  temp = await createTempDatabase();
  png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: { r: 200, g: 120, b: 40 } },
  })
    .png()
    .toBuffer();
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await temp?.drop();
});
afterEach(() => expect(realFetch).not.toHaveBeenCalled());

const BASE = 'https://feeds.fixture-supplier.test/tatva/';
const writes: string[] = [];
const processed: string[] = [];
const requeued: { data: CatalogueIngestData; delayMs: number }[] = [];
let served: Record<string, { status: number; body: Buffer | string; type: string }> = {};
const fetchImpl = vi.fn((url: string) => {
  const hit = served[url];
  if (!hit) return Promise.resolve(new Response('not found', { status: 404 }));
  return Promise.resolve(
    new Response(typeof hit.body === 'string' ? hit.body : new Uint8Array(hit.body), {
      status: hit.status,
      headers: { 'content-type': hit.type },
    }),
  );
});
const deps = (): CatalogueIngestDeps => ({
  sql: temp.sql,
  storage: {
    write: (key: string) => {
      writes.push(key);
      return Promise.resolve();
    },
  },
  fetchImpl: fetchImpl,
  enqueueProcess: (id) => {
    processed.push(id);
    return Promise.resolve();
  },
  requeue: (data, _attempt, delayMs) => {
    requeued.push({ data, delayMs });
    return Promise.resolve();
  },
});
beforeEach(() => {
  writes.length = 0;
  processed.length = 0;
  requeued.length = 0;
  served = {};
  fetchImpl.mockClear();
});

let n = 0;
async function source(
  opts: { fetch?: boolean; download?: boolean; perHour?: number; permission?: boolean } = {},
) {
  n += 1;
  const [sup] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name) VALUES (${`ec005-sup-${n}`}, 'Fixture Supplier')
    RETURNING id`;
  const [src] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id, fetch_base_url, fetch_per_hour)
    VALUES ('supplier_sheet', ${`Fixture sheet ${n}`}, ${sup!.id}, ${opts.fetch ? BASE : null},
            ${opts.perHour ?? 60})
    RETURNING id`;
  let permissionId: string | null = null;
  if (opts.permission !== false) {
    const [p] = await temp.sql<{ id: string }[]>`
      INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
        allow_display, allow_download, allow_transform, allow_commercial, allow_server_fetch)
      VALUES (${src!.id}, 'Fixture Owner', '2026-11-01', 'Fixture letter, staff drive', true,
              ${opts.download ?? false}, false, true, ${opts.fetch ?? false})
      RETURNING id`;
    permissionId = p!.id;
  }
  return { sourceId: src!.id, permissionId };
}

async function sheetJob(
  sourceId: string,
  csv: string | Buffer,
  o: {
    format?: string;
    file?: string;
    mapping?: object;
    dry?: boolean;
    city?: string;
    day?: string;
  } = {},
) {
  const payload = typeof csv === 'string' ? Buffer.from(csv, 'utf8') : csv;
  const [job] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_ingest_jobs (source_id, kind, format, file_name, payload, mapping,
                                       price_city, price_observed_on, dry_run, reason)
    VALUES (${sourceId}, 'sheet', ${o.format ?? 'csv'}, ${o.file ?? 'fixture.csv'}, ${payload},
            ${JSON.stringify(o.mapping ?? {})}::jsonb, ${o.city ?? null}, ${o.day ?? null},
            ${o.dry ?? false}, 'Fixture import')
    RETURNING id`;
  return job!.id;
}

const job = (id: string) =>
  temp.sql<
    {
      status: string;
      error_code: string | null;
      rows_total: number;
      rows_ok: number;
      rows_warned: number;
      rows_failed: number;
      rows_duplicate: number;
      products_created: number;
      prices_added: number;
      has_payload: boolean;
      headers: string[];
    }[]
  >`SELECT status, error_code, rows_total, rows_ok, rows_warned, rows_failed, rows_duplicate,
           products_created, prices_added, payload IS NOT NULL AS has_payload, headers
      FROM catalogue_ingest_jobs WHERE id = ${id}`.then((r) => r[0]!);
const rows = (id: string) =>
  temp.sql<
    {
      row_no: number;
      outcome: string;
      codes: string[];
      product_id: string | null;
      matched_product_id: string | null;
    }[]
  >`
    SELECT row_no, outcome, product_id, matched_product_id,
           ARRAY(SELECT jsonb_array_elements(messages) ->> 'code') AS codes
      FROM catalogue_ingest_rows WHERE job_id = ${id} ORDER BY row_no`;

const HEADER = 'Brand,Product Name,Category,SKU,Size,MRP,Image URLs';

describe('J-40 sheet import (EC-005)', () => {
  it('writes new products into review with stated sizes, prices and provenance, never published', async () => {
    const { sourceId } = await source();
    // An existing product with a barcode, to be matched as a duplicate.
    const [demo] = await temp.sql<{ id: string; product_id: string }[]>`
      SELECT id, product_id FROM catalogue_variants WHERE legacy_library_id = 'desk-slim'`;
    await temp.sql`UPDATE catalogue_variants SET gtin = '4006381333931' WHERE id = ${demo!.id}`;
    const csv = [
      `${HEADER},GTIN`,
      'Fixture Woods,Fixture Sheesham Queen Bed,Bed,FW-QB-1,W 165 x D 210 x H 90 cm,"₹45,000",https://feeds.fixture-supplier.test/tatva/qb.png,',
      'Fixture Woods,Fixture Sheesham Queen Bed,Bed,FW-QB-2,W 180 x D 210 x H 90 cm,"₹49,000",,',
      'Fixture Woods,Fixture Three Seater Sofa,,FW-SF-1,2100 x 900 x 800,,,',
      'Fixture Woods,Fixture Lamp,Lamp,FW-L-1,30 x 30 x 50 cm,,,',
      'Fixture Woods,Fixture Desk Copy,Desk,FW-D-1,120 x 60 x 75 cm,,,4006381333931',
      'Fixture Woods,Fixture Sheesham Queen Bed,Bed,FW-QB-1,W 165 x D 210 x H 90 cm,,,',
    ].join('\n');
    const id = await sheetJob(sourceId, csv, { city: 'bengaluru', day: '2026-11-01' });
    const out = await runCatalogueIngest(deps(), { jobId: id });
    expect(out).toMatchObject({ status: 'completed', rows: 6 });
    expect(await job(id)).toMatchObject({
      status: 'completed',
      rows_total: 6,
      rows_failed: 2,
      rows_duplicate: 1,
      products_created: 2,
      prices_added: 2,
      has_payload: false,
    });
    const report = await rows(id);
    expect(report.map((r) => [r.row_no, r.outcome])).toEqual([
      [2, 'warning'],
      [3, 'warning'],
      [4, 'warning'],
      [5, 'error'],
      [6, 'duplicate'],
      [7, 'error'],
    ]);
    expect(report[0]!.codes).toEqual(expect.arrayContaining(['IMAGE_NOT_LICENSED']));
    expect(report[2]!.codes).toEqual(
      expect.arrayContaining(['CATEGORY_GUESSED', 'SIZE_ORDER_ASSUMED', 'UNIT_ASSUMED']),
    );
    expect(report[3]!.codes).toContain('UNKNOWN_CATEGORY');
    expect(report[4]).toMatchObject({ matched_product_id: demo!.product_id });
    expect(report[5]!.codes).toContain('DUPLICATE_IN_FILE');

    const products = await temp.sql<
      {
        id: string;
        review_state: string;
        source_id: string;
        supplier_id: string | null;
        sizes: string[];
      }[]
    >`
      SELECT p.id, p.review_state, p.source_id, p.supplier_id,
             ARRAY(SELECT v.size_provenance || ':' || v.width_mm FROM catalogue_variants v
                    WHERE v.product_id = p.id ORDER BY v.width_mm) AS sizes
        FROM catalogue_products p WHERE p.source_id = ${sourceId} ORDER BY p.name`;
    expect(products).toHaveLength(2);
    expect(products.every((p) => p.review_state === 'in_review' && p.supplier_id)).toBe(true);
    expect(products.find((p) => p.sizes.length === 2)!.sizes).toEqual([
      'supplier_stated:1650',
      'supplier_stated:1800',
    ]);
    const prov = await temp.sql<
      { field: string; how: string; source_column: string | null; row_no: number }[]
    >`
      SELECT field, how, source_column, row_no FROM catalogue_field_provenance
       WHERE product_id = ${products[0]!.id} AND variant_id IS NULL ORDER BY field`;
    expect(prov.map((p) => p.field)).toEqual(
      expect.arrayContaining(['brand', 'category', 'product_name']),
    );
    const prices = await temp.sql<{ amount_paise: string; city: string; source_id: string }[]>`
      SELECT amount_paise::text, city, source_id FROM catalogue_prices WHERE ingest_job_id = ${id}
       ORDER BY amount_paise`;
    expect(prices).toEqual([
      { amount_paise: '4500000', city: 'bengaluru', source_id: sourceId },
      { amount_paise: '4900000', city: 'bengaluru', source_id: sourceId },
    ]);
    const images = await temp.sql<{ status: string; reason: string }[]>`
      SELECT status, reason FROM catalogue_ingest_images WHERE job_id = ${id}`;
    expect(images).toEqual([{ status: 'refused', reason: 'NOT_LICENSED' }]);
    const events = await temp.sql<{ kind: string }[]>`
      SELECT kind FROM catalogue_product_events WHERE product_id = ${products[0]!.id}`;
    expect(events).toEqual([{ kind: 'imported' }]);
    expect(fetchImpl).not.toHaveBeenCalled();
    await temp.sql`UPDATE catalogue_variants SET gtin = NULL WHERE id = ${demo!.id}`;
  });

  it('a check (dry run) reports every row and writes nothing, and keeps the file', async () => {
    const { sourceId } = await source();
    const csv = `${HEADER}\nFixture Check,Fixture Check Bed,Bed,FC-1,165 x 210 x 90 cm,,https://x.test/a.png`;
    const id = await sheetJob(sourceId, csv, { dry: true });
    await runCatalogueIngest(deps(), { jobId: id });
    expect(await job(id)).toMatchObject({
      status: 'completed',
      products_created: 1,
      has_payload: true,
    });
    expect(
      await temp.sql`SELECT 1 FROM catalogue_products WHERE source_id = ${sourceId}`,
    ).toHaveLength(0);
    expect(
      await temp.sql`SELECT 1 FROM catalogue_makers WHERE slug = 'fixture-check'`,
    ).toHaveLength(0);
    const imgs =
      await temp.sql`SELECT status, reason FROM catalogue_ingest_images WHERE job_id = ${id}`;
    expect(imgs).toEqual([{ status: 'skipped', reason: 'DRY_RUN' }]);
  });

  it('refuses a source with no written permission, and a mapping without a size', async () => {
    const none = await source({ permission: false });
    const a = await sheetJob(none.sourceId, `${HEADER}\nA,B,Bed,C,1 x 2 x 3 cm,,`);
    expect(await runCatalogueIngest(deps(), { jobId: a })).toMatchObject({
      status: 'failed',
      error_code: 'PERMISSION_MISSING',
    });
    const ok = await source();
    const b = await sheetJob(ok.sourceId, 'Brand,Product Name,Colour\nFixture,Fixture Chair,Red');
    expect(await runCatalogueIngest(deps(), { jobId: b })).toMatchObject({
      error_code: 'MAPPING_INCOMPLETE',
    });
    expect((await job(b)).headers).toEqual(['Brand', 'Product Name', 'Colour']);
    const c = await sheetJob(ok.sourceId, 'Brand,Product Name\n');
    expect(await runCatalogueIngest(deps(), { jobId: c })).toMatchObject({
      error_code: 'FILE_EMPTY',
    });
  });

  it('reads an Excel sheet with a staff mapping', async () => {
    const { sourceId } = await source();
    const sheet = `<worksheet><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>Make</t></is></c><c r="B1" t="inlineStr"><is><t>Item title</t></is></c><c r="C1" t="inlineStr"><is><t>Width (cm)</t></is></c><c r="D1" t="inlineStr"><is><t>Depth (cm)</t></is></c><c r="E1" t="inlineStr"><is><t>Height (cm)</t></is></c><c r="F1" t="inlineStr"><is><t>Kind</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>Fixture Excel</t></is></c><c r="B2" t="inlineStr"><is><t>Fixture Study Desk</t></is></c><c r="C2"><v>120</v></c><c r="D2"><v>60</v></c><c r="E2"><v>75</v></c><c r="F2" t="inlineStr"><is><t>desk</t></is></c></row>
    </sheetData></worksheet>`;
    const id = await sheetJob(sourceId, xlsx({ 'xl/worksheets/sheet1.xml': sheet }), {
      format: 'xlsx',
      file: 'fixture.xlsx',
      mapping: {
        brand: 'Make',
        product_name: 'Item title',
        width: 'Width (cm)',
        depth: 'Depth (cm)',
        height: 'Height (cm)',
        category: 'Kind',
      },
    });
    expect(await runCatalogueIngest(deps(), { jobId: id })).toMatchObject({ status: 'completed' });
    const [v] = await temp.sql<{ width_mm: number; depth_mm: number; height_mm: number }[]>`
      SELECT v.width_mm, v.depth_mm, v.height_mm FROM catalogue_variants v
        JOIN catalogue_products p ON p.id = v.product_id WHERE p.source_id = ${sourceId}`;
    expect(v).toEqual({ width_mm: 1200, depth_mm: 600, height_mm: 750 });
  });
});

describe('J-40 feed and photos under the permission (EC-005)', () => {
  const feedJob = async (sourceId: string, url: string) => {
    const [j] = await temp.sql<{ id: string }[]>`
      INSERT INTO catalogue_ingest_jobs (source_id, kind, feed_url, reason)
      VALUES (${sourceId}, 'feed', ${url}, 'Fixture feed') RETURNING id`;
    return j!.id;
  };
  const feed = (rows: { name: string; images: string[] }[]) =>
    JSON.stringify({
      products: rows.map((r) => ({
        brand: 'Fixture Feed',
        name: r.name,
        category: 'chair',
        dimensions: '50 x 55 x 90 cm',
        images: r.images,
      })),
    });

  it('fetches a feed and its photos only under the source address, within the hourly limit', async () => {
    const { sourceId } = await source({ fetch: true, download: true, perHour: 3 });
    served[`${BASE}feed.json`] = {
      status: 200,
      type: 'application/json',
      body: feed([
        {
          name: 'Fixture Feed Chair One',
          images: [`${BASE}a.png`, 'https://elsewhere.test/b.png'],
        },
        { name: 'Fixture Feed Chair Two', images: [`${BASE}c.png`, `${BASE}d.png`] },
      ]),
    };
    served[`${BASE}a.png`] = { status: 200, type: 'image/png', body: png };
    served[`${BASE}c.png`] = { status: 200, type: 'image/png', body: png };
    served[`${BASE}d.png`] = { status: 200, type: 'text/html', body: '<html>' };
    const id = await feedJob(sourceId, `${BASE}feed.json`);

    // Run 1: the feed and two photos use the limit of 3; the run waits and re-queues itself.
    const first = await runCatalogueIngest(deps(), { jobId: id });
    expect(first.status).toBe('waiting_rate_limit');
    expect(requeued).toHaveLength(1);
    expect(requeued[0]!.data).toEqual({ jobId: id, continuation: 1 });
    expect(requeued[0]!.delayMs).toBeGreaterThanOrEqual(30_000);
    expect(writes).toHaveLength(1);
    expect(processed).toHaveLength(1);
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      `${BASE}feed.json`,
      `${BASE}a.png`,
      `${BASE}c.png`,
    ]);

    // The hour passes; run 2 finishes the photos still waiting.
    await temp.sql`UPDATE catalogue_source_fetches SET fetched_at = now() - interval '2 hours'
                    WHERE source_id = ${sourceId}`;
    const second = await runCatalogueIngest(deps(), { jobId: id, continuation: 1 });
    expect(second.status).toBe('completed');
    const imgs = await temp.sql<{ url: string; status: string; reason: string | null }[]>`
      SELECT url, status, reason FROM catalogue_ingest_images WHERE job_id = ${id} ORDER BY url COLLATE "C"`;
    expect(imgs).toEqual([
      { url: 'https://elsewhere.test/b.png', status: 'refused', reason: 'HOST_NOT_ALLOWED' },
      { url: `${BASE}a.png`, status: 'stored', reason: null },
      { url: `${BASE}c.png`, status: 'duplicate', reason: null },
      { url: `${BASE}d.png`, status: 'failed', reason: 'NOT_AN_IMAGE' },
    ]);
    const attached = await temp.sql<{ permission_id: string; n: number }[]>`
      SELECT i.permission_id, count(*)::int AS n FROM catalogue_product_images i
        JOIN catalogue_products p ON p.id = i.product_id
       WHERE p.source_id = ${sourceId} GROUP BY i.permission_id`;
    expect(attached).toHaveLength(1);
    expect(attached[0]!.n).toBe(2);
    expect(fetchImpl.mock.calls.every((c) => String(c[0]).startsWith(BASE))).toBe(true);
    const [files] = await temp.sql<{ purpose: string; source_kind: string; n: number }[]>`
      SELECT purpose::text, source_kind, count(*)::int AS n FROM files
       WHERE id IN (SELECT file_id FROM catalogue_ingest_images WHERE job_id = ${id})
       GROUP BY 1, 2`;
    expect(files).toEqual({ purpose: 'library_asset', source_kind: 'licensed', n: 1 });
  });

  it('stops fetching photos at once when the permission is revoked', async () => {
    const { sourceId, permissionId } = await source({ fetch: true, download: true, perHour: 1 });
    served[`${BASE}one.json`] = {
      status: 200,
      type: 'application/json',
      body: feed([{ name: 'Fixture Revoked Chair', images: [`${BASE}r.png`] }]),
    };
    const id = await feedJob(sourceId, `${BASE}one.json`);
    expect((await runCatalogueIngest(deps(), { jobId: id })).status).toBe('waiting_rate_limit');
    await temp.sql`UPDATE catalogue_source_permissions SET revoked_at = now(),
                   revoked_reason = 'Fixture revoke' WHERE id = ${permissionId}`;
    // The run that wakes up refuses before reading anything (no permission in force).
    expect(await runCatalogueIngest(deps(), { jobId: id, continuation: 1 })).toMatchObject({
      status: 'failed',
      error_code: 'PERMISSION_MISSING',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses a feed without the fetch use or outside the address', async () => {
    const noFetch = await source({ fetch: false });
    await temp.sql`UPDATE catalogue_sources SET fetch_base_url = ${BASE} WHERE id = ${noFetch.sourceId}`;
    const a = await feedJob(noFetch.sourceId, `${BASE}feed.json`);
    expect(await runCatalogueIngest(deps(), { jobId: a })).toMatchObject({
      error_code: 'FETCH_NOT_ALLOWED',
    });
    const yes = await source({ fetch: true, download: true });
    const b = await feedJob(yes.sourceId, 'https://feeds.fixture-supplier.test/other/feed.json');
    expect(await runCatalogueIngest(deps(), { jobId: b })).toMatchObject({
      error_code: 'FETCH_NOT_ALLOWED',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

/** A minimal .xlsx (a zip without CRC, which the reader does not need). */
function xlsx(parts: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe('EC-020 held sheet sweep (D-EC-2003)', () => {
  it('clears sheets of old failed, cancelled and trial imports only', async () => {
    const { sourceId } = await source();
    const ids: Record<string, string> = {};
    for (const [name, status, dry] of [
      ['failed', 'failed', false],
      ['cancelled', 'cancelled', false],
      ['trial', 'completed', true],
      ['queued', 'queued', false],
      ['waiting', 'waiting_rate_limit', false],
    ] as const) {
      const id = await sheetJob(sourceId, 'sku,name\n1,Bed\n', { dry });
      await temp.sql`
        UPDATE catalogue_ingest_jobs SET status = ${status},
               error_code = ${status === 'failed' ? 'WORKER_ERROR' : null},
               error_detail = ${status === 'failed' ? 'Fixture failure' : null}
         WHERE id = ${id}`;
      ids[name] = id;
    }
    const held = async () =>
      Object.fromEntries(
        (
          await temp.sql<{ id: string; held: boolean }[]>`
            SELECT id, payload IS NOT NULL AS held FROM catalogue_ingest_jobs
             WHERE id = ANY(${Object.values(ids)}::uuid[])`
        ).map((r) => [Object.keys(ids).find((k) => ids[k] === r.id)!, r.held]),
      );

    // Today nothing is old enough.
    await runCatalogueHeldSheetSweep(temp.sql);
    expect(Object.values(await held()).every(Boolean)).toBe(true);

    const later = new Date(Date.now() + 15 * 86_400_000);
    const { cleared } = await runCatalogueHeldSheetSweep(temp.sql, later);
    expect(cleared).toBeGreaterThanOrEqual(3);
    expect(await held()).toEqual({
      failed: false,
      cancelled: false,
      trial: false,
      queued: true,
      waiting: true,
    });
  });
});
