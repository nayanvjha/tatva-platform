import { createHash, randomUUID } from 'node:crypto';
import { safeFetch, type FetchLike } from '@tatva/ai';
import {
  AiProviderError,
  CATALOGUE_INGEST_FIELDS,
  CatalogueCategory,
  CatalogueImportLimitsSetting,
  CatalogueIngestMapping,
  RightsRecord,
  isPublicFetchUrl,
  type CatalogueIngestErrorCode,
  type CatalogueIngestField,
  type CatalogueIngestImageReason,
  type CatalogueIngestMessage,
  type CatalogueIngestRowOutcome,
  type ProviderSafety,
} from '@tatva/contracts';
import {
  missingIngestFields,
  normaliseIngestRow,
  parseCsv,
  suggestIngestMapping,
  type IngestRowValues,
} from '@tatva/core';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import {
  keys,
  readSheet,
  SheetError,
  sniffImage,
  type CatalogueIngestData,
  type SheetFormat,
  type Storage,
} from '@tatva/storage';
import type { Sql, TransactionSql } from 'postgres';
import { pinnedFetch } from './pinned-fetch';

/**
 * J-40 catalogue import (EC-005, TATVA-DOCS/36 Prompt 005; D-EC-05). One run reads a supplier's
 * sheet (held on the job) or fetches a permitted feed, maps and validates every row, checks for
 * duplicates against the catalogue, and writes each new product with its sizes, prices and field
 * provenance into the review queue (never published). Then it fetches the rows' product photos
 * under the source's permission, within the source's hourly limit; when the limit is reached it
 * re-queues itself with a delay and carries on from the photos still waiting.
 *
 * Refusals, before anything is read: a source that is missing, not active or Tatva's own; no
 * written permission in force that allows display. A feed or a photo additionally needs the
 * permission's "server may fetch" use and an address under the source's `fetch_base_url`, and the
 * download use for photos. The permission is re-read before every fetch, so a revoke stops the
 * run's remaining fetches at once.
 *
 * Fetches use the AI layer's safe fetch: https only, under the one allowed address, no redirects,
 * a size cap and a timeout. The network call is the pinned fetch (EC-020, D-EC-2002): the host is
 * resolved once, any private, loopback, link-local or metadata address refuses the fetch, and the
 * connection goes to the checked address only.
 */

