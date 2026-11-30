import { Inject, Injectable } from '@nestjs/common';
import {
  CATALOGUE_BROWSE_PAGE_SIZE,
  CATALOGUE_CATEGORY_LABEL,
  CATALOGUE_COLOUR_LABEL,
  CATALOGUE_MATERIAL_LABEL,
  CATALOGUE_PAIRS,
  CatalogueCategory,
  CatalogueColour,
  CatalogueMaterial,
  catalogueDataState,
  type CatalogueAvailability,
  type CatalogueBrowseQuery,
  type CatalogueBrowseResult,
  type CatalogueBrowseSort,
  type CatalogueCard,
  type CatalogueCategoryList,
  type CatalogueFacetValue,
  type CatalogueImage,
  type CatalogueItemPage,
  type CatalogueSupplierPage,
  type CatalogueVariant,
  type FrontAccess,
  type RedesignMatchReason,
  type RedesignShortlistProduct,
  type SizeProvenance,
} from '@tatva/contracts';
import type { DbHandle, schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql, type SQL } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import { publicImage } from '../discovery/images';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { memberVisible, permissionCurrent, takesEnquiriesSql } from './catalogue-rules';
import { DEMO_MAKER } from './catalogue-import.service';
import { pgArray } from './sql-array';

interface CardRow {
  id: string;
  name: string;
  category: CatalogueCategory;
  styles: string[];
  materials: string[];
  colours: string[];
  description: string | null;
  brand: string;
  brand_slug: string;
  supplier_id: string | null;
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
  legacy_library_id: string | null;
}

interface AvailRow {
  product_id: string;
  variant_id: string;
  city: string;
  status: CatalogueAvailability['status'];
  as_of: string | Date;
  source: string;
}

interface ImageRow {
  product_id: string;
  alt_text: string;
  credit: string | null;
  id: string;
  variants: schema.FileVariants;
  variants_meta: schema.FileVariantsMeta;
}

const day = (v: string | Date) =>
  typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);

/** `%` and `_` are wildcards in LIKE; the search text is matched literally. */
const likeText = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The words of a search, lower case, without punctuation (for the category and tag matches). */
export function searchWords(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)
    .slice(0, 8);
}

const singular = (w: string) => (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.replace(/e?s$/, ''));

/** Edit distance, stopping once it passes `max` (short words only, so this stays cheap). */
export function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(
        prev[j]! + 1,
        row[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    if (Math.min(...row) > max) return false;
    prev = row;
  }
  return prev[b.length]! <= max;
}

/** Words too general to name a category, material or colour on their own. */
const GENERIC_WORDS = new Set([
  'unit',
  'base',
  'wall',
  'set',
  'other',
  'furniture',
  'seat',
  'faux',
]);

/** A typing slip a word may carry: none under 4 letters, one up to 7, two from 8. */
const slips = (w: string) => (w.length < 4 ? 0 : w.length < 8 ? 1 : 2);

/**
 * EC-006 (D-EC-0602): the categories, materials and colours a search names in plain words
 * ("walnut beds" names the category `bed` and the colour `walnut`; "sofaa" still names `sofa`).
 * Fixed words with a small allowance for typing slips, not a model.
 */
export function searchNames(q: string): {
  categories: CatalogueCategory[];
  materials: CatalogueMaterial[];
  colours: CatalogueColour[];
} {
  const words = searchWords(q).map(singular);
  const phrase = ` ${q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular)
    .join(' ')} `;
  const like = (f: string, w: string) => f === w || (f.length >= 4 && withinEdits(f, w, slips(w)));
  const hit = (label: string, key: string) => {
    const phrases = [key.replace(/_/g, ' '), label.toLowerCase()].map((t) =>
      t
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map(singular),
    );
    // The whole name ("tv unit", "side table") anywhere in the search.
    if (phrases.some((ws) => phrase.includes(` ${ws.join(' ')} `))) return true;
    // Or one telling word of it ("table", "wood"), never a generic one ("unit", "base").
    const single = phrases.flat().filter((f) => f.length >= 3 && !GENERIC_WORDS.has(f));
    return words.some((w) => single.some((f) => like(f, w)));
  };
  return {
    categories: CatalogueCategory.options.filter((c) => hit(CATALOGUE_CATEGORY_LABEL[c], c)),
    materials: CatalogueMaterial.options.filter((m) => hit(CATALOGUE_MATERIAL_LABEL[m], m)),
    colours: CatalogueColour.options.filter((c) => hit(CATALOGUE_COLOUR_LABEL[c], c)),
  };
}

