import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CatalogueIngestMapping,
  isPublicFetchUrl,
  type AdminCatalogueIngestImage,
  type AdminCatalogueIngestJob,
  type AdminCatalogueIngestJobList,
  type AdminCatalogueIngestReport,
  type AdminCatalogueIngestRow,
  type AdminCatalogueRights,
  type AdminCatalogueRightsRow,
  type CatalogueImagesRemoved,
  type CatalogueSheetPreview,
  type PreviewCatalogueSheet,
  type RetryCatalogueIngest,
  type StartCatalogueFeedIngest,
  type StartCatalogueSheetIngest,
  type StartSupplierImport,
  SUPPLIER_RIGHTS_STATEMENT,
} from '@tatva/contracts';
import { missingIngestFields, parseCsv, suggestIngestMapping } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import {
  CATALOGUE_INGEST_JOB,
  catalogueIngestJobId,
  readSheet,
  SheetError,
  sheetFormat,
  type CatalogueIngestData,
  type SheetFormat,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, MAINTENANCE_JOBS } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { permissionCurrent, recordEvent, TODAY_IN_INDIA } from './catalogue-rules';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: Instant | null) => (v === null ? null : iso(v));
const day = (v: Instant) => (typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

/** A permission counts as "expiring" this many days before its end date (rights page). */
const EXPIRING_WITHIN_DAYS = 30;

interface JobRow {
  id: string;
  kind: 'sheet' | 'feed';
  source_id: string;
  source_name: string;
  supplier_name: string | null;
  status: AdminCatalogueIngestJob['status'];
  format: SheetFormat | null;
  file_name: string | null;
  feed_url: string | null;
  content_sha256: string | null;
  dry_run: boolean;
  mapping: unknown;
  headers: string[];
  price_city: string | null;
  price_observed_on: Instant | null;
  attempts: number;
  rows_total: number;
  rows_ok: number;
  rows_warned: number;
  rows_failed: number;
  rows_duplicate: number;
  products_created: number;
  variants_created: number;
  prices_added: number;
  images_stored: number;
  images_pending: number;
  images_refused: number;
  images_failed: number;
  error_code: AdminCatalogueIngestJob['error_code'];
  error_detail: string | null;
  has_payload: boolean;
  reason: string;
  created_at: Instant;
  started_at: Instant | null;
  finished_at: Instant | null;
}

interface SourceCheck {
  id: string;
  kind: string;
  status: string;
  supplier_status: string | null;
  fetch_base_url: string | null;
  permission_id: string | null;
  allow_server_fetch: boolean | null;
}

/**
 * EC-005 (TATVA-DOCS/36 Prompt 005; D-EC-05): catalogue ingestion from the console. A supplier
 * sheet (CSV or Excel) or a permitted feed becomes a J-40 job for one source; this service checks
 * the source's written permission before anything is queued, holds the sheet on the job, and
 * reads back the import history, the row and photo report, and the rights page (EC-A-04,
 * EC-A-05). It never fetches anything itself: only the worker fetches, and only a feed or photo
 * under the source's own address with the permission's "server may fetch" use.
 */
@Injectable()
export class CatalogueIngestService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  // Reading a sheet ------------------------------------------------------------------------------

  private async readUpload(fileName: string, contentBase64: string) {
    const limits = await this.settings.get(
      SETTING.catalogueImport.key,
      SETTING.catalogueImport.schema,
    );
    const bytes = Buffer.from(contentBase64, 'base64');
    if (bytes.length > limits.max_bytes)
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: limits.max_bytes, bytes: bytes.length });
    const format = sheetFormat(fileName, bytes);
    if (!format || format === 'json')
      throw new ApiError('CATALOGUE_INGEST_FILE', { reason: 'format' });
    try {
      const sheet = readSheet(format, bytes, {
        maxRows: limits.max_rows + 1,
        parseCsv: (t, o) => parseCsv(t, o),
      });
      return { bytes, format, sheet };
    } catch (err) {
      if (err instanceof SheetError)
        throw new ApiError('CATALOGUE_INGEST_FILE', { reason: err.reason, message: err.message });
      throw err;
    }
  }

  async preview(
    staff: StaffActor,
    body: PreviewCatalogueSheet,
    reason: string,
  ): Promise<CatalogueSheetPreview> {
    const { bytes, format, sheet } = await this.readUpload(body.file_name, body.content_base64);
    const headers = sheet.rows[0]!.map((h) => h.trim().slice(0, 200)).slice(0, 80);
    const suggested = suggestIngestMapping(headers);
    await this.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.ingest_preview',
        entityType: 'catalogue_ingest_preview',
        entityId: null,
        after: {
          file_name: body.file_name,
          content_sha256: createHash('sha256').update(bytes).digest('hex'),
          rows: sheet.rows.length - 1,
        },
      });
    });
    return {
      format,
      headers,
      sample: sheet.rows.slice(1, 6).map((r) => r.slice(0, 80).map((c) => c.slice(0, 200))),
      rows_total: sheet.rows.length - 1,
      suggested_mapping: suggested,
      missing: missingIngestFields(suggested),
    };
  }

  // Permission checks ----------------------------------------------------------------------------

  /**
   * The refusal for importing from the source now (D-EC-05), or the source. A feed also needs the
   * permission's fetch use, a fetch address on the source, and the feed under that address.
   */
  private async checkSource(
    exec: Pick<Tx, 'execute'>,
    sourceId: string,
    feedUrl: string | null,
  ): Promise<SourceCheck> {
    const [s] = (await exec.execute(sql`
      SELECT s.id, s.kind, s.status, su.status AS supplier_status, s.fetch_base_url,
             cp.id AS permission_id, cp.allow_server_fetch
        FROM catalogue_sources s
        LEFT JOIN catalogue_suppliers su ON su.id = s.supplier_id
        LEFT JOIN LATERAL (
          SELECT id, allow_server_fetch FROM catalogue_source_permissions cp
           WHERE cp.source_id = s.id AND ${permissionCurrent('cp')}
           ORDER BY (cp.allow_server_fetch) DESC, cp.created_at DESC LIMIT 1) cp ON TRUE
       WHERE s.id = ${sourceId}`)) as unknown as SourceCheck[];
    if (!s) throw new ApiError('NOT_FOUND');
    const refuse = (reason: string) => new ApiError('CATALOGUE_INGEST_NOT_PERMITTED', { reason });
    if (s.kind === 'tatva_own') throw refuse('tatva_own');
    if (
      s.status !== 'active' ||
      (s.supplier_status && ['paused', 'ended'].includes(s.supplier_status))
    )
      throw refuse('source_not_active');
    if (!s.permission_id) throw refuse('no_permission');
    if (feedUrl !== null) {
      if (!s.allow_server_fetch) throw refuse('no_fetch_use');
      if (!s.fetch_base_url) throw refuse('no_fetch_address');
      if (!feedUrl.startsWith(s.fetch_base_url) || !isPublicFetchUrl(s.fetch_base_url))
        throw refuse('outside_fetch_address');
    }
    return s;
  }

  private async enqueue(jobId: string, attempt: number) {
    const data: CatalogueIngestData = { jobId };
    await this.maintenance.add(CATALOGUE_INGEST_JOB, data, {
      jobId: catalogueIngestJobId(jobId, attempt),
      attempts: 1,
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }

  private mappingColumnsKnown(mapping: CatalogueIngestMapping | undefined, headers: string[]) {
    if (!mapping) return;
    const unknown = Object.entries(mapping).find(([, col]) => !headers.includes(col));
    if (unknown)
      throw new ApiError('VALIDATION_FAILED', {
        field: `mapping.${unknown[0]}`,
        reason: 'column_not_in_sheet',
      });
  }

  // Starting -------------------------------------------------------------------------------------

  async startSheet(
    staff: StaffActor,
    body: StartCatalogueSheetIngest,
    reason: string,
  ): Promise<AdminCatalogueIngestJob> {
    await this.checkSource(this.db, body.source_id, null);
    const { bytes, format, sheet } = await this.readUpload(body.file_name, body.content_base64);
    this.mappingColumnsKnown(
      body.mapping,
      sheet.rows[0]!.map((h) => h.trim()),
    );
    const sha = createHash('sha256').update(bytes).digest('hex');
    const id = await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_ingest_jobs (source_id, kind, format, file_name, content_sha256,
                                           payload, mapping, price_city, price_observed_on, dry_run,
                                           attempts, created_by_staff, reason)
        VALUES (${body.source_id}, 'sheet', ${format}, ${body.file_name}, ${sha}, ${bytes},
                ${JSON.stringify(body.mapping ?? {})}::jsonb, ${body.price_city ?? null},
                ${body.price_observed_on ?? null}, ${body.dry_run}, 1, ${staff.staffId},
                ${reason.slice(0, 500)})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.ingest_start',
        entityType: 'catalogue_ingest_job',
        entityId: row!.id,
        after: {
          kind: 'sheet',
          source_id: body.source_id,
          file_name: body.file_name,
          content_sha256: sha,
          dry_run: body.dry_run,
        },
      });
      return row!.id;
    });
    await this.enqueue(id, 1);
    return this.job(id);
  }

  async startFeed(
    staff: StaffActor,
    body: StartCatalogueFeedIngest,
    reason: string,
  ): Promise<AdminCatalogueIngestJob> {
    await this.checkSource(this.db, body.source_id, body.feed_url);
    const id = await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_ingest_jobs (source_id, kind, feed_url, mapping, price_city,
                                           price_observed_on, dry_run, attempts, created_by_staff,
                                           reason)
        VALUES (${body.source_id}, 'feed', ${body.feed_url},
                ${JSON.stringify(body.mapping ?? {})}::jsonb, ${body.price_city ?? null},
                ${body.price_observed_on ?? null}, ${body.dry_run}, 1, ${staff.staffId},
                ${reason.slice(0, 500)})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.ingest_start',
        entityType: 'catalogue_ingest_job',
        entityId: row!.id,
        after: {
          kind: 'feed',
          source_id: body.source_id,
          feed_url: body.feed_url,
          dry_run: body.dry_run,
        },
      });
      return row!.id;
    });
    await this.enqueue(id, 1);
    return this.job(id);
  }

  // Retry and cancel -----------------------------------------------------------------------------

  async retry(
    staff: StaffActor,
    id: string,
    body: RetryCatalogueIngest,
    reason: string,
  ): Promise<AdminCatalogueIngestJob> {
    const attempt = await this.db.transaction(async (tx) => {
      const [j] = (await tx.execute(sql`
        SELECT id, source_id, kind, status, dry_run, headers, attempts, feed_url,
               payload IS NOT NULL AS has_payload
          FROM catalogue_ingest_jobs WHERE id = ${id} FOR UPDATE`)) as unknown as {
        id: string;
        source_id: string;
        kind: 'sheet' | 'feed';
        status: string;
        dry_run: boolean;
        headers: string[];
        attempts: number;
        feed_url: string | null;
        has_payload: boolean;
      }[];
      if (!j) throw new ApiError('NOT_FOUND');
      if (!this.canRetry(j.status, j.dry_run, j.kind, j.has_payload))
        throw new ApiError('CATALOGUE_INGEST_STATE', { status: j.status });
      await this.checkSource(tx, j.source_id, j.kind === 'feed' ? j.feed_url : null);
      if (body.mapping && j.headers.length) this.mappingColumnsKnown(body.mapping, j.headers);
      await tx.execute(sql`DELETE FROM catalogue_ingest_rows WHERE job_id = ${id}`);
      await tx.execute(sql`DELETE FROM catalogue_ingest_images WHERE job_id = ${id}`);
      const next = j.attempts + 1;
      await tx.execute(sql`
        UPDATE catalogue_ingest_jobs
           SET status = 'queued', attempts = ${next}, error_code = NULL, error_detail = NULL,
               rows_total = 0, rows_ok = 0, rows_warned = 0, rows_failed = 0, rows_duplicate = 0,
               products_created = 0, variants_created = 0, prices_added = 0, started_at = NULL,
               finished_at = NULL,
               mapping = CASE WHEN ${body.mapping !== undefined}
                              THEN ${JSON.stringify(body.mapping ?? {})}::jsonb ELSE mapping END,
               dry_run = coalesce(${body.dry_run ?? null}::boolean, dry_run)
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.ingest_retry',
        entityType: 'catalogue_ingest_job',
        entityId: id,
        before: { status: j.status, dry_run: j.dry_run },
        after: { attempt: next, dry_run: body.dry_run ?? j.dry_run, mapping: body.mapping ?? null },
      });
      return next;
    });
    await this.enqueue(id, attempt);
    return this.job(id);
  }

  async cancel(staff: StaffActor, id: string, reason: string): Promise<AdminCatalogueIngestJob> {
    await this.db.transaction(async (tx) => {
      const [j] = (await tx.execute(sql`
        SELECT status FROM catalogue_ingest_jobs WHERE id = ${id} FOR UPDATE`)) as unknown as {
        status: string;
      }[];
      if (!j) throw new ApiError('NOT_FOUND');
      if (!['queued', 'running', 'waiting_rate_limit'].includes(j.status))
        throw new ApiError('CATALOGUE_INGEST_STATE', { status: j.status });
      await tx.execute(sql`
        UPDATE catalogue_ingest_jobs SET status = 'cancelled', finished_at = now() WHERE id = ${id}`);
      await tx.execute(sql`
        UPDATE catalogue_ingest_images SET status = 'skipped', reason = 'CANCELLED'
         WHERE job_id = ${id} AND status = 'pending'`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.ingest_cancel',
        entityType: 'catalogue_ingest_job',
        entityId: id,
        before: { status: j.status },
        after: { status: 'cancelled' },
      });
    });
    return this.job(id);
  }

  private canRetry(status: string, dryRun: boolean, kind: string, hasPayload: boolean): boolean {
    const input = kind === 'feed' || hasPayload;
    return (
      input && (status === 'failed' || status === 'cancelled' || (status === 'completed' && dryRun))
    );
  }

  // Reading --------------------------------------------------------------------------------------

  private jobSelect(where: ReturnType<typeof sql>) {
    return sql`
      SELECT j.id, j.kind, j.source_id, s.name AS source_name, su.name AS supplier_name, j.status,
             j.format, j.file_name, j.feed_url, j.content_sha256, j.dry_run, j.mapping, j.headers,
             j.price_city, j.price_observed_on, j.attempts, j.rows_total, j.rows_ok, j.rows_warned,
             j.rows_failed, j.rows_duplicate, j.products_created, j.variants_created,
             j.prices_added, j.error_code, j.error_detail, j.payload IS NOT NULL AS has_payload,
             j.reason, j.created_at, j.started_at, j.finished_at,
             (SELECT count(*)::int FROM catalogue_ingest_images i
               WHERE i.job_id = j.id AND i.status IN ('stored', 'duplicate')) AS images_stored,
             (SELECT count(*)::int FROM catalogue_ingest_images i
               WHERE i.job_id = j.id AND i.status = 'pending') AS images_pending,
             (SELECT count(*)::int FROM catalogue_ingest_images i
               WHERE i.job_id = j.id AND i.status = 'refused') AS images_refused,
             (SELECT count(*)::int FROM catalogue_ingest_images i
               WHERE i.job_id = j.id AND i.status = 'failed') AS images_failed
        FROM catalogue_ingest_jobs j
        JOIN catalogue_sources s ON s.id = j.source_id
        LEFT JOIN catalogue_suppliers su ON su.id = s.supplier_id
       WHERE ${where}`;
  }

  private jobOut(r: JobRow): AdminCatalogueIngestJob {
    const mapping = CatalogueIngestMapping.safeParse(r.mapping);
    return {
      id: r.id,
      kind: r.kind,
      source_id: r.source_id,
      source_name: r.source_name,
      supplier_name: r.supplier_name,
      status: r.status,
      format: r.format,
      file_name: r.file_name,
      feed_url: r.feed_url,
      content_sha256: r.content_sha256,
      dry_run: r.dry_run,
      mapping: mapping.success ? mapping.data : {},
      headers: r.headers,
      price_city: r.price_city,
      price_observed_on: r.price_observed_on === null ? null : day(r.price_observed_on),
      attempts: r.attempts,
      rows_total: r.rows_total,
      rows_ok: r.rows_ok,
      rows_warned: r.rows_warned,
      rows_failed: r.rows_failed,
      rows_duplicate: r.rows_duplicate,
      products_created: r.products_created,
      variants_created: r.variants_created,
      prices_added: r.prices_added,
      images_stored: r.images_stored,
      images_pending: r.images_pending,
      images_refused: r.images_refused,
      images_failed: r.images_failed,
      error_code: r.error_code,
      error_detail: r.error_detail,
      can_retry: this.canRetry(r.status, r.dry_run, r.kind, r.has_payload),
      can_cancel: ['queued', 'running', 'waiting_rate_limit'].includes(r.status),
      reason: r.reason,
      created_at: iso(r.created_at),
      started_at: isoOrNull(r.started_at),
      finished_at: isoOrNull(r.finished_at),
    };
  }

  async job(id: string): Promise<AdminCatalogueIngestJob> {
    const [row] = (await this.db.execute(this.jobSelect(sql`j.id = ${id}`))) as unknown as JobRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return this.jobOut(row);
  }

  async jobs(): Promise<AdminCatalogueIngestJobList> {
    const rows = (await this.db.execute(
      sql`${this.jobSelect(sql`TRUE`)} ORDER BY j.created_at DESC, j.id DESC LIMIT 100`,
    )) as unknown as JobRow[];
    return { data: rows.map((r) => this.jobOut(r)) };
  }

  async report(id: string): Promise<AdminCatalogueIngestReport> {
    const job = await this.job(id);
    const rows = (await this.db.execute(sql`
      SELECT row_no AS row, outcome, product_id, matched_product_id, product_name, messages
        FROM catalogue_ingest_rows WHERE job_id = ${id} ORDER BY row_no LIMIT 5000`)) as unknown as AdminCatalogueIngestRow[];
    const images = (await this.db.execute(sql`
      SELECT id, row_no AS row, product_id, url, status, reason, file_id
        FROM catalogue_ingest_images WHERE job_id = ${id}
       ORDER BY row_no, created_at LIMIT 2000`)) as unknown as AdminCatalogueIngestImage[];
    return { job, rows, images };
  }

  // Rights (EC-A-05) -----------------------------------------------------------------------------

  async rights(): Promise<AdminCatalogueRights> {
    const rows = (await this.db.execute(sql`
      SELECT cp.id AS permission_id, cp.source_id, s.name AS source_name,
             su.name AS supplier_name, cp.granted_on, cp.expires_on, cp.revoked_at,
             cp.removal_terms, cp.allow_server_fetch,
             cp.granted_on > ${TODAY_IN_INDIA} AS not_started,
             CASE WHEN cp.expires_on IS NULL THEN NULL
                  ELSE (cp.expires_on - ${TODAY_IN_INDIA})::int END AS days_left,
             (SELECT count(*)::int FROM catalogue_products p WHERE p.source_id = cp.source_id) AS products,
             (SELECT count(*)::int FROM catalogue_products p
               WHERE p.source_id = cp.source_id AND p.review_state = 'approved') AS approved_products,
             (SELECT count(*)::int FROM catalogue_product_images i WHERE i.permission_id = cp.id) AS images
        FROM catalogue_source_permissions cp
        JOIN catalogue_sources s ON s.id = cp.source_id
        LEFT JOIN catalogue_suppliers su ON su.id = s.supplier_id
       ORDER BY (cp.revoked_at IS NULL) DESC, cp.expires_on ASC NULLS LAST, cp.created_at DESC
       LIMIT 500`)) as unknown as (Omit<
      AdminCatalogueRightsRow,
      'state' | 'granted_on' | 'expires_on' | 'revoked_at'
    > & {
      granted_on: Instant;
      expires_on: Instant | null;
      revoked_at: Instant | null;
      not_started: boolean;
    })[];
    return {
      expiring_within_days: EXPIRING_WITHIN_DAYS,
      data: rows.map((r) => ({
        permission_id: r.permission_id,
        source_id: r.source_id,
        source_name: r.source_name,
        supplier_name: r.supplier_name,
        state: r.revoked_at
          ? 'revoked'
          : r.not_started
            ? 'not_started'
            : r.days_left !== null && r.days_left < 0
              ? 'expired'
              : r.days_left !== null && r.days_left <= EXPIRING_WITHIN_DAYS
                ? 'expiring'
                : 'current',
        granted_on: day(r.granted_on),
        expires_on: r.expires_on === null ? null : day(r.expires_on),
        days_left: r.days_left,
        revoked_at: isoOrNull(r.revoked_at),
        removal_terms: r.removal_terms,
        allow_server_fetch: r.allow_server_fetch,
        products: r.products,
        approved_products: r.approved_products,
        images: r.images,
      })),
    };
  }

  /**
   * Removes the product photos held under a permission that no longer counts (revoked or ended),
   * as the removal terms ask. The files stay for the audit trail; each product's history records
   * the removal. A permission still in force is refused: revoke it first.
   */
  async removeImages(
    staff: StaffActor,
    permissionId: string,
    reason: string,
  ): Promise<CatalogueImagesRemoved> {
    return this.db.transaction(async (tx) => {
      const [p] = (await tx.execute(sql`
        SELECT cp.id, ${permissionCurrent('cp')} AS current
          FROM catalogue_source_permissions cp WHERE cp.id = ${permissionId}`)) as unknown as {
        id: string;
        current: boolean;
      }[];
      if (!p) throw new ApiError('NOT_FOUND');
      if (p.current) throw new ApiError('INVALID_STATE', { reason: 'permission_in_force' });
      const removed = (await tx.execute(sql`
        DELETE FROM catalogue_product_images WHERE permission_id = ${permissionId}
        RETURNING id, product_id, file_id`)) as unknown as {
        id: string;
        product_id: string;
        file_id: string;
      }[];
      const byProduct = new Map<string, string[]>();
      for (const r of removed)
        byProduct.set(r.product_id, [...(byProduct.get(r.product_id) ?? []), r.id]);
      for (const [productId, ids] of byProduct)
        await recordEvent(tx, {
          productId,
          kind: 'image_removed',
          staffId: staff.staffId,
          reason,
          changes: { image_ids: ids, permission_id: permissionId },
        });
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.permission_images_remove',
        entityType: 'catalogue_source_permission',
        entityId: permissionId,
        after: { removed: removed.length, products: byProduct.size },
      });
      return { permission_id: permissionId, removed: removed.length };
    });
  }

  // EC-017 supplier self-upload (EC-SU-03, EC-SU-04; D-EC-1704) -------------------------------------

  /**
   * The same column reading as staff get, for a supplier member. Writes one audit row naming the
   * member; the file itself is not kept.
   */
  async previewForSupplier(
    member: SupplierUploader,
    body: PreviewCatalogueSheet,
  ): Promise<CatalogueSheetPreview> {
    const { bytes, sheet } = await this.readUpload(body.file_name, body.content_base64);
    const headers = sheet.rows[0]!.map((h) => h.trim().slice(0, 200)).slice(0, 80);
    const suggested = suggestIngestMapping(headers);
    await this.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: member.userId },
        action: 'supplier.import_preview',
        entityType: 'catalogue_supplier',
        entityId: member.supplierId,
        after: {
          file_name: body.file_name,
          content_sha256: createHash('sha256').update(bytes).digest('hex'),
          rows: sheet.rows.length - 1,
        },
      });
    });
    return {
      format: sheetFormat(body.file_name, bytes) as CatalogueSheetPreview['format'],
      headers,
      sample: sheet.rows.slice(1, 6).map((r) => r.slice(0, 80).map((c) => c.slice(0, 200))),
      rows_total: sheet.rows.length - 1,
      suggested_mapping: suggested,
      missing: missingIngestFields(suggested),
    };
  }

  /** The source must be the member's own organisation's sheet or entry source (else 404). */
  private async ownSource(exec: Pick<Tx, 'execute'>, supplierId: string, sourceId: string) {
    const [own] = (await exec.execute(sql`
      SELECT id FROM catalogue_sources
       WHERE id = ${sourceId} AND supplier_id = ${supplierId}
         AND kind IN ('supplier_sheet', 'supplier_entry')`)) as unknown as { id: string }[];
    if (!own) throw new ApiError('NOT_FOUND');
  }

  /**
   * A supplier member's sheet becomes a J-40 job on their own source, under the same written
   * permission check as staff imports (D-EC-05). The rights statement they confirmed is the job's
   * reason. Every product it creates waits for staff review (spec 12.10 rule 2).
   */
  async startSupplierSheet(
    member: SupplierUploader,
    body: StartSupplierImport,
  ): Promise<AdminCatalogueIngestJob> {
    await this.ownSource(this.db, member.supplierId, body.source_id);
    await this.checkSource(this.db, body.source_id, null);
    const { bytes, format, sheet } = await this.readUpload(body.file_name, body.content_base64);
    this.mappingColumnsKnown(
      body.mapping,
      sheet.rows[0]!.map((h) => h.trim()),
    );
    const sha = createHash('sha256').update(bytes).digest('hex');
    const reason = `Supplier upload. Rights confirmed: ${SUPPLIER_RIGHTS_STATEMENT}`.slice(0, 500);
    const id = await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        INSERT INTO catalogue_ingest_jobs (source_id, kind, format, file_name, content_sha256,
                                           payload, mapping, price_city, price_observed_on, dry_run,
                                           attempts, created_by_member, reason)
        VALUES (${body.source_id}, 'sheet', ${format}, ${body.file_name}, ${sha}, ${bytes},
                ${JSON.stringify(body.mapping ?? {})}::jsonb, ${body.price_city ?? null},
                ${body.price_observed_on ?? null}, ${body.dry_run}, 1, ${member.memberId},
                ${reason})
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: member.userId },
        action: 'supplier.import_start',
        entityType: 'catalogue_ingest_job',
        entityId: row!.id,
        after: {
          supplier_id: member.supplierId,
          source_id: body.source_id,
          file_name: body.file_name,
          content_sha256: sha,
          dry_run: body.dry_run,
          rights_confirmed: true,
        },
      });
      return row!.id;
    });
    await this.enqueue(id, 1);
    return this.supplierJob(id);
  }

  /** "Upload for real": runs a completed check of the member's organisation for real. */
  async runSupplierCheck(member: SupplierUploader, id: string): Promise<AdminCatalogueIngestJob> {
    const attempt = await this.db.transaction(async (tx) => {
      const [j] = (await tx.execute(sql`
        SELECT j.id, j.source_id, j.status, j.dry_run, j.attempts, j.payload IS NOT NULL AS has_payload
          FROM catalogue_ingest_jobs j JOIN catalogue_sources s ON s.id = j.source_id
         WHERE j.id = ${id} AND s.supplier_id = ${member.supplierId} AND j.kind = 'sheet'
         FOR UPDATE OF j`)) as unknown as {
        id: string;
        source_id: string;
        status: string;
        dry_run: boolean;
        attempts: number;
        has_payload: boolean;
      }[];
      if (!j) throw new ApiError('NOT_FOUND');
      if (!(j.status === 'completed' && j.dry_run && j.has_payload))
        throw new ApiError('CATALOGUE_INGEST_STATE', { status: j.status });
      await this.checkSource(tx, j.source_id, null);
      await tx.execute(sql`DELETE FROM catalogue_ingest_rows WHERE job_id = ${id}`);
      await tx.execute(sql`DELETE FROM catalogue_ingest_images WHERE job_id = ${id}`);
      const next = j.attempts + 1;
      await tx.execute(sql`
        UPDATE catalogue_ingest_jobs
           SET status = 'queued', attempts = ${next}, error_code = NULL, error_detail = NULL,
               rows_total = 0, rows_ok = 0, rows_warned = 0, rows_failed = 0, rows_duplicate = 0,
               products_created = 0, variants_created = 0, prices_added = 0, started_at = NULL,
               finished_at = NULL, dry_run = false
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: member.userId },
        action: 'supplier.import_run',
        entityType: 'catalogue_ingest_job',
        entityId: id,
        before: { status: j.status, dry_run: true },
        after: { attempt: next, dry_run: false },
      });
      return next;
    });
    await this.enqueue(id, attempt);
    return this.supplierJob(id);
  }

  private async supplierJob(id: string): Promise<AdminCatalogueIngestJob> {
    const [row] = (await this.db.execute(this.jobSelect(sql`j.id = ${id}`))) as unknown as JobRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return this.supplierJobOut(row);
  }

  /** The organisation's imports (any member's or staff's), newest first. */
  async supplierJobs(supplierId: string): Promise<AdminCatalogueIngestJobList> {
    const rows = (await this.db.execute(
      sql`${this.jobSelect(sql`s.supplier_id = ${supplierId} AND j.kind = 'sheet'`)}
          ORDER BY j.created_at DESC, j.id DESC LIMIT 100`,
    )) as unknown as JobRow[];
    return { data: rows.map((r) => this.supplierJobOut(r)) };
  }

  /** One import of the organisation with its rows and photos; another organisation's is 404. */
  async supplierReport(supplierId: string, id: string): Promise<AdminCatalogueIngestReport> {
    const [own] = (await this.db.execute(
      this.jobSelect(sql`j.id = ${id} AND s.supplier_id = ${supplierId} AND j.kind = 'sheet'`),
    )) as unknown as JobRow[];
    if (!own) throw new ApiError('NOT_FOUND');
    const report = await this.report(id);
    return { ...report, job: this.supplierJobOut(own) };
  }

  /**
   * A supplier sees "Run again" only for a clean check (they cannot retry failed staff imports or
   * cancel); the staff reason is replaced by the upload statement for imports staff started.
   */
  private supplierJobOut(r: JobRow): AdminCatalogueIngestJob {
    const job = this.jobOut(r);
    return {
      ...job,
      can_retry: job.status === 'completed' && job.dry_run && r.has_payload,
      can_cancel: false,
      reason: job.reason.startsWith('Supplier upload.') ? job.reason : 'Imported by Tatva staff.',
    };
  }

  /** Counts for the supplier home (EC-SU-01). */
  async supplierImportCounts(
    supplierId: string,
  ): Promise<{ with_problems: number; running: number }> {
    const [c] = (await this.db.execute(sql`
      SELECT count(*) FILTER (WHERE j.status = 'failed' OR (j.status = 'completed' AND j.rows_failed > 0))::int AS with_problems,
             count(*) FILTER (WHERE j.status IN ('queued', 'running', 'waiting_rate_limit'))::int AS running
        FROM catalogue_ingest_jobs j JOIN catalogue_sources s ON s.id = j.source_id
       WHERE s.supplier_id = ${supplierId} AND j.kind = 'sheet'
         AND j.created_at > now() - interval '30 days'`)) as unknown as {
      with_problems: number;
      running: number;
    }[];
    return c ?? { with_problems: 0, running: 0 };
  }
}

/** The supplier member an upload is for (resolved by the supplier module from the session). */
export interface SupplierUploader {
  memberId: string;
  supplierId: string;
  userId: string;
}