export interface CatalogueIngestDeps {
  sql: Sql;
  storage: Pick<Storage, 'write'>;
  /** The network call; tests pass their own. */
  fetchImpl?: FetchLike;
  /** Queues J-12 (scan and derivatives) for a stored photo. */
  enqueueProcess: (fileId: string) => Promise<void>;
  /** Re-queues this import after `delayMs` (the hourly limit). */
  requeue: (data: CatalogueIngestData, attempt: number, delayMs: number) => Promise<void>;
  now?: () => Date;
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

export interface CatalogueIngestResult {
  job_id: string;
  status: string;
  rows: number;
  images_stored: number;
  error_code?: CatalogueIngestErrorCode;
}

interface JobRow {
  id: string;
  source_id: string;
  kind: 'sheet' | 'feed';
  format: SheetFormat | null;
  file_name: string | null;
  feed_url: string | null;
  payload: Buffer | null;
  mapping: Record<string, string>;
  price_city: string | null;
  price_observed_on: string | Date | null;
  dry_run: boolean;
  status: string;
  attempts: number;
  created_by_staff: string | null;
}

interface SourceRow {
  id: string;
  kind: string;
  name: string;
  status: string;
  supplier_id: string | null;
  supplier_status: string | null;
  supplier_name: string | null;
  fetch_base_url: string | null;
  fetch_per_hour: number;
}

interface PermissionRow {
  id: string;
  allow_download: boolean;
  allow_server_fetch: boolean;
  allow_ai_training: boolean;
  attribution_text: string | null;
  expires_on: string | Date | null;
}

class JobFailure extends Error {
  constructor(
    readonly code: CatalogueIngestErrorCode,
    readonly detail: string,
  ) {
    super(code);
  }
}

/** Today in India, `YYYY-MM-DD`. */
function todayInIndia(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
const day = (v: string | Date | null) =>
  v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);

const FEED_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 15_000;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const PRODUCT_IMAGE_MAX = 20;
const SIMILAR_NAME = 0.6;
const DEMO_MAKER = 'tatva-demo';

function safety(base: string, maxBytes: number, timeoutMs: number): ProviderSafety {
  return {
    baseUrls: [base],
    followRedirects: false,
    maxResponseBytes: maxBytes,
    timeoutMs,
    allowLoopbackHttp: false,
    redaction: 'ids_tokens_cost_latency_only',
  };
}

/** The current permission of a source that allows display (latest first), or null. */
async function currentPermission(sql: Sql, sourceId: string): Promise<PermissionRow | null> {
  const [p] = await sql<PermissionRow[]>`
    SELECT id, allow_download, allow_server_fetch, allow_ai_training, attribution_text, expires_on
      FROM catalogue_source_permissions
     WHERE source_id = ${sourceId} AND revoked_at IS NULL AND allow_display
       AND granted_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date
       AND (expires_on IS NULL OR expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
     ORDER BY created_at DESC LIMIT 1`;
  return p ?? null;
}

async function loadSource(sql: Sql, id: string): Promise<SourceRow | null> {
  const [s] = await sql<SourceRow[]>`
    SELECT s.id, s.kind, s.name, s.status, s.supplier_id, su.status AS supplier_status,
           su.name AS supplier_name, s.fetch_base_url, s.fetch_per_hour
      FROM catalogue_sources s LEFT JOIN catalogue_suppliers su ON su.id = s.supplier_id
     WHERE s.id = ${id}`;
  return s ?? null;
}

/** Whether `url` may be fetched for the source: under its address, public host, https. */
function fetchAllowed(source: SourceRow, url: string): boolean {
  const base = source.fetch_base_url;
  return !!base && url.startsWith(base) && isPublicFetchUrl(base) && url.startsWith('https://');
}

/** Fetches left this hour for the source, and when the oldest fetch in the window leaves it. */
async function fetchBudget(
  sql: Sql,
  source: SourceRow,
): Promise<{ left: number; freeInMs: number }> {
  const [row] = await sql<{ used: number; oldest: Date | null }[]>`
    SELECT count(*)::int AS used, min(fetched_at) AS oldest FROM catalogue_source_fetches
     WHERE source_id = ${source.id} AND fetched_at > now() - interval '1 hour'`;
  const left = source.fetch_per_hour - (row?.used ?? 0);
  const freeInMs = row?.oldest
    ? Math.max(30_000, new Date(row.oldest).getTime() + 3_600_000 - Date.now() + 1_000)
    : 30_000;
  return { left, freeInMs };
}

async function recordFetch(
  sql: Sql,
  sourceId: string,
  jobId: string,
  kind: 'feed' | 'image',
  ok: boolean,
  status: number | null,
) {
  await sql`
    INSERT INTO catalogue_source_fetches (source_id, job_id, kind, ok, http_status)
    VALUES (${sourceId}, ${jobId}, ${kind}, ${ok}, ${status})`;
}

function fetchReason(err: unknown): CatalogueIngestImageReason {
  if (err instanceof AiProviderError) {
    if (err.kind === 'timeout') return 'TIMEOUT';
    if (err.kind === 'oversize') return 'TOO_LARGE';
    if (err.message === 'redirect_refused') return 'REDIRECT_REFUSED';
    if (err.kind === 'refused') return 'HOST_NOT_ALLOWED';
    if (err.kind === 'rate_limited' || err.kind === 'unavailable') return 'HTTP_ERROR';
  }
  return 'NETWORK';
}

async function fail(sql: Sql, jobId: string, code: CatalogueIngestErrorCode, detail: string) {
  await sql`
    UPDATE catalogue_ingest_jobs
       SET status = 'failed', error_code = ${code}, error_detail = ${detail.slice(0, 500)},
           finished_at = now()
     WHERE id = ${jobId}`;
}

export async function runCatalogueIngest(
  deps: CatalogueIngestDeps,
  data: CatalogueIngestData,
): Promise<CatalogueIngestResult> {
  const { sql } = deps;
  const [job] = await sql<JobRow[]>`
    SELECT id, source_id, kind, format, file_name, feed_url, payload, mapping, price_city,
           price_observed_on, dry_run, status, attempts, created_by_staff
      FROM catalogue_ingest_jobs WHERE id = ${data.jobId}`;
  const result: CatalogueIngestResult = {
    job_id: data.jobId,
    status: job?.status ?? 'missing',
    rows: 0,
    images_stored: 0,
  };
  if (!job || !['queued', 'waiting_rate_limit', 'running'].includes(job.status)) return result;
  await sql`
    UPDATE catalogue_ingest_jobs SET status = 'running', started_at = coalesce(started_at, now())
     WHERE id = ${job.id}`;
  try {
    const source = await loadSource(sql, job.source_id);
    if (!source || source.status !== 'active' || source.kind === 'tatva_own')
      throw new JobFailure('SOURCE_NOT_ACTIVE', 'The source is not active.');
    if (source.supplier_status && ['paused', 'ended'].includes(source.supplier_status))
      throw new JobFailure('SOURCE_NOT_ACTIVE', 'The supplier is paused or ended.');
    const permission = await currentPermission(sql, source.id);
    if (!permission)
      throw new JobFailure(
        'PERMISSION_MISSING',
        'No written permission in force allows showing this source.',
      );

    const [{ done } = { done: false }] = await sql<{ done: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM catalogue_ingest_rows WHERE job_id = ${job.id}) AS done`;
    if (!done) result.rows = await rowsPhase(deps, job, source, permission);

    if (!job.dry_run) {
      const paused = await imagesPhase(deps, job, source, data);
      const [counts] = await sql<{ stored: number }[]>`
        SELECT count(*)::int AS stored FROM catalogue_ingest_images
         WHERE job_id = ${job.id} AND status IN ('stored', 'duplicate')`;
      result.images_stored = counts?.stored ?? 0;
      if (paused) {
        result.status = 'waiting_rate_limit';
        return result;
      }
    }
    const [{ status } = { status: 'completed' }] = await sql<{ status: string }[]>`
      UPDATE catalogue_ingest_jobs
         SET status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'completed' END,
             finished_at = now(),
             payload = CASE WHEN dry_run THEN payload ELSE NULL END
       WHERE id = ${job.id} RETURNING status`;
    result.status = status;
    deps.log?.info({ jobId: job.id, rows: result.rows }, 'catalogue import finished');
    return result;
  } catch (err) {
    const code: CatalogueIngestErrorCode = err instanceof JobFailure ? err.code : 'WORKER_ERROR';
    const detail =
      err instanceof JobFailure
        ? err.detail
        : `The import stopped (${(err as Error)?.name ?? 'error'}).`;
    await fail(sql, job.id, code, detail);
    deps.log?.warn({ jobId: job.id, code }, 'catalogue import failed');
    result.status = 'failed';
    result.error_code = code;
    return result;
  }
}

// ---------------------------------------------------------------------------------------------
// Rows

interface RowState {
  line: number;
  values: IngestRowValues | null;
  messages: CatalogueIngestMessage[];
  outcome?: CatalogueIngestRowOutcome;
  matched?: string | null;
  productId?: string | null;
}

async function readInput(
  deps: CatalogueIngestDeps,
  job: JobRow,
  source: SourceRow,
  permission: PermissionRow,
  maxBytes: number,
): Promise<{ format: SheetFormat; bytes: Uint8Array }> {
  if (job.kind === 'sheet') {
    if (!job.payload || !job.format)
      throw new JobFailure(
        'FILE_UNREADABLE',
        'The uploaded sheet is no longer held. Upload it again.',
      );
    return { format: job.format, bytes: job.payload };
  }
  const url = job.feed_url!;
  if (!permission.allow_server_fetch)
    throw new JobFailure('FETCH_NOT_ALLOWED', 'The permission does not allow the server to fetch.');
  if (!fetchAllowed(source, url))
    throw new JobFailure('FETCH_NOT_ALLOWED', "The feed is not under the source's fetch address.");
  const budget = await fetchBudget(deps.sql, source);
  if (budget.left <= 0)
    throw new JobFailure('FETCH_FAILED', "The source's hourly fetch limit is reached. Try later.");
  try {
    const res = await safeFetch(
      url,
      { method: 'GET', headers: { accept: 'text/csv, application/json' } },
      safety(source.fetch_base_url!, maxBytes, FEED_TIMEOUT_MS),
      deps.fetchImpl ?? pinnedFetch,
    );
    await recordFetch(deps.sql, source.id, job.id, 'feed', res.status < 400, res.status);
    if (res.status >= 400) throw new JobFailure('FETCH_FAILED', `The feed answered ${res.status}.`);
    const type = res.headers.get('content-type') ?? '';
    const head = Buffer.from(res.body.subarray(0, 32)).toString('utf8').trimStart();
    const format: SheetFormat =
      /json/.test(type) || head.startsWith('[') || head.startsWith('{') ? 'json' : 'csv';
    await deps.sql`UPDATE catalogue_ingest_jobs SET format = ${format} WHERE id = ${job.id}`;
    return { format, bytes: res.body };
  } catch (err) {
    if (err instanceof JobFailure) throw err;
    await recordFetch(deps.sql, source.id, job.id, 'feed', false, null);
    throw new JobFailure('FETCH_FAILED', `The feed could not be fetched (${fetchReason(err)}).`);
  }
}

async function rowsPhase(
  deps: CatalogueIngestDeps,
  job: JobRow,
  source: SourceRow,
  permission: PermissionRow,
): Promise<number> {
  const { sql } = deps;
  const [limitRow] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'limits.catalogue_import'`;
  const limits = CatalogueImportLimitsSetting.parse(limitRow?.value);
  const input = await readInput(deps, job, source, permission, limits.max_bytes);
  let sheet: { rows: string[][]; lines: number[] };
  try {
    sheet = readSheet(input.format, input.bytes, {
      maxRows: limits.max_rows + 1,
      parseCsv: (t, o) => parseCsv(t, o),
    });
  } catch (err) {
    if (err instanceof SheetError)
      throw new JobFailure(
        err.reason === 'empty'
          ? 'FILE_EMPTY'
          : err.reason === 'too_many_rows'
            ? 'TOO_MANY_ROWS'
            : 'FILE_UNREADABLE',
        err.message,
      );
    throw err;
  }
  const headers = sheet.rows[0]!.map((h) => h.trim().slice(0, 200)).slice(0, 80);
  const stored = CatalogueIngestMapping.safeParse(job.mapping);
  const mapping =
    stored.success && Object.keys(stored.data).length > 0
      ? stored.data
      : suggestIngestMapping(headers);
  const unknownColumn = Object.entries(mapping).find(([, col]) => !headers.includes(col));
  const missing = missingIngestFields(mapping);
  await sql`
    UPDATE catalogue_ingest_jobs SET headers = ${headers}, mapping = ${JSON.stringify(mapping)}::jsonb
     WHERE id = ${job.id}`;
  if (unknownColumn)
    throw new JobFailure(
      'MAPPING_INCOMPLETE',
      `The column "${unknownColumn[1].slice(0, 60)}" is not in the sheet.`,
    );
  if (missing.length)
    throw new JobFailure(
      'MAPPING_INCOMPLETE',
      `Map a column for: ${missing.join(', ').replace(/_/g, ' ')}.`,
    );

  const [cityRow] = await sql<{ cities: string[] }[]>`
    SELECT coalesce(array_agg(DISTINCT city_slug), '{}') AS cities FROM localities`;
  const ctx = {
    categories: CatalogueCategory.options,
    cities: new Set([...limits.cities, ...(cityRow?.cities ?? [])]),
    today: todayInIndia(deps.now?.() ?? new Date()),
    price_city: job.price_city,
    price_observed_on: day(job.price_observed_on),
  };
  const index = new Map(headers.map((h, i) => [h, i]));
  const states: RowState[] = [];
  for (let r = 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r]!;
    const cells: Partial<Record<CatalogueIngestField, string>> = {};
    for (const f of CATALOGUE_INGEST_FIELDS) {
      const col = mapping[f];
      if (col !== undefined) cells[f] = row[index.get(col) ?? -1] ?? '';
    }
    const { values, messages } = normaliseIngestRow(cells, mapping, ctx);
    states.push({ line: sheet.lines[r]!, values, messages });
  }

  checkWithinFile(states);
  await checkCatalogue(sql, states);

  // Group the rows that will be written by product (brand and name).
  const groups = new Map<string, RowState[]>();
  for (const s of states) {
    if (!s.values || s.outcome) continue;
    const k = `${s.values.brand_slug}/${s.values.product_slug}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const counts = { products: 0, variants: 0, prices: 0 };
  for (const rows of groups.values()) {
    const [{ status } = { status: 'running' }] = await sql<{ status: string }[]>`
      SELECT status FROM catalogue_ingest_jobs WHERE id = ${job.id}`;
    if (status === 'cancelled') break;
    if (job.dry_run) {
      counts.products += 1;
      counts.variants += rows.length;
      counts.prices += rows.filter((r) => r.values!.price).length;
      for (const r of rows) await imageRows(sql, job, r, null, permission, source, true);
      continue;
    }
    const wrote = await writeGroup(sql, job, source, permission, rows);
    counts.products += wrote.product ? 1 : 0;
    counts.variants += wrote.variants;
    counts.prices += wrote.prices;
  }

  for (const s of states) {
    s.outcome ??= !s.values
      ? 'error'
      : s.messages.some((m) => m.severity === 'warning')
        ? 'warning'
        : 'ok';
  }
  for (let i = 0; i < states.length; i += 500) {
    const chunk = states.slice(i, i + 500).map((s) => ({
      job_id: job.id,
      row_no: s.line,
      outcome: s.outcome!,
      product_id: s.productId ?? null,
      matched_product_id: s.matched ?? null,
      product_name: s.values?.product_name.slice(0, 120) ?? null,
      messages: s.messages.slice(0, 40),
    }));
    await sql`
      INSERT INTO catalogue_ingest_rows (job_id, row_no, outcome, product_id, matched_product_id,
                                         product_name, messages)
      SELECT x.job_id, x.row_no, x.outcome, x.product_id, x.matched_product_id, x.product_name,
             x.messages
        FROM jsonb_to_recordset(${JSON.stringify(chunk)}::jsonb) AS x(
               job_id uuid, row_no int, outcome text, product_id uuid, matched_product_id uuid,
               product_name text, messages jsonb)
      ON CONFLICT DO NOTHING`;
  }
  const tally = (o: CatalogueIngestRowOutcome) => states.filter((s) => s.outcome === o).length;
  await sql`
    UPDATE catalogue_ingest_jobs
       SET rows_total = ${states.length}, rows_ok = ${tally('ok')}, rows_warned = ${tally('warning')},
           rows_failed = ${tally('error')}, rows_duplicate = ${tally('duplicate')},
           products_created = ${counts.products}, variants_created = ${counts.variants},
           prices_added = ${counts.prices}
     WHERE id = ${job.id}`;
  return states.length;
}

/** Rows of one file that repeat each other or disagree about a product. */
function checkWithinFile(states: RowState[]) {
  const err = (
    s: RowState,
    field: string,
    code: CatalogueIngestMessage['code'],
    message: string,
  ) => {
    s.messages.push({ field, code, severity: 'error', message });
    s.values = null;
  };
  const products = new Map<string, RowState>();
  const variants = new Map<string, number>();
  const gtins = new Map<string, number>();
  const skus = new Map<string, number>();
  for (const s of states) {
    const v = s.values;
    if (!v) continue;
    const pk = `${v.brand_slug}/${v.product_slug}`;
    const first = products.get(pk);
    if (first && first.values && first.values.category !== v.category) {
      err(
        s,
        'category',
        'CONFLICT_IN_FILE',
        `The category differs from row ${first.line} for this product.`,
      );
      continue;
    }
    if (!first) products.set(pk, s);
    const vk = `${pk}/${v.variant_code}`;
    if (variants.has(vk)) {
      err(s, 'maker_sku', 'DUPLICATE_IN_FILE', `This size is also on row ${variants.get(vk)}.`);
      continue;
    }
    variants.set(vk, s.line);
    if (v.gtin) {
      if (gtins.has(v.gtin)) {
        err(s, 'gtin', 'DUPLICATE_IN_FILE', `This barcode is also on row ${gtins.get(v.gtin)}.`);
        continue;
      }
      gtins.set(v.gtin, s.line);
    }
    if (v.maker_sku) {
      const sk = `${v.brand_slug}/${v.maker_sku.toLowerCase()}`;
      if (skus.has(sk)) {
        err(
          s,
          'maker_sku',
          'DUPLICATE_IN_FILE',
          `This maker's code is also on row ${skus.get(sk)}.`,
        );
        continue;
      }
      skus.set(sk, s.line);
    }
  }
}