/** Tags stored outside the fixed lists never reach a member (the database check also refuses them). */
const known = <T extends string>(values: readonly string[], list: readonly T[]): T[] =>
  values.filter((v): v is T => (list as readonly string[]).includes(v)).slice(0, 12);

/**
 * EC-006 (TATVA-DOCS/36 Prompt 006): homeowners browse and search the catalogue. Every read
 * applies the EC-004 member rule (approved, source permitted, supplier active, maker active,
 * product active) and leaves out Tatva's demo templates (D-EC-0604). No price is selected or
 * returned (D-BF-0920, D-EC-0601). Images are shown only under a written permission in force, with
 * its credit line.
 */
@Injectable()
export class CatalogueBrowseService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly flags: FeatureFlagsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** The conditions every member read shares (the product alias is `p`, the maker `m`). */
  private visible(): SQL {
    return sql`p.status = 'active' AND m.status = 'active' AND m.slug <> ${DEMO_MAKER}
      AND ${memberVisible('p')}
      AND EXISTS (SELECT 1 FROM catalogue_variants dv WHERE dv.product_id = p.id
                    AND dv.status = 'active' AND dv.size_provenance <> 'demo_template')`;
  }

  /** Data state Verified, in SQL (D-EC-0402 for an approved, active product). */
  private verifiedSql(): SQL {
    return sql`(NOT EXISTS (SELECT 1 FROM catalogue_variants xv WHERE xv.product_id = p.id
                             AND xv.status = 'active'
                             AND xv.size_provenance <> 'manufacturer_confirmed')
       AND NOT (EXISTS (SELECT 1 FROM catalogue_availability xa
                          JOIN catalogue_variants xv ON xv.id = xa.variant_id
                         WHERE xv.product_id = p.id)
                AND NOT EXISTS (SELECT 1 FROM catalogue_availability xa
                                  JOIN catalogue_variants xv ON xv.id = xa.variant_id
                                 WHERE xv.product_id = p.id AND xa.status <> 'not_available')))`;
  }

  private doc(): SQL {
    return sql`to_tsvector('english'::regconfig, p.name || ' ' || coalesce(p.description, ''))`;
  }

  private filters(q: CatalogueBrowseQuery): SQL[] {
    const where: SQL[] = [this.visible()];
    if (q.category) where.push(sql`p.category = ${q.category}`);
    if (q.brand) where.push(sql`m.slug = ${q.brand}`);
    if (q.material) where.push(sql`${q.material} = ANY(p.materials)`);
    if (q.colour) where.push(sql`${q.colour} = ANY(p.colours)`);
    if (q.style) where.push(sql`${q.style} = ANY(p.styles)`);
    const size: SQL[] = [];
    if (q.min_width_mm !== undefined) size.push(sql`v.width_mm >= ${q.min_width_mm}`);
    if (q.max_width_mm !== undefined) size.push(sql`v.width_mm <= ${q.max_width_mm}`);
    if (q.min_depth_mm !== undefined) size.push(sql`v.depth_mm >= ${q.min_depth_mm}`);
    if (q.max_depth_mm !== undefined) size.push(sql`v.depth_mm <= ${q.max_depth_mm}`);
    if (q.in_city)
      size.push(sql`EXISTS (SELECT 1 FROM catalogue_availability a WHERE a.variant_id = v.id
                              AND a.city = ${q.in_city} AND a.status <> 'not_available')`);
    if (size.length)
      where.push(sql`EXISTS (SELECT 1 FROM catalogue_variants v WHERE v.product_id = p.id
                               AND v.status = 'active' AND ${sql.join(size, sql` AND `)})`);
    if (q.verified_only) where.push(this.verifiedSql());
    if (q.q) {
      const names = searchNames(q.q);
      const like = likeText(q.q);
      const parts: SQL[] = [
        sql`${this.doc()} @@ websearch_to_tsquery('english'::regconfig, ${q.q})`,
        sql`lower(p.name) LIKE ${like}`,
        sql`lower(m.name) LIKE ${like}`,
        sql`lower(p.name) % lower(${q.q})`,
        sql`lower(m.name) % lower(${q.q})`,
        sql`word_similarity(lower(${q.q}), lower(p.name)) >= 0.5`,
      ];
      if (names.categories.length)
        parts.push(sql`p.category = ANY(${pgArray(names.categories, 'text')})`);
      if (names.materials.length)
        parts.push(sql`p.materials && ${pgArray(names.materials, 'text')}`);
      if (names.colours.length) parts.push(sql`p.colours && ${pgArray(names.colours, 'text')}`);
      where.push(sql`(${sql.join(parts, sql` OR `)})`);
    }
    return where;
  }

  /** How well a product answers the search (never shown; only orders the list). */
  private rank(q: string): SQL {
    const names = searchNames(q);
    const cat = names.categories.length
      ? sql`CASE WHEN p.category = ANY(${pgArray(names.categories, 'text')}) THEN 0.5 ELSE 0 END`
      : sql`0`;
    const tags = [...names.materials, ...names.colours];
    const tag = tags.length
      ? sql`CASE WHEN (p.materials || p.colours) && ${pgArray(tags, 'text')} THEN 0.3 ELSE 0 END`
      : sql`0`;
    return sql`(ts_rank_cd(${this.doc()}, websearch_to_tsquery('english'::regconfig, ${q}))
               + greatest(similarity(lower(p.name), lower(${q})), similarity(lower(m.name), lower(${q})))
               + ${cat} + ${tag})`;
  }

  private order(sort: CatalogueBrowseSort, q: string | undefined): SQL {
    if (sort === 'relevance' && q) return sql`${this.rank(q)} DESC, lower(p.name), p.id`;
    if (sort === 'newest') return sql`p.created_at DESC, p.id`;
    if (sort === 'width')
      return sql`(SELECT min(w.width_mm) FROM catalogue_variants w
                   WHERE w.product_id = p.id AND w.status = 'active'), lower(p.name), p.id`;
    return sql`lower(p.name), p.id`;
  }

  private async assertOn(withSearch: boolean): Promise<void> {
    await this.flags.assertOn('catalogue');
    if (withSearch) await this.flags.assertOn('product_search');
  }

  // Routes ----------------------------------------------------------------------------------------

  async categories(): Promise<CatalogueCategoryList> {
    await this.assertOn(false);
    const rows = (await this.db.execute(sql`
      SELECT p.category, count(*)::int AS count
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${this.visible()}
       GROUP BY p.category`)) as unknown as { category: CatalogueCategory; count: number }[];
    const counts = new Map(rows.map((r) => [r.category, r.count]));
    return {
      categories: CatalogueCategory.options.map((c) => ({
        category: c,
        label: CATALOGUE_CATEGORY_LABEL[c],
        count: counts.get(c) ?? 0,
      })),
      total: rows.reduce((n, r) => n + r.count, 0),
      text_search: await this.flags.isOn('product_search'),
      visual_search: 'not_set_up',
      price_display: 'not_shown',
    };
  }

  async browse(q: CatalogueBrowseQuery): Promise<CatalogueBrowseResult> {
    await this.assertOn(q.q !== undefined);
    const page = q.page ?? 1;
    const sort: CatalogueBrowseSort = q.sort ?? (q.q ? 'relevance' : 'name');
    const effective: CatalogueBrowseSort = sort === 'relevance' && !q.q ? 'name' : sort;
    const where = sql.join(this.filters(q), sql` AND `);
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug, count(*) OVER ()::int AS total
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${where}
       ORDER BY ${this.order(effective, q.q)}
       LIMIT ${CATALOGUE_BROWSE_PAGE_SIZE}
      OFFSET ${(page - 1) * CATALOGUE_BROWSE_PAGE_SIZE}`)) as unknown as CardRow[];
    const [cards, facets] = await Promise.all([this.cards(rows), this.facets(where)]);
    return {
      data: cards,
      page,
      total: rows[0]?.total ?? (page > 1 ? await this.count(where) : 0),
      sort: effective,
      facets,
      price_display: 'not_shown',
    };
  }

  async item(id: string): Promise<CatalogueItemPage> {
    await this.assertOn(false);
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.id = ${id} AND ${this.visible()}`)) as unknown as CardRow[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    const [variants, avail, images] = await Promise.all([
      this.variantsOf([id]),
      this.availabilityOf([id]),
      this.imagesOf([id], 20),
    ]);
    const [card] = await this.cards([row], { variants, avail, images });
    const finishes = await this.finishesOf(variants.map((v) => v.id));
    const supplier = row.supplier_id
      ? (
          (await this.db.execute(sql`
          SELECT su.slug, su.name, su.city, su.verified_at, su.public_url,
                 ${takesEnquiriesSql('su')} AS takes_enquiries
            FROM catalogue_suppliers su
           WHERE su.id = ${row.supplier_id} AND su.status = 'active'`)) as unknown as {
            slug: string;
            name: string;
            city: string | null;
            verified_at: string | Date | null;
            public_url: string | null;
            takes_enquiries: boolean;
          }[]
        )[0]
      : undefined;
    const [similar, related] = await Promise.all([this.similar(row, variants), this.related(row)]);
    return {
      card: card!,
      description: row.description,
      gallery: await this.gallery(images),
      variants: variants.slice(0, 40).map((v): CatalogueVariant => ({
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
          .map(({ slug, label, swatch_hex, is_default }) => ({
            slug,
            label,
            swatch_hex,
            is_default,
          })),
      })),
      availability: avail.slice(0, 400).map((a) => ({
        variant_id: a.variant_id,
        city: a.city,
        status: a.status,
        as_of: day(a.as_of),
        source: a.source,
      })),
      supplier: supplier
        ? {
            name: supplier.name,
            city: supplier.city,
            verified_on: supplier.verified_at ? day(supplier.verified_at) : null,
            slug: supplier.slug,
            public_url: supplier.public_url,
            takes_enquiries: supplier.takes_enquiries,
          }
        : null,
      similar,
      related,
      price_display: 'not_shown',
    };
  }

  /**
   * EC-017 EC-P-07: the public page of an active supplier: the published profile, the brands and
   * the first 48 listed products. No contact details, reviews, ratings or prices (D-EC-0406,
   * D-EC-10, D-EC-0601). A supplier that is not active is 404, the same as one that does not exist.
   */
  async supplierPage(slug: string): Promise<CatalogueSupplierPage> {
    await this.assertOn(false);
    const [su] = (await this.db.execute(sql`
      SELECT su.id, su.slug, su.name, su.city, su.verified_at, su.about, su.service_areas,
             su.delivery_notes, su.public_url, ${takesEnquiriesSql('su')} AS takes_enquiries
        FROM catalogue_suppliers su
       WHERE su.slug = ${slug} AND su.status = 'active'`)) as unknown as {
      id: string;
      slug: string;
      name: string;
      city: string | null;
      verified_at: string | Date | null;
      about: string | null;
      service_areas: string[];
      delivery_notes: string | null;
      public_url: string | null;
      takes_enquiries: boolean;
    }[];
    if (!su) throw new ApiError('NOT_FOUND');
    const where = sql`${this.visible()} AND p.supplier_id = ${su.id}`;
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug, count(*) OVER ()::int AS total
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${where}
       ORDER BY lower(p.name), p.id
       LIMIT 48`)) as unknown as CardRow[];
    const brands = (await this.db.execute(sql`
      SELECT DISTINCT m.name FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${where} ORDER BY m.name LIMIT 50`)) as unknown as { name: string }[];
    return {
      slug: su.slug,
      name: su.name,
      city: su.city,
      verified_on: su.verified_at ? day(su.verified_at) : null,
      about: su.about,
      service_areas: su.service_areas,
      delivery_notes: su.delivery_notes,
      public_url: su.public_url,
      brands: brands.map((b) => b.name),
      products: await this.cards(rows),
      product_total: rows[0]?.total ?? 0,
      takes_enquiries: su.takes_enquiries,
    };
  }

  // EC-010 product-aware redesign (D-EC-1001 to D-EC-1004) ----------------------------------------

  /** An image under a permission in force, from a clean file; `transform` also needs changes allowed. */
  private permittedImage(transform: boolean): SQL {
    return sql`EXISTS (SELECT 1 FROM catalogue_product_images ri
                 JOIN catalogue_source_permissions rp ON rp.id = ri.permission_id
                 JOIN files rf ON rf.id = ri.file_id
                WHERE ri.product_id = p.id AND ${permissionCurrent('rp')}
                  ${transform ? sql`AND rp.allow_transform AND rf.sha256 IS NOT NULL` : sql``}
                  AND rf.scan_status = 'clean' AND rf.deleted_at IS NULL)`;
  }

  /**
   * Products for a room redesign (EC-R-05b): the member rule plus at least one photo under a
   * permission in force (D-EC-1004). The width is a hard limit; style, colour and material only
   * order the list, and each product says which of them it matches. Up to `perCategory` each.
   */
  async matchForDesign(input: {
    categories: readonly CatalogueCategory[];
    style: string | null;
    colour: CatalogueColour | null;
    material: CatalogueMaterial | null;
    maxWidthMm: number | null;
    perCategory: number;
    exclude?: readonly string[];
  }): Promise<Map<CatalogueCategory, RedesignShortlistProduct[]>> {
    const out = new Map<CatalogueCategory, RedesignShortlistProduct[]>();
    if (input.categories.length === 0) return out;
    await this.assertOn(false);
    const where: SQL[] = [
      this.visible(),
      this.permittedImage(false),
      sql`p.category = ANY(${pgArray([...input.categories], 'text')})`,
    ];
    if (input.exclude?.length)
      where.push(sql`NOT (p.id = ANY(${pgArray([...input.exclude], 'uuid')}))`);
    if (input.maxWidthMm !== null)
      where.push(sql`EXISTS (SELECT 1 FROM catalogue_variants mv WHERE mv.product_id = p.id
                               AND mv.status = 'active' AND mv.width_mm <= ${input.maxWidthMm})`);
    const style = input.style
      ? sql`CASE WHEN ${input.style} = ANY(p.styles) THEN 2 ELSE 0 END`
      : sql`0`;
    const colour = input.colour
      ? sql`CASE WHEN ${input.colour} = ANY(p.colours) THEN 1 ELSE 0 END`
      : sql`0`;
    const material = input.material
      ? sql`CASE WHEN ${input.material} = ANY(p.materials) THEN 1 ELSE 0 END`
      : sql`0`;
    const rows = (await this.db.execute(sql`
      SELECT id, name, category, styles, materials, colours, description, supplier_id, brand,
             brand_slug, usable FROM (
        SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
               p.supplier_id, m.name AS brand, m.slug AS brand_slug,
               ${this.permittedImage(true)} AS usable,
               row_number() OVER (PARTITION BY p.category
                                  ORDER BY ${style} + ${colour} + ${material} DESC,
                                           ${this.permittedImage(true)} DESC, lower(p.name), p.id) AS n
          FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
         WHERE ${sql.join(where, sql` AND `)}) x
       WHERE n <= ${input.perCategory}
       ORDER BY category, n`)) as unknown as (CardRow & { usable: boolean })[];
    const cards = new Map((await this.cards(rows)).map((c) => [c.id, c]));
    for (const r of rows) {
      const card = cards.get(r.id);
      if (!card) continue;
      const reasons: RedesignMatchReason[] = [];
      if (input.style && r.styles.includes(input.style)) reasons.push('style');
      if (input.colour && r.colours.includes(input.colour)) reasons.push('colour');
      if (input.material && r.materials.includes(input.material)) reasons.push('material');
      if (input.maxWidthMm !== null) reasons.push('fits_width');
      const list = out.get(r.category) ?? [];
      list.push({ card, reasons, usable_in_image: r.usable === true });
      out.set(r.category, list);
    }
    return out;
  }

  /**
   * Visible products with a permitted photo, by id (EC-R-09 cards), in the order asked. A product
   * that is no longer listed (permission ended, retired, in review) is simply absent.
   */
  async cardsForDesign(ids: readonly string[]): Promise<CatalogueCard[]> {
    if (ids.length === 0) return [];
    await this.assertOn(false);
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.id = ANY(${pgArray([...ids], 'uuid')}) AND ${this.visible()}
         AND ${this.permittedImage(false)}`)) as unknown as CardRow[];
    const cards = await this.cards(rows);
    return ids.flatMap((i) => cards.filter((c) => c.id === i));
  }

  /**
   * EC-019 (D-EC-1902): listed products by id for a board, in the order asked, photo or not. A
   * product that is no longer listed is absent; with `catalogue` off every product is absent (the
   * board keeps its rows and shows them as no longer available), so this never throws on the flag.
   */
  async listedCards(ids: readonly string[]): Promise<CatalogueCard[]> {
    if (ids.length === 0 || !(await this.flags.isOn('catalogue'))) return [];
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE p.id = ANY(${pgArray([...ids], 'uuid')}) AND ${this.visible()}`)) as unknown as CardRow[];
    const cards = await this.cards(rows);
    return ids.flatMap((i) => cards.filter((c) => c.id === i));
  }

  /**
   * The photo of each product the image model may use (D-EC-1002): the first, in staff order, whose
   * permission is in force and allows changes. A product without one is absent from the map.
   */
  async referencePhotos(productIds: readonly string[]): Promise<Map<string, string>> {
    if (productIds.length === 0) return new Map();
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT ON (i.product_id) i.product_id, i.file_id
        FROM catalogue_product_images i
        JOIN asset_rights_v r ON r.store = 'catalogue_product_images' AND r.asset_id = i.id
        JOIN files f ON f.id = i.file_id
       WHERE i.product_id = ANY(${pgArray([...productIds], 'uuid')}) AND r.display AND r.current
         AND r.edit_or_transform AND f.scan_status = 'clean' AND f.deleted_at IS NULL
         AND f.sha256 IS NOT NULL
       ORDER BY i.product_id, i.position, i.created_at`)) as unknown as {
      product_id: string;
      file_id: string;
    }[];
    return new Map(rows.map((r) => [r.product_id, r.file_id]));
  }

  // Rails (D-EC-0605) -----------------------------------------------------------------------------

  /** Same category; shared style, material and colour tags first, then the nearest width. */
  private async similar(row: CardRow, variants: VariantRow[]): Promise<CatalogueCard[]> {
    const widths = variants.map((v) => v.width_mm);
    const mid = widths.length ? widths.reduce((a, b) => a + b, 0) / widths.length : 0;
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${this.visible()} AND p.category = ${row.category} AND p.id <> ${row.id}
       ORDER BY cardinality(ARRAY(SELECT unnest(p.styles) INTERSECT
                                  SELECT unnest(${pgArray(row.styles, 'text')})))
              + cardinality(ARRAY(SELECT unnest(p.materials) INTERSECT
                                  SELECT unnest(${pgArray(row.materials, 'text')})))
              + cardinality(ARRAY(SELECT unnest(p.colours) INTERSECT
                                  SELECT unnest(${pgArray(row.colours, 'text')}))) DESC,
                abs((SELECT avg(w.width_mm) FROM catalogue_variants w
                      WHERE w.product_id = p.id AND w.status = 'active') - ${mid}),
                lower(p.name), p.id
       LIMIT 8`)) as unknown as CardRow[];
    return this.cards(rows);
  }

  /** "Goes well with": the paired categories, the same brand first. */
  private async related(row: CardRow): Promise<CatalogueCard[]> {
    const pairs = CATALOGUE_PAIRS[row.category] ?? [];
    if (pairs.length === 0) return [];
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.name, p.category, p.styles, p.materials, p.colours, p.description,
             p.supplier_id, m.name AS brand, m.slug AS brand_slug
        FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE ${this.visible()} AND p.category = ANY(${pgArray([...pairs], 'text')})
       ORDER BY (m.slug = ${row.brand_slug}) DESC,
                cardinality(ARRAY(SELECT unnest(p.styles) INTERSECT
                                  SELECT unnest(${pgArray(row.styles, 'text')}))) DESC,
                lower(p.name), p.id
       LIMIT 8`)) as unknown as CardRow[];
    return this.cards(rows);
  }

  // Building blocks -------------------------------------------------------------------------------

  private async count(where: SQL): Promise<number> {
    const [r] = (await this.db.execute(sql`
      SELECT count(*)::int AS n FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id WHERE ${where}`)) as unknown as {
      n: number;
    }[];
    return r?.n ?? 0;
  }

  private async facets(where: SQL): Promise<CatalogueBrowseResult['facets']> {
    const [r] = (await this.db.execute(sql`
      WITH hits AS (
        SELECT p.category, p.styles, p.materials, p.colours, m.slug AS brand_slug, m.name AS brand
          FROM catalogue_products p JOIN catalogue_makers m ON m.id = p.maker_id
         WHERE ${where})
      SELECT
        (SELECT coalesce(json_agg(b ORDER BY b.count DESC, b.label), '[]')
           FROM (SELECT brand_slug AS value, brand AS label, count(*)::int AS count
                   FROM hits GROUP BY brand_slug, brand ORDER BY count(*) DESC, brand LIMIT 100) b) AS brands,
        (SELECT coalesce(json_agg(t), '[]')
           FROM (SELECT v AS value, count(*)::int AS count FROM hits, unnest(materials) v
                  GROUP BY v ORDER BY count(*) DESC, v LIMIT 30) t) AS materials,
        (SELECT coalesce(json_agg(t), '[]')
           FROM (SELECT v AS value, count(*)::int AS count FROM hits, unnest(colours) v
                  GROUP BY v ORDER BY count(*) DESC, v LIMIT 30) t) AS colours,
        (SELECT coalesce(json_agg(t), '[]')
           FROM (SELECT v AS value, count(*)::int AS count FROM hits, unnest(styles) v
                  GROUP BY v ORDER BY count(*) DESC, v LIMIT 50) t) AS styles,
        (SELECT coalesce(json_agg(t), '[]')
           FROM (SELECT category AS value, count(*)::int AS count FROM hits
                  GROUP BY category ORDER BY count(*) DESC, category LIMIT 40) t) AS categories
    `)) as unknown as {
      brands: CatalogueFacetValue[];
      materials: { value: string; count: number }[];
      colours: { value: string; count: number }[];
      styles: { value: string; count: number }[];
      categories: { value: string; count: number }[];
    }[];
    const labelled = <T extends string>(
      list: { value: string; count: number }[],
      labels: Readonly<Record<T, string>>,
    ): CatalogueFacetValue[] =>
      list
        .filter((x) => x.value in labels)
        .map((x) => ({ value: x.value, label: labels[x.value as T], count: x.count }));
    const words = (v: string) => v.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());
    return {
      brands: r!.brands,
      materials: labelled(r!.materials, CATALOGUE_MATERIAL_LABEL),
      colours: labelled(r!.colours, CATALOGUE_COLOUR_LABEL),
      styles: r!.styles.map((x) => ({ value: x.value, label: words(x.value), count: x.count })),
      categories: labelled(r!.categories, CATALOGUE_CATEGORY_LABEL),
    };
  }

  private async variantsOf(ids: string[]): Promise<VariantRow[]> {
    if (ids.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT v.id, v.product_id, v.code, v.label, v.width_mm, v.depth_mm, v.height_mm,
             v.front_access, v.size_provenance, v.legacy_library_id
        FROM catalogue_variants v
       WHERE v.product_id = ANY(${pgArray(ids, 'uuid')}) AND v.status = 'active'
       ORDER BY v.width_mm, v.code`)) as unknown as VariantRow[];
  }

  private async availabilityOf(ids: string[]): Promise<AvailRow[]> {
    if (ids.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT v.product_id, a.variant_id, a.city, a.status, a.as_of, a.source
        FROM catalogue_availability a JOIN catalogue_variants v ON v.id = a.variant_id
       WHERE v.product_id = ANY(${pgArray(ids, 'uuid')}) AND v.status = 'active'
       ORDER BY a.city, a.variant_id`)) as unknown as AvailRow[];
  }

  /** Images under a permission in force, from clean files with a derivative, in staff order. */
  private async imagesOf(ids: string[], perProduct: number): Promise<ImageRow[]> {
    if (ids.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT product_id, alt_text, credit, id, variants, variants_meta FROM (
        SELECT i.product_id, i.alt_text, r.attribution_text AS credit, f.id, f.variants,
               f.variants_meta,
               row_number() OVER (PARTITION BY i.product_id ORDER BY i.position, i.created_at) AS n
          FROM catalogue_product_images i
          -- Scenario 2 W0.06: the one rights check (display and in force), as permissionCurrent.
          JOIN asset_rights_v r ON r.store = 'catalogue_product_images' AND r.asset_id = i.id
          JOIN files f ON f.id = i.file_id
         WHERE i.product_id = ANY(${pgArray(ids, 'uuid')}) AND r.display AND r.current
           AND f.scan_status = 'clean' AND f.deleted_at IS NULL) x
       WHERE n <= ${perProduct}
       ORDER BY product_id, n`)) as unknown as ImageRow[];
  }

  private async finishesOf(variantIds: string[]) {
    if (variantIds.length === 0) return [];
    return (await this.db.execute(sql`
      SELECT vf.variant_id, f.slug, f.label, f.swatch_hex, vf.is_default
        FROM catalogue_variant_finishes vf JOIN catalogue_finishes f ON f.id = vf.finish_id
       WHERE vf.variant_id = ANY(${pgArray(variantIds, 'uuid')})
       ORDER BY vf.is_default DESC, f.slug`)) as unknown as {
      variant_id: string;
      slug: string;
      label: string;
      swatch_hex: string;
      is_default: boolean;
    }[];
  }

  private async image(row: ImageRow, size: 'display' | 'thumb'): Promise<CatalogueImage | null> {
    const img = await publicImage(
      this.storage,
      { id: row.id, variants: row.variants, variants_meta: row.variants_meta },
      size,
      row.alt_text,
    );
    return img ? { image: img, credit: row.credit } : null;
  }

  private async gallery(images: ImageRow[]): Promise<CatalogueImage[]> {
    const out = await Promise.all(images.map((i) => this.image(i, 'display')));
    return out.filter((x): x is CatalogueImage => x !== null);
  }

  private async cards(
    rows: CardRow[],
    pre?: { variants: VariantRow[]; avail: AvailRow[]; images: ImageRow[] },
  ): Promise<CatalogueCard[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [variants, avail, images] = pre
      ? [pre.variants, pre.avail, pre.images]
      : await Promise.all([this.variantsOf(ids), this.availabilityOf(ids), this.imagesOf(ids, 1)]);
    const out: CatalogueCard[] = [];
    for (const r of rows) {
      const vs = variants.filter((v) => v.product_id === r.id);
      if (vs.length === 0) continue;
      const first = images.find((i) => i.product_id === r.id);
      const ws = vs.map((v) => v.width_mm);
      const ds = vs.map((v) => v.depth_mm);
      const hs = vs.map((v) => v.height_mm);
      out.push({
        id: r.id,
        name: r.name,
        brand: r.brand,
        brand_slug: r.brand_slug,
        category: r.category,
        styles: r.styles.slice(0, 20),
        materials: known(r.materials, CatalogueMaterial.options),
        colours: known(r.colours, CatalogueColour.options),
        cover: first ? await this.image(first, 'thumb') : null,
        data_state: catalogueDataState({
          status: 'active',
          review_state: 'approved',
          variants: vs,
          availability: avail.filter((a) => a.product_id === r.id),
        }),
        size: {
          min_width_mm: Math.min(...ws),
          max_width_mm: Math.max(...ws),
          min_depth_mm: Math.min(...ds),
          max_depth_mm: Math.max(...ds),
          min_height_mm: Math.min(...hs),
          max_height_mm: Math.max(...hs),
        },
        size_count: vs.length,
      });
    }
    return out;
  }
}
