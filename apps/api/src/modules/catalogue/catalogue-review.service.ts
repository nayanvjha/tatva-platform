import { Inject, Injectable } from '@nestjs/common';
import {
  type CatalogueColour,
  type CatalogueMaterial,
  CatalogueAssetKind,
  type AddCataloguePrice,
  type AdminCatalogueProduct,
  type AdminCatalogueProductDetail,
  type AttachCatalogueImage,
  type CatalogueAvailability,
  type CatalogueDuplicate,
  type CatalogueProductEvent,
  type CorrectCatalogueProduct,
  type CreateCatalogueProduct,
  type MergeCatalogueProduct,
  type RejectCatalogueProduct,
  type SetCatalogueAvailability,
  type CatalogueFieldSource,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { DEMO_MAKER } from './catalogue-import.service';
import { TODAY_IN_INDIA, permissionCurrent, recordEvent, sourcePermitted } from './catalogue-rules';
import { CatalogueService } from './catalogue.service';
import { pgArray } from './sql-array';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const isoOrNull = (v: Instant | null) => (v === null ? null : iso(v));
const day = (v: Instant) => (typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

/** Images staff may attach: library files that passed the scan (as finish maps, DS-033). */
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

interface Head {
  id: string;
  maker_id: string;
  maker_slug: string;
  status: 'active' | 'retired';
  review_state: 'in_review' | 'approved' | 'rejected';
  version: number;
  source_id: string | null;
  supplier_id: string | null;
  name: string;
}

/**
 * EC-004 product review (EC-A-02, EC-A-03): staff entry, correction with the version the editor
 * saw, approve (only with a source permission on file, D-EC-05), reject with a note, merge of a
 * duplicate, staff price and availability entry, and images under the source's permission. Every
 * change is one history entry (`catalogue_product_events`) and one audit row.
 */
@Injectable()
export class CatalogueReviewService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
    private readonly catalogue: CatalogueService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async head(tx: Tx, id: string, lock = false): Promise<Head> {
    const [row] = (await tx.execute(sql`
      SELECT p.id, p.maker_id, m.slug AS maker_slug, p.status, p.review_state, p.version,
             p.source_id, p.supplier_id, p.name
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.id = ${id} ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as Head[];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private notDemo(h: Head): void {
    if (h.maker_slug === DEMO_MAKER) throw new ApiError('INVALID_STATE', { reason: 'demo_maker' });
  }

  private async audited(
    tx: Tx,
    staff: StaffActor,
    reason: string,
    action: string,
    id: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.write(tx, {
      actor: { actorType: 'staff', actorId: staff.staffId, reason },
      action,
      entityType: 'catalogue_product',
      entityId: id,
      before,
      after,
    });
  }

  /** A source the product may use: it exists and (for a supplier kind) matches the supplier. */
  private async checkSource(
    tx: Tx,
    sourceId: string,
    makerId: string,
    supplierId: string | null,
  ): Promise<void> {
    const [s] = (await tx.execute(sql`
      SELECT kind, supplier_id, maker_id, status FROM catalogue_sources WHERE id = ${sourceId}`)) as unknown as {
      kind: string;
      supplier_id: string | null;
      maker_id: string | null;
      status: string;
    }[];
    if (!s) throw new ApiError('NOT_FOUND');
    if (s.status !== 'active') throw new ApiError('INVALID_STATE', { reason: 'source_not_active' });
    if (s.supplier_id && s.supplier_id !== supplierId)
      throw new ApiError('VALIDATION_FAILED', { field: 'supplier_id', reason: 'source_supplier' });
    if (s.kind === 'maker_specification' && s.maker_id !== makerId)
      throw new ApiError('VALIDATION_FAILED', { field: 'source_id', reason: 'source_maker' });
  }

  private async checkSupplier(tx: Tx, supplierId: string): Promise<void> {
    const rows = (await tx.execute(
      sql`SELECT 1 FROM catalogue_suppliers WHERE id = ${supplierId}`,
    )) as unknown as unknown[];
    if (!rows.length) throw new ApiError('NOT_FOUND');
  }

  /** GTIN unique everywhere; a maker SKU unique within the maker (de-duplication). */
  private async checkIdentifiers(
    tx: Tx,
    makerId: string,
    variants: readonly { gtin?: string; maker_sku?: string }[],
  ): Promise<void> {
    const gtins = variants.map((v) => v.gtin).filter((g): g is string => !!g);
    const skus = variants.map((v) => v.maker_sku?.toLowerCase()).filter((s): s is string => !!s);
    if (new Set(gtins).size !== gtins.length)
      throw new ApiError('CATALOGUE_DUPLICATE', { field: 'gtin' });
    if (new Set(skus).size !== skus.length)
      throw new ApiError('CATALOGUE_DUPLICATE', { field: 'maker_sku' });
    if (gtins.length) {
      const hit = (await tx.execute(
        sql`SELECT 1 FROM catalogue_variants WHERE gtin = ANY(${pgArray(gtins, 'text')})`,
      )) as unknown as unknown[];
      if (hit.length) throw new ApiError('CATALOGUE_DUPLICATE', { field: 'gtin' });
    }
    if (skus.length) {
      const hit = (await tx.execute(sql`
        SELECT 1 FROM catalogue_variants v JOIN catalogue_products p ON p.id = v.product_id
         WHERE p.maker_id = ${makerId}
           AND lower(v.maker_sku) = ANY(${pgArray(skus, 'text')})`)) as unknown as unknown[];
      if (hit.length) throw new ApiError('CATALOGUE_DUPLICATE', { field: 'maker_sku' });
    }
  }

  // Create ----------------------------------------------------------------------------------------

  async create(
    staff: StaffActor,
    body: CreateCatalogueProduct,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    const id = await this.db.transaction(async (tx) => {
      const [mk] = (await tx.execute(
        sql`SELECT slug FROM catalogue_makers WHERE id = ${body.maker_id}`,
      )) as unknown as { slug: string }[];
      if (!mk) throw new ApiError('NOT_FOUND');
      if (mk.slug === DEMO_MAKER) throw new ApiError('INVALID_STATE', { reason: 'demo_maker' });
      if (body.supplier_id) await this.checkSupplier(tx, body.supplier_id);
      await this.checkSource(tx, body.source_id, body.maker_id, body.supplier_id ?? null);
      const taken = (await tx.execute(sql`
        SELECT 1 FROM catalogue_products WHERE maker_id = ${body.maker_id}
           AND slug = ${body.slug}`)) as unknown as unknown[];
      if (taken.length) throw new ApiError('CATALOGUE_SLUG_TAKEN', { slug: body.slug });
      const codes = body.variants.map((v) => v.code);
      if (new Set(codes).size !== codes.length)
        throw new ApiError('VALIDATION_FAILED', { field: 'variants', reason: 'code_repeated' });
      await this.checkIdentifiers(tx, body.maker_id, body.variants);
      const [p] = (await tx.execute(sql`
        INSERT INTO catalogue_products (maker_id, slug, name, category, styles, materials,
                                        colours, description, source_id, supplier_id,
                                        created_by_staff)
        VALUES (${body.maker_id}, ${body.slug}, ${body.name}, ${body.category},
                ${pgArray(body.styles ?? [], 'text')}, ${pgArray(body.materials ?? [], 'text')},
                ${pgArray(body.colours ?? [], 'text')}, ${body.description ?? null},
                ${body.source_id}, ${body.supplier_id ?? null}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      for (const v of body.variants)
        await tx.execute(sql`
          INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                          front_access, size_provenance, size_evidence_ref,
                                          maker_sku, gtin)
          VALUES (${p!.id}, ${v.code}, ${v.label}, ${v.width_mm}, ${v.depth_mm}, ${v.height_mm},
                  ${v.front_access}, ${v.size_provenance}, ${v.size_evidence_ref ?? null},
                  ${v.maker_sku ?? null}, ${v.gtin ?? null})`);
      await recordEvent(tx, {
        productId: p!.id,
        kind: 'created',
        staffId: staff.staffId,
        reason,
        changes: { variants: body.variants.length },
        bump: false,
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.product_create',
        p!.id,
        {},
        {
          slug: body.slug,
          review_state: 'in_review',
        },
      );
      return p!.id;
    });
    return this.detail(id);
  }

  // Read ------------------------------------------------------------------------------------------

  async detail(id: string): Promise<AdminCatalogueProductDetail> {
    const row = await this.catalogue.adminRow(id);
    if (!row) throw new ApiError('NOT_FOUND');
    const [base] = await this.catalogue.adminProducts([row]);
    const [extra] = (await this.db.execute(sql`
      SELECT description, review_note, reviewed_at, merged_into_id, supplier_id, materials, colours
        FROM catalogue_products WHERE id = ${id}`)) as unknown as {
      description: string | null;
      materials: CatalogueMaterial[];
      colours: CatalogueColour[];
      review_note: string | null;
      reviewed_at: Instant | null;
      merged_into_id: string | null;
      supplier_id: string | null;
    }[];
    const vids = base!.variants.map((v) => v.id);
    const avail = vids.length
      ? ((await this.db.execute(sql`
          SELECT variant_id, city, status, as_of, source FROM catalogue_availability
           WHERE variant_id = ANY(${pgArray(vids, 'uuid')}) ORDER BY city, variant_id`)) as unknown as (Omit<
          CatalogueAvailability,
          'as_of'
        > & { as_of: Instant })[])
      : [];
    const images = (await this.db.execute(sql`
      SELECT id, file_id, permission_id, alt_text, position FROM catalogue_product_images
       WHERE product_id = ${id} ORDER BY position, created_at`)) as unknown as AdminCatalogueProductDetail['images'];
    const assets = vids.length
      ? ((await this.db.execute(sql`
          SELECT variant_id, kind, file_id FROM catalogue_variant_assets
           WHERE variant_id = ANY(${pgArray(vids, 'uuid')})`)) as unknown as {
          variant_id: string;
          kind: CatalogueAssetKind;
          file_id: string;
        }[])
      : [];
    const events = (await this.db.execute(sql`
      SELECT e.id, e.version, e.kind, st.name AS staff_name, e.reason, e.changes, e.created_at
        FROM catalogue_product_events e LEFT JOIN staff st ON st.id = e.staff_id
       WHERE e.product_id = ${id} ORDER BY e.id DESC LIMIT 200`)) as unknown as (Omit<
      CatalogueProductEvent,
      'created_at' | 'id'
    > & { id: string | number; created_at: Instant })[];
    return {
      ...base!,
      description: extra!.description,
      materials: extra!.materials,
      colours: extra!.colours,
      review_note: extra!.review_note,
      reviewed_at: isoOrNull(extra!.reviewed_at),
      merged_into_id: extra!.merged_into_id,
      supplier_id: extra!.supplier_id,
      availability: avail.map((a) => ({ ...a, as_of: day(a.as_of) })),
      images,
      asset_slots: base!.variants.flatMap((v) =>
        CatalogueAssetKind.options.map((kind) => ({
          variant_id: v.id,
          kind,
          file_id: assets.find((a) => a.variant_id === v.id && a.kind === kind)?.file_id ?? null,
        })),
      ),
      events: events.map((e) => ({
        ...e,
        id: Number(e.id),
        created_at: iso(e.created_at),
      })),
      duplicates: await this.duplicates(id),
      field_sources: await this.fieldSources(id),
    };
  }

  /** EC-005: where each field came from (source, import, row, column, how it was read). */
  private async fieldSources(id: string): Promise<CatalogueFieldSource[]> {
    const rows = (await this.db.execute(sql`
      SELECT f.field, f.variant_id, f.source_id, s.name AS source_name, f.job_id, f.row_no AS row,
             f.source_column AS column, f.raw_value, f.how, f.recorded_at
        FROM catalogue_field_provenance f JOIN catalogue_sources s ON s.id = f.source_id
       WHERE f.product_id = ${id}
       ORDER BY f.variant_id NULLS FIRST, f.field LIMIT 400`)) as unknown as (Omit<
      CatalogueFieldSource,
      'recorded_at'
    > & { recorded_at: Instant })[];
    return rows.map((r) => ({ ...r, recorded_at: iso(r.recorded_at) }));
  }

  /** Possible duplicates: the same GTIN, the same maker SKU, or a very similar name and category. */
  private async duplicates(id: string): Promise<CatalogueDuplicate[]> {
    const rows = (await this.db.execute(sql`
      WITH me AS (SELECT p.id, p.maker_id, p.name, p.category FROM catalogue_products p WHERE p.id = ${id})
      SELECT DISTINCT ON (o.id) o.id, o.name, m.name AS maker,
             CASE WHEN EXISTS (SELECT 1 FROM catalogue_variants a JOIN catalogue_variants b
                                 ON a.gtin = b.gtin
                                WHERE a.product_id = me.id AND b.product_id = o.id)
                    THEN 'same_gtin'
                  WHEN EXISTS (SELECT 1 FROM catalogue_variants a JOIN catalogue_variants b
                                 ON lower(a.maker_sku) = lower(b.maker_sku)
                                WHERE a.product_id = me.id AND b.product_id = o.id
                                  AND o.maker_id = me.maker_id)
                    THEN 'same_sku'
                  ELSE 'similar_name' END AS reason
        FROM me, catalogue_products o JOIN catalogue_makers m ON m.id = o.maker_id
       WHERE o.id <> me.id AND o.status = 'active' AND m.slug <> ${DEMO_MAKER}
         AND (EXISTS (SELECT 1 FROM catalogue_variants a JOIN catalogue_variants b ON a.gtin = b.gtin
                       WHERE a.product_id = me.id AND b.product_id = o.id)
              OR (o.maker_id = me.maker_id AND EXISTS (
                    SELECT 1 FROM catalogue_variants a JOIN catalogue_variants b
                      ON lower(a.maker_sku) = lower(b.maker_sku)
                   WHERE a.product_id = me.id AND b.product_id = o.id))
              OR (o.category = me.category AND similarity(lower(o.name), lower(me.name)) >= 0.6))
       ORDER BY o.id
       LIMIT 20`)) as unknown as CatalogueDuplicate[];
    return rows;
  }

  // Correct, approve, reject ----------------------------------------------------------------------

  async correct(
    staff: StaffActor,
    id: string,
    body: CorrectCatalogueProduct,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      const h = await this.head(tx, id, true);
      this.notDemo(h);
      if (h.version !== body.expected_version)
        throw new ApiError('CATALOGUE_VERSION_STALE', { version: h.version });
      const supplierId = body.supplier_id !== undefined ? body.supplier_id : h.supplier_id;
      if (body.supplier_id) await this.checkSupplier(tx, body.supplier_id);
      const sourceId = body.source_id ?? h.source_id;
      if (sourceId && (body.source_id !== undefined || body.supplier_id !== undefined))
        await this.checkSource(tx, sourceId, h.maker_id, supplierId);
      const sets: SQL[] = [];
      const changes: Record<string, unknown> = {};
      const fields = ['name', 'category', 'description', 'source_id', 'supplier_id'] as const;
      for (const f of fields)
        if (body[f] !== undefined) {
          sets.push(sql`${sql.identifier(f)} = ${body[f]}`);
          changes[f] = body[f];
        }
      for (const f of ['styles', 'materials', 'colours'] as const)
        if (body[f] !== undefined) {
          sets.push(sql`${sql.identifier(f)} = ${pgArray(body[f], 'text')}`);
          changes[f] = body[f];
        }
      // A new source must be reviewed again: its permission is what members rely on.
      const backToReview =
        h.review_state === 'approved' &&
        body.source_id !== undefined &&
        body.source_id !== h.source_id;
      if (h.review_state === 'rejected' || backToReview) {
        sets.push(sql`review_state = 'in_review'`, sql`review_note = NULL`);
        changes.review_state = 'in_review';
      }
      await tx.execute(
        sql`UPDATE catalogue_products SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`,
      );
      await recordEvent(tx, {
        productId: id,
        kind: 'corrected',
        staffId: staff.staffId,
        reason,
        changes,
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.product_correct',
        id,
        { version: h.version },
        {
          fields: Object.keys(changes),
        },
      );
    });
    return this.detail(id);
  }

  async approve(
    staff: StaffActor,
    id: string,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      const h = await this.head(tx, id, true);
      this.notDemo(h);
      if (h.review_state === 'approved')
        throw new ApiError('INVALID_STATE', { review_state: 'approved' });
      if (h.status !== 'active') throw new ApiError('INVALID_STATE', { status: h.status });
      // D-EC-05: no product is approved without a source whose written permission is on file.
      const [ok] = (await tx.execute(sql`
        SELECT (s.status = 'active' AND ${sourcePermitted('s')}) AS permitted,
               (${h.supplier_id}::uuid IS NULL OR EXISTS (SELECT 1 FROM catalogue_suppliers su
                  WHERE su.id = ${h.supplier_id}::uuid AND su.status = 'active')) AS supplier_ok
          FROM catalogue_sources s WHERE s.id = ${h.source_id}::uuid`)) as unknown as {
        permitted: boolean;
        supplier_ok: boolean;
      }[];
      if (!ok || !ok.permitted)
        throw new ApiError('CATALOGUE_PERMISSION_MISSING', { source_id: h.source_id });
      if (!ok.supplier_ok) throw new ApiError('INVALID_STATE', { reason: 'supplier_not_active' });
      const variants = (await tx.execute(
        sql`SELECT 1 FROM catalogue_variants WHERE product_id = ${id} AND status = 'active'`,
      )) as unknown as unknown[];
      if (!variants.length) throw new ApiError('INVALID_STATE', { reason: 'no_active_variant' });
      await tx.execute(sql`
        UPDATE catalogue_products SET review_state = 'approved', review_note = NULL,
               reviewed_at = now(), reviewed_by_staff = ${staff.staffId}
         WHERE id = ${id}`);
      await recordEvent(tx, {
        productId: id,
        kind: 'approved',
        staffId: staff.staffId,
        reason,
        changes: { review_state: [h.review_state, 'approved'] },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.product_approve',
        id,
        {
          review_state: h.review_state,
        },
        { review_state: 'approved' },
      );
    });
    return this.detail(id);
  }

  async reject(
    staff: StaffActor,
    id: string,
    body: RejectCatalogueProduct,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      const h = await this.head(tx, id, true);
      this.notDemo(h);
      if (h.review_state === 'rejected')
        throw new ApiError('INVALID_STATE', { review_state: 'rejected' });
      await tx.execute(sql`
        UPDATE catalogue_products SET review_state = 'rejected', review_note = ${body.note},
               reviewed_at = now(), reviewed_by_staff = ${staff.staffId}
         WHERE id = ${id}`);
      await recordEvent(tx, {
        productId: id,
        kind: 'rejected',
        staffId: staff.staffId,
        reason,
        changes: { review_state: [h.review_state, 'rejected'], note: body.note },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.product_reject',
        id,
        {
          review_state: h.review_state,
        },
        { review_state: 'rejected' },
      );
    });
    return this.detail(id);
  }

  // Merge -----------------------------------------------------------------------------------------

  /**
   * Merges a duplicate into the product it repeats: the duplicate's variants move across (their
   * ids stay, so saved plans keep resolving), its images move, and it is retired with
   * `merged_into_id`. Refused for the demo maker, a product into itself, a different maker, a
   * retired target, or a variant code both products use (`details.reason`).
   */
  async merge(
    staff: StaffActor,
    id: string,
    body: MergeCatalogueProduct,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      if (id === body.into_id)
        throw new ApiError('CATALOGUE_MERGE_REFUSED', { reason: 'same_product' });
      const from = await this.head(tx, id, true);
      const into = await this.head(tx, body.into_id, true);
      const refuse = (why: string, extra: Record<string, unknown> = {}) => {
        throw new ApiError('CATALOGUE_MERGE_REFUSED', { reason: why, ...extra });
      };
      if (from.maker_slug === DEMO_MAKER || into.maker_slug === DEMO_MAKER) refuse('demo_maker');
      if (from.maker_id !== into.maker_id) refuse('different_maker');
      if (into.status !== 'active') refuse('target_retired');
      if (from.status !== 'active') refuse('already_retired');
      const clash = (await tx.execute(sql`
        SELECT a.code FROM catalogue_variants a JOIN catalogue_variants b ON a.code = b.code
         WHERE a.product_id = ${id} AND b.product_id = ${body.into_id}`)) as unknown as {
        code: string;
      }[];
      if (clash.length)
        refuse('variant_code_clash', { codes: clash.map((c) => c.code).slice(0, 20) });
      const moved = (await tx.execute(sql`
        UPDATE catalogue_variants SET product_id = ${body.into_id} WHERE product_id = ${id}
        RETURNING id`)) as unknown as { id: string }[];
      await tx.execute(sql`
        UPDATE catalogue_product_images i SET product_id = ${body.into_id}
         WHERE i.product_id = ${id}
           AND NOT EXISTS (SELECT 1 FROM catalogue_product_images j
                            WHERE j.product_id = ${body.into_id} AND j.file_id = i.file_id)`);
      await tx.execute(sql`
        UPDATE catalogue_products SET status = 'retired', merged_into_id = ${body.into_id}
         WHERE id = ${id}`);
      await recordEvent(tx, {
        productId: id,
        kind: 'merged_away',
        staffId: staff.staffId,
        reason,
        changes: { into: body.into_id, variants: moved.length },
      });
      await recordEvent(tx, {
        productId: body.into_id,
        kind: 'merged_in',
        staffId: staff.staffId,
        reason,
        changes: { from: id, variants: moved.length },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.product_merge',
        id,
        { status: from.status },
        {
          status: 'retired',
          merged_into_id: body.into_id,
        },
      );
    });
    return this.detail(body.into_id);
  }

  // Prices and availability -----------------------------------------------------------------------

  private async variantHead(tx: Tx, variantId: string): Promise<Head> {
    const [v] = (await tx.execute(
      sql`SELECT product_id FROM catalogue_variants WHERE id = ${variantId}`,
    )) as unknown as { product_id: string }[];
    if (!v) throw new ApiError('NOT_FOUND');
    const h = await this.head(tx, v.product_id, true);
    this.notDemo(h);
    return h;
  }

  /** A price as seen (append-only, D-BF-0920 staff only): never dated in the future. */
  async addPrice(
    staff: StaffActor,
    variantId: string,
    body: AddCataloguePrice,
    reason: string,
  ): Promise<AdminCatalogueProduct> {
    const productId = await this.db.transaction(async (tx) => {
      const h = await this.variantHead(tx, variantId);
      const [future] = (await tx.execute(
        sql`SELECT ${body.observed_on}::date > ${TODAY_IN_INDIA} AS future`,
      )) as unknown as { future: boolean }[];
      if (future!.future)
        throw new ApiError('VALIDATION_FAILED', { field: 'observed_on', reason: 'future' });
      if (body.source_id) {
        const rows = (await tx.execute(
          sql`SELECT 1 FROM catalogue_sources WHERE id = ${body.source_id}`,
        )) as unknown as unknown[];
        if (!rows.length) throw new ApiError('NOT_FOUND');
      }
      await tx.execute(sql`
        INSERT INTO catalogue_prices (variant_id, amount_paise, city, observed_on, source, source_ref,
                                      price_type, source_id)
        VALUES (${variantId}, ${body.amount_paise}, ${body.city}, ${body.observed_on}, ${body.source},
                ${body.source_ref ?? null}, ${body.price_type}, ${body.source_id ?? null})`);
      await recordEvent(tx, {
        productId: h.id,
        kind: 'price_added',
        staffId: staff.staffId,
        reason,
        changes: { variant_id: variantId, city: body.city, observed_on: body.observed_on },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.price_add',
        h.id,
        {},
        {
          variant_id: variantId,
          city: body.city,
          observed_on: body.observed_on,
          price_type: body.price_type,
        },
      );
      return h.id;
    });
    return this.adminOne(productId);
  }

  async setAvailability(
    staff: StaffActor,
    variantId: string,
    city: string,
    body: SetCatalogueAvailability,
    reason: string,
  ): Promise<AdminCatalogueProduct> {
    const productId = await this.db.transaction(async (tx) => {
      const h = await this.variantHead(tx, variantId);
      const [future] = (await tx.execute(
        sql`SELECT ${body.as_of}::date > ${TODAY_IN_INDIA} AS future`,
      )) as unknown as { future: boolean }[];
      if (future!.future)
        throw new ApiError('VALIDATION_FAILED', { field: 'as_of', reason: 'future' });
      await tx.execute(sql`
        INSERT INTO catalogue_availability (variant_id, city, status, as_of, source)
        VALUES (${variantId}, ${city}, ${body.status}, ${body.as_of}, ${body.source})
        ON CONFLICT (variant_id, city) DO UPDATE
          SET status = EXCLUDED.status, as_of = EXCLUDED.as_of, source = EXCLUDED.source,
              updated_at = now()`);
      await recordEvent(tx, {
        productId: h.id,
        kind: 'availability_set',
        staffId: staff.staffId,
        reason,
        changes: { variant_id: variantId, city, status: body.status, as_of: body.as_of },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.availability_set',
        h.id,
        {},
        {
          variant_id: variantId,
          city,
          status: body.status,
        },
      );
      return h.id;
    });
    return this.adminOne(productId);
  }

  private async adminOne(id: string): Promise<AdminCatalogueProduct> {
    const row = await this.catalogue.adminRow(id);
    const [out] = await this.catalogue.adminProducts([row!]);
    return out!;
  }

  // Images ----------------------------------------------------------------------------------------

  /**
   * Attaches a scanned library image under the product's source permission (it must be current
   * and allow display; spec 12.3 rule 1). Tatva's own products take Tatva-made images only, so
   * they have no permission row and are refused here until 005 adds that path.
   */
  async attachImage(
    staff: StaffActor,
    id: string,
    body: AttachCatalogueImage,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      const h = await this.head(tx, id, true);
      this.notDemo(h);
      if (!h.source_id) throw new ApiError('CATALOGUE_PERMISSION_MISSING', { source_id: null });
      const [perm] = (await tx.execute(sql`
        SELECT cp.id FROM catalogue_source_permissions cp
         WHERE cp.source_id = ${h.source_id} AND ${permissionCurrent('cp')}
         ORDER BY cp.created_at DESC LIMIT 1`)) as unknown as { id: string }[];
      if (!perm) throw new ApiError('CATALOGUE_PERMISSION_MISSING', { source_id: h.source_id });
      const [file] = (await tx.execute(sql`
        SELECT purpose::text AS purpose, source_kind, coalesce(sniffed_mime, '') AS sniffed_mime,
               size_bytes, scan_status::text AS scan_status, deleted_at IS NOT NULL AS deleted
          FROM files WHERE id = ${body.file_id}`)) as unknown as {
        purpose: string;
        source_kind: string;
        sniffed_mime: string;
        size_bytes: number;
        scan_status: string;
        deleted: boolean;
      }[];
      if (!file || file.deleted) throw new ApiError('NOT_FOUND');
      if (file.source_kind === 'ai_output' || file.purpose !== 'library_asset')
        throw new ApiError('FILE_TYPE_NOT_ALLOWED', { reason: 'not_a_library_file' });
      if (file.scan_status !== 'clean') throw new ApiError('FILE_NOT_READY');
      if (!IMAGE_TYPES.has(file.sniffed_mime))
        throw new ApiError('FILE_TYPE_NOT_ALLOWED', { reason: 'type' });
      if (file.size_bytes > IMAGE_MAX_BYTES)
        throw new ApiError('FILE_TOO_LARGE', { max_bytes: IMAGE_MAX_BYTES });
      const [count] = (await tx.execute(
        sql`SELECT count(*)::int AS n FROM catalogue_product_images WHERE product_id = ${id}`,
      )) as unknown as { n: number }[];
      if (count!.n >= 20) throw new ApiError('INVALID_STATE', { reason: 'image_limit' });
      const inserted = (await tx.execute(sql`
        INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text, position,
                                              created_by_staff)
        VALUES (${id}, ${body.file_id}, ${perm.id}, ${body.alt_text}, ${body.position ?? count!.n},
                ${staff.staffId})
        ON CONFLICT (product_id, file_id) DO NOTHING
        RETURNING id`)) as unknown as { id: string }[];
      if (!inserted.length) throw new ApiError('INVALID_STATE', { reason: 'already_attached' });
      await recordEvent(tx, {
        productId: id,
        kind: 'image_added',
        staffId: staff.staffId,
        reason,
        changes: { file_id: body.file_id },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.image_attach',
        id,
        {},
        {
          image_id: inserted[0]!.id,
          file_id: body.file_id,
          permission_id: perm.id,
        },
      );
    });
    return this.detail(id);
  }

  async detachImage(
    staff: StaffActor,
    id: string,
    imageId: string,
    reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    await this.db.transaction(async (tx) => {
      await this.head(tx, id, true);
      const gone = (await tx.execute(sql`
        DELETE FROM catalogue_product_images WHERE id = ${imageId} AND product_id = ${id}
        RETURNING file_id`)) as unknown as { file_id: string }[];
      if (!gone.length) throw new ApiError('NOT_FOUND');
      await recordEvent(tx, {
        productId: id,
        kind: 'image_removed',
        staffId: staff.staffId,
        reason,
        changes: { file_id: gone[0]!.file_id },
      });
      await this.audited(
        tx,
        staff,
        reason,
        'catalogue.image_detach',
        id,
        { image_id: imageId },
        {},
      );
    });
    return this.detail(id);
  }
}