/** Rows that repeat a catalogue record (duplicate, nothing written) or look like one (warning). */
async function checkCatalogue(sql: Sql, states: RowState[]) {
  const live = states.filter((s) => s.values);
  const gtins = live.map((s) => s.values!.gtin).filter((g): g is string => !!g);
  const byGtin = new Map<string, string>();
  if (gtins.length)
    for (const r of await sql<{ gtin: string; product_id: string }[]>`
      SELECT gtin, product_id FROM catalogue_variants WHERE gtin = ANY(${gtins})`)
      byGtin.set(r.gtin, r.product_id);
  const brands = [...new Set(live.map((s) => s.values!.brand_slug))];
  const existing = new Map<string, string>();
  const skuMap = new Map<string, string>();
  if (brands.length) {
    for (const r of await sql<{ key: string; id: string }[]>`
      SELECT m.slug || '/' || p.slug AS key, p.id FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id WHERE m.slug = ANY(${brands})`)
      existing.set(r.key, r.id);
    for (const r of await sql<{ key: string; product_id: string }[]>`
      SELECT m.slug || '/' || lower(v.maker_sku) AS key, v.product_id FROM catalogue_variants v
        JOIN catalogue_products p ON p.id = v.product_id
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE m.slug = ANY(${brands}) AND v.maker_sku IS NOT NULL`)
      skuMap.set(r.key, r.product_id);
  }
  const similarSeen = new Map<string, string | null>();
  for (const s of live) {
    const v = s.values!;
    const dup = (id: string, why: string) => {
      s.outcome = 'duplicate';
      s.matched = id;
      s.messages.push({
        field: why,
        code: 'ALREADY_IN_CATALOGUE',
        severity: 'warning',
        message:
          why === 'gtin'
            ? 'This barcode is already in the catalogue; nothing was written. Correct the product there.'
            : why === 'maker_sku'
              ? "This maker's code is already in the catalogue; nothing was written."
              : 'This brand already has a product with this name; nothing was written. Add sizes on its page.',
      });
    };
    if (v.brand_slug === DEMO_MAKER) {
      s.messages.push({
        field: 'brand',
        code: 'REQUIRED',
        severity: 'error',
        message: 'The demo brand cannot be imported.',
      });
      s.values = null;
      continue;
    }
    if (v.gtin && byGtin.has(v.gtin)) dup(byGtin.get(v.gtin)!, 'gtin');
    else if (v.maker_sku && skuMap.has(`${v.brand_slug}/${v.maker_sku.toLowerCase()}`))
      dup(skuMap.get(`${v.brand_slug}/${v.maker_sku.toLowerCase()}`)!, 'maker_sku');
    else if (existing.has(`${v.brand_slug}/${v.product_slug}`))
      dup(existing.get(`${v.brand_slug}/${v.product_slug}`)!, 'product_name');
    if (s.outcome) continue;
    const key = `${v.category}/${v.product_name.toLowerCase()}`;
    if (!similarSeen.has(key)) {
      const [hit] = await sql<{ id: string; name: string }[]>`
        SELECT p.id, p.name FROM catalogue_products p
         WHERE p.category = ${v.category} AND p.status = 'active' AND p.merged_into_id IS NULL
           AND similarity(lower(p.name), lower(${v.product_name})) >= ${SIMILAR_NAME}
         ORDER BY similarity(lower(p.name), lower(${v.product_name})) DESC LIMIT 1`;
      similarSeen.set(key, hit?.id ?? null);
      if (hit) {
        s.matched = hit.id;
        s.messages.push({
          field: 'product_name',
          code: 'POSSIBLE_DUPLICATE',
          severity: 'warning',
          message: `Looks like "${hit.name.slice(0, 60)}" already in the catalogue; merge it in review if it is the same.`,
        });
      }
    }
  }
}

