import { Inject, Injectable } from '@nestjs/common';
import {
  CATALOGUE_PAGE_SIZE,
  type AdminCatalogueProduct,
  type AdminCatalogueProductList,
  type AdminCatalogueQuery,
  type CatalogueAvailability,
  type CatalogueCategory,
  type CataloguePrice,
  type CatalogueProduct,
  type CatalogueProductDetail,
  type CatalogueProductList,
  type CatalogueProductsQuery,
  type CatalogueVariant,
  type FrontAccess,
  type SizeProvenance,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { pgArray } from './sql-array';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  category: CatalogueCategory;
  styles: string[];
  status: 'active' | 'retired';
  maker: string;
  maker_slug: string;
  maker_status: 'active' | 'paused' | 'ended';
  updated_at: string | Date;
  total?: number;
}

interface VariantRow {
  id: string;
  product_id: string;
  code: string;
  label: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  front_access: FrontAccess;
  size_provenance: SizeProvenance;
  size_evidence_ref: string | null;
  legacy_library_id: string | null;
  status: 'active' | 'retired';
}

interface FinishRow {
  variant_id: string;
  slug: string;
  label: string;
  swatch_hex: string;
  is_default: boolean;
}

interface PriceRow {
  variant_id: string;
  amount_paise: string | number;
  currency: 'INR';
  city: string;
  observed_on: string | Date;
  source: string;
  source_ref: string | null;
  price_type: CataloguePrice['price_type'];
}

/** One verified variant as the plans service checks it on save (DS-035 task 6). */
export interface VerifiedVariant {
  id: string;
  product_id: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

const ADMIN_PAGE = 50;

const day = (v: string | Date) =>
  typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/** `%` and `_` are wildcards in LIKE; the search text is matched literally. */
const likeText = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * DS-032 catalogue reads (BF-092). Members read products, variants, finishes and availability
 * through `GET /catalogue/*` behind `features.plan_catalogue` (404 while off, as `/plans`). No
 * member answer carries a price (D-BF-0920): the member queries never select `catalogue_prices`,
 * and the database gives `tatva_app` no grant on it. Products of a paused or ended maker, retired
 * products and products with no active variant are hidden from members.
 */
@Injectable()
export class CatalogueService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async enabled(): Promise<boolean> {
    const flag = await this.settings.get(SETTING.planCatalogue.key, SETTING.planCatalogue.schema);
    return flag.enabled;
  }

  async assertOn(): Promise<void> {
    if (!(await this.enabled())) throw new ApiError('NOT_FOUND');
  }

  /** The variant conditions a member list applies (the size filters and "verified only"). */
  private variantWhere(q: CatalogueProductsQuery): SQL {
    const parts: SQL[] = [sql`v.status = 'active'`];
    if (q.min_width_mm !== undefined) parts.push(sql`v.width_mm >= ${q.min_width_mm}`);
    if (q.max_width_mm !== undefined) parts.push(sql`v.width_mm <= ${q.max_width_mm}`);
    if (q.min_depth_mm !== undefined) parts.push(sql`v.depth_mm >= ${q.min_depth_mm}`);
    if (q.max_depth_mm !== undefined) parts.push(sql`v.depth_mm <= ${q.max_depth_mm}`);
    if (q.verified) parts.push(sql`v.size_provenance = 'manufacturer_confirmed'`);
    if (q.city)
      parts.push(sql`EXISTS (SELECT 1 FROM catalogue_availability a
                              WHERE a.variant_id = v.id AND a.city = ${q.city}
                                AND a.status <> 'not_available')`);
    return sql.join(parts, sql` AND `);
  }