async function writeGroup(
  sql: Sql,
  job: JobRow,
  source: SourceRow,
  permission: PermissionRow,
  rows: RowState[],
): Promise<{ product: boolean; variants: number; prices: number }> {
  const first = rows[0]!.values!;
  return sql.begin(async (tx) => {
    let [maker] = await tx<{ id: string }[]>`
      SELECT id FROM catalogue_makers WHERE slug = ${first.brand_slug}`;
    maker ??= (
      await tx<{ id: string }[]>`
        INSERT INTO catalogue_makers (slug, name) VALUES (${first.brand_slug}, ${first.brand.slice(0, 120)})
        ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id`
    )[0]!;
    const [product] = await tx<{ id: string }[]>`
      INSERT INTO catalogue_products (maker_id, slug, name, category, styles, description, source_id,
                                      supplier_id, created_by_staff)
      VALUES (${maker.id}, ${first.product_slug}, ${first.product_name}, ${first.category},
              ${first.styles}, ${first.description}, ${source.id}, ${source.supplier_id},
              ${job.created_by_staff})
      ON CONFLICT (maker_id, slug) DO NOTHING RETURNING id`;
    if (!product) {
      for (const r of rows) {
        r.outcome = 'duplicate';
        r.messages.push({
          field: 'product_name',
          code: 'ALREADY_IN_CATALOGUE',
          severity: 'warning',
          message: 'This brand already has a product with this name; nothing was written.',
        });
      }
      return { product: false, variants: 0, prices: 0 };
    }
    await tx`
      INSERT INTO catalogue_product_events (product_id, version, kind, staff_id, reason, changes)
      VALUES (${product.id}, 1, 'imported', ${job.created_by_staff},
              ${`Imported by catalogue import ${job.id}`},
              ${JSON.stringify({ job_id: job.id, source_id: source.id, rows: rows.map((r) => r.line) })}::jsonb)`;
    await provenance(tx, product.id, null, first, source.id, job.id, rows[0]!.line, [
      'brand',
      'product_name',
      'category',
      'styles',
      'description',
    ]);
    let variants = 0;
    let prices = 0;
    const evidenceName = job.file_name ?? job.feed_url ?? 'feed';
    for (const r of rows) {
      const v = r.values!;
      const evidence = `Supplier sheet "${evidenceName.slice(0, 120)}", import ${job.id.slice(0, 8)}, row ${r.line}`;
      const [variant] = await tx<{ id: string }[]>`
        INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                        front_access, size_provenance, size_evidence_ref, maker_sku,
                                        gtin)
        VALUES (${product.id}, ${v.variant_code}, ${v.variant_label}, ${v.width_mm}, ${v.depth_mm},
                ${v.height_mm}, ${v.front_access}, 'supplier_stated', ${evidence.slice(0, 300)},
                ${v.maker_sku}, ${v.gtin})
        RETURNING id`;
      variants += 1;
      await provenance(tx, product.id, variant!.id, v, source.id, job.id, r.line, [
        'maker_sku',
        'variant_label',
        'width_mm',
        'depth_mm',
        'height_mm',
        'gtin',
        'front_access',
        'price',
      ]);
      if (v.price) {
        await tx`
          INSERT INTO catalogue_prices (variant_id, amount_paise, currency, city, observed_on, source,
                                        source_ref, price_type, source_id, ingest_job_id)
          VALUES (${variant!.id}, ${v.price.paise}, 'INR', ${v.price.city},
                  ${v.price.observed_on}::date, ${source.name.slice(0, 120)},
                  ${`Catalogue import ${job.id}, row ${r.line}`}, ${v.price.type}, ${source.id},
                  ${job.id})`;
        prices += 1;
      }
      r.productId = product.id;
      await imageRows(tx, job, r, product.id, permission, source, false);
    }
    return { product: true, variants, prices };
  });
}

async function provenance(
  tx: TransactionSql,
  productId: string,
  variantId: string | null,
  v: IngestRowValues,
  sourceId: string,
  jobId: string,
  line: number,
  fields: readonly string[],
) {
  for (const field of fields) {
    const how = v.how[field];
    if (!how) continue;
    const o = v.origin[field] ?? { column: null, raw: null };
    await tx`
      INSERT INTO catalogue_field_provenance (product_id, variant_id, field, source_id, job_id,
                                              row_no, source_column, raw_value, how)
      VALUES (${productId}, ${variantId}, ${field}, ${sourceId}, ${jobId}, ${line},
              ${o.column?.slice(0, 120) ?? null}, ${o.raw?.slice(0, 200) ?? null}, ${how})
      ON CONFLICT (product_id, variant_id, field) DO UPDATE
        SET source_id = EXCLUDED.source_id, job_id = EXCLUDED.job_id, row_no = EXCLUDED.row_no,
            source_column = EXCLUDED.source_column, raw_value = EXCLUDED.raw_value,
            how = EXCLUDED.how, recorded_at = now()`;
  }
}

/** One photo row per address: waiting, or refused now with the reason (never fetched). */
async function imageRows(
  exec: Sql | TransactionSql,
  job: JobRow,
  r: RowState,
  productId: string | null,
  permission: PermissionRow,
  source: SourceRow,
  dryRun: boolean,
) {
  for (const url of r.values!.image_urls) {
    let status = 'pending';
    let reason: CatalogueIngestImageReason | null = null;
    if (dryRun) {
      status = 'skipped';
      reason = 'DRY_RUN';
    } else if (!permission.allow_download || !permission.allow_server_fetch) {
      status = 'refused';
      reason = 'NOT_LICENSED';
    } else if (!source.fetch_base_url) {
      status = 'refused';
      reason = 'NO_FETCH_ADDRESS';
    } else if (!fetchAllowed(source, url)) {
      status = 'refused';
      reason = 'HOST_NOT_ALLOWED';
    }
    if (status === 'refused' && reason === 'NOT_LICENSED')
      r.messages.push({
        field: 'image_urls',
        code: 'IMAGE_NOT_LICENSED',
        severity: 'warning',
        message: 'Photo not fetched: the written permission does not allow Tatva to download it.',
      });
    await exec`
      INSERT INTO catalogue_ingest_images (job_id, row_no, product_id, url, status, reason,
                                           permission_id, created_at)
      VALUES (${job.id}, ${r.line}, ${productId}, ${url.slice(0, 500)}, ${status}, ${reason},
              ${status === 'pending' ? permission.id : null}, clock_timestamp())`;
  }
}