  async list(q: CatalogueProductsQuery): Promise<CatalogueProductList> {
    await this.assertOn();
    const page = q.page ?? 1;
    const vWhere = this.variantWhere(q);
    const where: SQL[] = [
      sql`p.status = 'active'`,
      sql`m.status = 'active'`,
      sql`EXISTS (SELECT 1 FROM catalogue_variants v WHERE v.product_id = p.id AND ${vWhere})`,
    ];
    if (q.category) where.push(sql`p.category = ${q.category}`);
    if (q.style) where.push(sql`${q.style} = ANY(p.styles)`);
    if (q.q) {
      const like = likeText(q.q);
      where.push(sql`(lower(p.name) LIKE ${like} OR lower(m.name) LIKE ${like}
                      OR lower(p.name) % lower(${q.q}))`);
    }
    const order =
      q.sort === 'newest'
        ? sql`p.created_at DESC, p.id`
        : q.sort === 'width'
          ? sql`(SELECT min(v.width_mm) FROM catalogue_variants v
                  WHERE v.product_id = p.id AND ${vWhere}), lower(p.name), p.id`
          : sql`lower(p.name), p.id`;
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.slug, p.name, p.category, p.styles, p.status, p.updated_at,
             m.name AS maker, m.slug AS maker_slug, m.status AS maker_status,
             count(*) OVER ()::int AS total
        FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${sql.join(where, sql` AND `)}
       ORDER BY ${order}
       LIMIT ${CATALOGUE_PAGE_SIZE} OFFSET ${(page - 1) * CATALOGUE_PAGE_SIZE}`)) as unknown as ProductRow[];
    const products = await this.memberProducts(rows, vWhere);
    return { data: products, page, total: rows[0]?.total ?? 0 };
  }

  async detail(id: string): Promise<CatalogueProductDetail> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.slug, p.name, p.category, p.styles, p.status, p.updated_at,
             m.name AS maker, m.slug AS maker_slug, m.status AS maker_status
        FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.id = ${id} AND p.status = 'active' AND m.status = 'active'`)) as unknown as ProductRow[];
    const [product] = await this.memberProducts(rows, sql`v.status = 'active'`);
    if (!product) throw new ApiError('NOT_FOUND');
    const ids = product.variants.map((v) => v.id);
    const avail = (await this.db.execute(sql`
      SELECT a.variant_id, a.city, a.status, a.as_of, a.source
        FROM catalogue_availability a
       WHERE a.variant_id = ANY(${pgArray(ids, 'uuid')})
       ORDER BY a.city, a.variant_id`)) as unknown as (Omit<CatalogueAvailability, 'as_of'> & {
      as_of: string | Date;
    })[];
    return {
      ...product,
      availability: avail.map((a) => ({
        variant_id: a.variant_id,
        city: a.city,
        status: a.status,
        as_of: day(a.as_of),
        source: a.source,
      })),
    };
  }

  /** Products with their active variants (filtered) and finishes; never a price. */
  private async memberProducts(rows: ProductRow[], vWhere: SQL): Promise<CatalogueProduct[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const variants = (await this.db.execute(sql`
      SELECT v.id, v.product_id, v.code, v.label, v.width_mm, v.depth_mm, v.height_mm,
             v.front_access, v.size_provenance, v.size_evidence_ref, v.legacy_library_id, v.status
        FROM catalogue_variants v
       WHERE v.product_id = ANY(${pgArray(ids, 'uuid')}) AND ${vWhere}
       ORDER BY v.width_mm, v.code`)) as unknown as VariantRow[];
    const finishes = await this.finishesOf(variants.map((v) => v.id));
    const out: CatalogueProduct[] = [];
    for (const r of rows) {
      const vs = variants.filter((v) => v.product_id === r.id).slice(0, 40);
      if (vs.length === 0) continue;
      out.push({
        id: r.id,
        maker: r.maker,
        maker_slug: r.maker_slug,
        name: r.name,
        slug: r.slug,
        category: r.category,
        styles: r.styles.slice(0, 20),
        demo: vs.every((v) => v.size_provenance === 'demo_template'),
        variants: vs.map((v) => this.memberVariant(v, finishes)),
      });
    }
    return out;
  }

  private memberVariant(v: VariantRow, finishes: FinishRow[]): CatalogueVariant {
    return {
      id: v.id,
      code: v.code,
      label: v.label,
      width_mm: v.width_mm,
      depth_mm: v.depth_mm,
      height_mm: v.height_mm,
      front_access: v.front_access,
      size_provenance: v.size_provenance,
      legacy_library_id: v.legacy_library_id,
      finishes: finishes
        .filter((f) => f.variant_id === v.id)
        .slice(0, 40)
        .map((f) => ({
          slug: f.slug,
          label: f.label,
          swatch_hex: f.swatch_hex,
          is_default: f.is_default,
        })),
    };
  }

  private async finishesOf(variantIds: string[]): Promise<FinishRow[]> {
    if (variantIds.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT vf.variant_id, f.slug, f.label, f.swatch_hex, vf.is_default
        FROM catalogue_variant_finishes vf
        JOIN catalogue_finishes f ON f.id = vf.finish_id
       WHERE vf.variant_id = ANY(${pgArray(variantIds, 'uuid')})
       ORDER BY vf.is_default DESC, f.slug`)) as unknown as FinishRow[];
  }

  /**
   * DS-035 task 6: the variants, among `ids`, whose maker-confirmed size the catalogue stands
   * behind today (active variant, active product, active maker). The plans service uses it to
   * keep a client from storing a maker's size the catalogue does not confirm.
   */
  async verifiedVariants(ids: readonly string[]): Promise<VerifiedVariant[]> {
    const uuids = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (uuids.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT v.id, v.product_id, v.width_mm, v.depth_mm, v.height_mm
        FROM catalogue_variants v
        JOIN catalogue_products p ON p.id = v.product_id
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE v.id = ANY(${pgArray(uuids, 'uuid')}) AND v.status = 'active'
         AND v.size_provenance = 'manufacturer_confirmed'
         AND p.status = 'active' AND m.status = 'active'`)) as unknown as VerifiedVariant[];
  }

  // ------------------------------------------------------------------------------------------
  // Staff

  async adminList(q: AdminCatalogueQuery): Promise<AdminCatalogueProductList> {
    const page = q.page ?? 1;
    const where: SQL[] = [sql`TRUE`];
    if (q.status) where.push(sql`p.status = ${q.status}`);
    if (q.category) where.push(sql`p.category = ${q.category}`);
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.slug, p.name, p.category, p.styles, p.status, p.updated_at,
             m.name AS maker, m.slug AS maker_slug, m.status AS maker_status,
             count(*) OVER ()::int AS total
        FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${sql.join(where, sql` AND `)}
       ORDER BY (m.slug = 'tatva-demo'), lower(m.name), lower(p.name), p.id
       LIMIT ${ADMIN_PAGE} OFFSET ${(page - 1) * ADMIN_PAGE}`)) as unknown as ProductRow[];
    return {
      data: await this.adminProducts(rows),
      page,
      total: rows[0]?.total ?? 0,
    };
  }

  private async adminProducts(rows: ProductRow[]): Promise<AdminCatalogueProduct[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const variants = (await this.db.execute(sql`
      SELECT v.id, v.product_id, v.code, v.label, v.width_mm, v.depth_mm, v.height_mm,
             v.front_access, v.size_provenance, v.size_evidence_ref, v.legacy_library_id, v.status
        FROM catalogue_variants v
       WHERE v.product_id = ANY(${pgArray(ids, 'uuid')})
       ORDER BY v.width_mm, v.code`)) as unknown as VariantRow[];
    const vids = variants.map((v) => v.id);
    const finishes = await this.finishesOf(vids);
    const prices =
      vids.length === 0
        ? []
        : ((await this.db.execute(sql`
            SELECT pr.variant_id, pr.amount_paise, pr.currency, pr.city, pr.observed_on,
                   pr.source, pr.source_ref, pr.price_type
              FROM catalogue_prices pr
             WHERE pr.variant_id = ANY(${pgArray(vids, 'uuid')})
             ORDER BY pr.observed_on DESC, pr.city`)) as unknown as PriceRow[]);
    return rows.map((r) => {
      const vs = variants.filter((v) => v.product_id === r.id).slice(0, 40);
      const ps = prices
        .filter((p) => vs.some((v) => v.id === p.variant_id))
        .slice(0, 400)
        .map((p): CataloguePrice => ({
          variant_id: p.variant_id,
          amount_paise: Number(p.amount_paise),
          currency: 'INR',
          city: p.city,
          observed_on: day(p.observed_on),
          source: p.source,
          source_ref: p.source_ref,
          price_type: p.price_type,
        }));
      return {
        id: r.id,
        maker: r.maker,
        maker_slug: r.maker_slug,
        maker_status: r.maker_status,
        name: r.name,
        slug: r.slug,
        category: r.category,
        styles: r.styles.slice(0, 20),
        status: r.status,
        variants: vs.map((v) => ({
          ...this.memberVariant(v, finishes),
          status: v.status,
          size_evidence_ref: v.size_evidence_ref,
        })),
        prices: ps,
        last_price_on: ps[0]?.observed_on ?? null,
        updated_at: iso(r.updated_at),
      };
    });
  }

  /** Retire or restore a product (409 when it is already in that state); one audit row. */
  async setStatus(
    staff: StaffActor,
    id: string,
    status: 'active' | 'retired',
    reason: string,
  ): Promise<AdminCatalogueProduct> {
    return this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT status FROM catalogue_products WHERE id = ${id} FOR UPDATE`)) as unknown as {
        status: string;
      }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.status === status) throw new ApiError('INVALID_STATE', { status });
      await tx.execute(sql`UPDATE catalogue_products SET status = ${status} WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: status === 'retired' ? 'catalogue.product_retire' : 'catalogue.product_restore',
        entityType: 'catalogue_product',
        entityId: id,
        before: { status: row.status },
        after: { status },
      });
      const rows = (await tx.execute(sql`
        SELECT p.id, p.slug, p.name, p.category, p.styles, p.status, p.updated_at,
               m.name AS maker, m.slug AS maker_slug, m.status AS maker_status
          FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
         WHERE p.id = ${id}`)) as unknown as ProductRow[];
      const [out] = await this.adminProducts(rows);
      return out!;
    });
  }
}