// ---------------------------------------------------------------------------------------------
// Photos

/** Returns true when the run paused for the hourly limit (and re-queued itself). */
async function imagesPhase(
  deps: CatalogueIngestDeps,
  job: JobRow,
  source: SourceRow,
  data: CatalogueIngestData,
): Promise<boolean> {
  const { sql } = deps;
  const pending = await sql<{ id: string; url: string; product_id: string | null }[]>`
    SELECT id, url, product_id FROM catalogue_ingest_images
     WHERE job_id = ${job.id} AND status = 'pending' ORDER BY row_no, created_at, id`;
  const mark = (
    id: string,
    status: string,
    reason: CatalogueIngestImageReason | null,
    fileId: string | null = null,
  ) =>
    sql`UPDATE catalogue_ingest_images SET status = ${status}, reason = ${reason}, file_id = ${fileId}
         WHERE id = ${id}`;
  for (const img of pending) {
    const [{ status } = { status: 'running' }] = await sql<{ status: string }[]>`
      SELECT status FROM catalogue_ingest_jobs WHERE id = ${job.id}`;
    if (status === 'cancelled') {
      await sql`UPDATE catalogue_ingest_images SET status = 'skipped', reason = 'CANCELLED'
                 WHERE job_id = ${job.id} AND status = 'pending'`;
      return false;
    }
    // Re-read the permission and the source before every fetch: a revoke stops the rest now.
    const fresh = await loadSource(sql, source.id);
    const permission = await currentPermission(sql, source.id);
    if (
      !fresh ||
      fresh.status !== 'active' ||
      !permission ||
      !permission.allow_download ||
      !permission.allow_server_fetch
    ) {
      await sql`UPDATE catalogue_ingest_images SET status = 'refused', reason = 'PERMISSION_ENDED'
                 WHERE job_id = ${job.id} AND status = 'pending'`;
      return false;
    }
    if (!img.product_id || !fetchAllowed(fresh, img.url)) {
      await mark(img.id, 'refused', 'HOST_NOT_ALLOWED');
      continue;
    }
    const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM catalogue_product_images WHERE product_id = ${img.product_id}`;
    if (n >= PRODUCT_IMAGE_MAX) {
      await mark(img.id, 'refused', 'PRODUCT_IMAGE_LIMIT');
      continue;
    }
    const budget = await fetchBudget(sql, fresh);
    if (budget.left <= 0) {
      await sql`UPDATE catalogue_ingest_jobs SET status = 'waiting_rate_limit' WHERE id = ${job.id}`;
      await deps.requeue(
        { jobId: job.id, continuation: (data.continuation ?? 0) + 1 },
        job.attempts,
        budget.freeInMs,
      );
      return true;
    }
    let bytes: Uint8Array;
    try {
      const res = await safeFetch(
        img.url,
        { method: 'GET', headers: { accept: 'image/jpeg, image/png, image/webp' } },
        safety(fresh.fetch_base_url!, IMAGE_MAX_BYTES, IMAGE_TIMEOUT_MS),
        deps.fetchImpl ?? pinnedFetch,
      );
      await recordFetch(sql, fresh.id, job.id, 'image', res.status < 400, res.status);
      if (res.status >= 400) {
        await mark(img.id, 'failed', 'HTTP_ERROR');
        continue;
      }
      bytes = res.body;
    } catch (err) {
      await recordFetch(sql, fresh.id, job.id, 'image', false, null);
      await mark(img.id, 'failed', fetchReason(err));
      continue;
    }
    const mime = sniffImage(bytes);
    if (!mime || bytes.length === 0) {
      await mark(img.id, 'failed', 'NOT_AN_IMAGE');
      continue;
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const [known] = await sql<{ id: string }[]>`
      SELECT id FROM files WHERE sha256 = ${sha256} AND deleted_at IS NULL
         AND purpose = 'library_asset' ORDER BY created_at LIMIT 1`;
    let fileId = known?.id ?? null;
    if (!fileId) {
      fileId = randomUUID();
      const key = keys.incoming(fileId);
      await deps.storage.write(key, Buffer.from(bytes), mime);
      const rights = RightsRecord.parse(
        Object.fromEntries(
          Object.entries({
            author: (fresh.supplier_name ?? fresh.name).slice(0, 200),
            attribution_text: permission.attribution_text ?? undefined,
            pulled_at: new Date().toISOString(),
            expires_at: permission.expires_on
              ? new Date(`${day(permission.expires_on)}T18:29:59Z`).toISOString()
              : undefined,
            allowed_ai_features: false,
            allowed_ai_training: permission.allow_ai_training,
            hotlink_only: false,
            model_release: { present: false },
            restrictions: `Catalogue supplier photo under written permission ${permission.id}; import ${job.id}.`,
          }).filter(([, v]) => v !== undefined),
        ),
      );
      await sql`
        INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, sha256,
                           moderation_status, upload_completed_at, source_kind, rights)
        VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${key}, ${mime},
                ${bytes.length}, ${sha256}, 'pending', now(), 'licensed', ${JSON.stringify(rights)}::jsonb)`;
      await deps.enqueueProcess(fileId);
    }
    await attach(sql, job, img.product_id, fileId, permission.id);
    await mark(img.id, known ? 'duplicate' : 'stored', null, fileId);
  }
  return false;
}

async function attach(
  sql: Sql,
  job: JobRow,
  productId: string,
  fileId: string,
  permissionId: string,
) {
  await sql.begin(async (tx) => {
    const [p] = await tx<{ name: string; n: number }[]>`
      SELECT p.name, (SELECT count(*)::int FROM catalogue_product_images i WHERE i.product_id = p.id) AS n
        FROM catalogue_products p WHERE p.id = ${productId} FOR UPDATE`;
    if (!p) return;
    const alt = p.name.length >= 3 ? p.name.slice(0, 200) : `${p.name} photo`;
    const inserted = await tx<{ id: string }[]>`
      INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text, position,
                                            created_by_staff)
      VALUES (${productId}, ${fileId}, ${permissionId}, ${alt}, ${Math.min(p.n, 19)},
              ${job.created_by_staff})
      ON CONFLICT (product_id, file_id) DO NOTHING RETURNING id`;
    if (!inserted[0]) return;
    const [v] = await tx<{ version: number }[]>`
      UPDATE catalogue_products SET version = version + 1 WHERE id = ${productId} RETURNING version`;
    await tx`
      INSERT INTO catalogue_product_events (product_id, version, kind, staff_id, reason, changes)
      VALUES (${productId}, ${v!.version}, 'image_added', ${job.created_by_staff},
              ${`Photo fetched by catalogue import ${job.id}`},
              ${JSON.stringify({ image_id: inserted[0].id, job_id: job.id })}::jsonb)`;
  });
}
