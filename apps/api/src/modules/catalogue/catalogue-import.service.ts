import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CATALOGUE_IMPORT_COLUMNS,
  CATALOGUE_IMPORT_ERRORS_MAX,
  CatalogueCategory,
  CataloguePriceType,
  FrontAccess,
  SizeProvenance,
  type CatalogueImportErrorCode,
  type CatalogueImportKind,
  type CatalogueImportRequest,
  type CatalogueImportResult,
  type CatalogueImportRowError,
  type CatalogueImportRunList,
} from '@tatva/contracts';
import { CsvError, isFormulaCell, parseCsv } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { recordEvent } from './catalogue-rules';
import { pgArray } from './sql-array';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** The demo maker's rows come from migration 0050 only; no file may write them. */
export const DEMO_MAKER = 'tatva-demo';

const SLUG = /^[a-z0-9][a-z0-9-]{1,59}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INT = /^\d+$/;

interface ProductRow {
  line: number;
  maker_slug: string;
  maker_name: string;
  product_slug: string;
  product_name: string;
  category: string;
  styles: string[];
  variant_code: string;
  variant_label: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  front_access: string;
  size_provenance: string;
  size_evidence_ref: string | null;
  finish_slugs: string[];
  default_finish_slug: string | null;
}

interface PriceRow {
  line: number;
  variant_id: string;
  amount_paise: number;
  city: string;
  observed_on: string;
  source: string;
  source_ref: string | null;
  price_type: string;
}

type Cells = Record<string, string>;

/** Today in India (the date a staff member reads on their calendar), `YYYY-MM-DD`. */
function todayInIndia(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * DS-032 tasks 8 to 10 (BF-092): the staff CSV import. The file's byte size is checked against
 * `limits.catalogue_import` before it is read. Every row is validated and every error collected
 * with its row and column. A dry run writes only the import-run row. A real run writes all rows
 * in one transaction with one audit row, or nothing at all when any row has an error (all or
 * nothing, D-DS-305): the answer is then 422 `CATALOGUE_IMPORT_INVALID` with the rows. The server
 * never fetches a URL found in a cell (D-TC-57); `size_evidence_ref` and `source_ref` are text.
 * Text cells that would run as a spreadsheet formula are refused (D-DS-307).
 */
@Injectable()
export class CatalogueImportService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async run(
    staff: StaffActor,
    body: CatalogueImportRequest,
    reason: string,
  ): Promise<CatalogueImportResult> {
    const limits = await this.settings.get(
      SETTING.catalogueImport.key,
      SETTING.catalogueImport.schema,
    );
    const bytes = Buffer.byteLength(body.csv, 'utf8');
    if (bytes > limits.max_bytes)
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: limits.max_bytes, bytes });
    const sha = createHash('sha256').update(body.csv, 'utf8').digest('hex');

    const errors: CatalogueImportRowError[] = [];
    let failed = new Set<number>();
    const add = (
      row: number,
      column: string,
      code: CatalogueImportErrorCode,
      message: string,
      value = '',
    ) => {
      failed.add(row);
      if (errors.length < CATALOGUE_IMPORT_ERRORS_MAX)
        errors.push({
          row,
          column,
          code,
          message: message.slice(0, 200),
          value: value.slice(0, 60),
        });
    };

    let records: { line: number; cells: Cells }[] = [];
    let total = 0;
    try {
      const parsed = parseCsv(body.csv, { maxRows: limits.max_rows + 1 });
      const header = (parsed.rows[0] ?? []).map((h) => h.trim());
      const want = CATALOGUE_IMPORT_COLUMNS[body.kind] as readonly string[];
      if (header.length !== want.length || header.some((h, i) => h !== want[i])) {
        add(1, '*', 'HEADER', `The first row must be: ${want.join(',')}`, header.join(','));
      } else {
        for (let i = 1; i < parsed.rows.length; i++) {
          const row = parsed.rows[i]!;
          const line = parsed.lines[i]!;
          total++;
          if (row.length !== want.length) {
            add(line, '*', 'TYPE', `This row has ${row.length} cells; it needs ${want.length}.`);
            continue;
          }
          const cells: Cells = {};
          want.forEach((c, j) => (cells[c] = row[j]!.trim()));
          records.push({ line, cells });
        }
      }
    } catch (err) {
      if (!(err instanceof CsvError)) throw err;
      add(err.line, '*', err.code === 'TOO_MANY_ROWS' ? 'RANGE' : 'TYPE', err.message);
      records = [];
    }

    let products: ProductRow[] = [];
    let prices: PriceRow[] = [];
    if (body.kind === 'products') products = await this.checkProducts(records, add);
    else prices = await this.checkPrices(records, add, limits.cities);
    failed = new Set([...failed].filter((r) => r > 1));
    const headerBad = errors.some((e) => e.code === 'HEADER');
    const rowsFailed = failed.size;
    const clean = errors.length === 0;
    const result = (runId: string, written: boolean): CatalogueImportResult => ({
      run_id: runId,
      kind: body.kind,
      dry_run: body.dry_run,
      content_sha256: sha,
      rows_total: total,
      rows_ok: headerBad ? 0 : Math.max(0, total - rowsFailed),
      rows_failed: headerBad ? total : rowsFailed,
      written,
      errors,
    });

    if (body.dry_run || !clean) {
      const runId = await this.insertRun(
        this.db,
        staff,
        body.kind,
        body.dry_run,
        sha,
        result('', false),
      );
      const out = result(runId, false);
      if (!body.dry_run)
        throw new ApiError('CATALOGUE_IMPORT_INVALID', {
          run_id: runId,
          rows_failed: out.rows_failed,
          rows: errors,
        });
      return out;
    }

    return this.db.transaction(async (tx) => {
      const runId = await this.insertRun(tx, staff, body.kind, false, sha, result('', true));
      if (body.kind === 'products') await this.writeProducts(tx, staff, products);
      else await this.writePrices(tx, runId, prices);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.import',
        entityType: 'catalogue_import_run',
        entityId: runId,
        after: { kind: body.kind, rows: total, content_sha256: sha },
      });
      return result(runId, true);
    });
  }

  private async insertRun(
    run: Pick<Tx, 'execute'>,
    staff: StaffActor,
    kind: CatalogueImportKind,
    dryRun: boolean,
    sha: string,
    r: CatalogueImportResult,
  ): Promise<string> {
    const [row] = (await run.execute(sql`
      INSERT INTO catalogue_import_runs (staff_id, kind, dry_run, content_sha256, rows_total,
                                         rows_ok, rows_failed, errors)
      VALUES (${staff.staffId}, ${kind}, ${dryRun}, ${sha}, ${r.rows_total}, ${r.rows_ok},
              ${r.rows_failed}, ${JSON.stringify(r.errors)}::jsonb)
      RETURNING id`)) as unknown as { id: string }[];
    return row!.id;
  }

  // ------------------------------------------------------------------------------------------
  // Products

  private async checkProducts(
    records: { line: number; cells: Cells }[],
    add: (
      row: number,
      column: string,
      code: CatalogueImportErrorCode,
      message: string,
      value?: string,
    ) => void,
  ): Promise<ProductRow[]> {
    if (records.length === 0) return [];
    const finishRows = (await this.db.execute(
      sql`SELECT slug FROM catalogue_finishes`,
    )) as unknown as { slug: string }[];
    const finishes = new Set(finishRows.map((f) => f.slug));
    const makerRows = (await this.db.execute(sql`
      SELECT m.slug, m.status AS maker_status, s.status AS source_status
        FROM catalogue_makers m LEFT JOIN content_sources s ON s.id = m.source_id`)) as unknown as {
      slug: string;
      maker_status: string;
      source_status: string | null;
    }[];
    const makers = new Map(makerRows.map((m) => [m.slug, m]));
    const seen = new Map<string, number>();
    const productFirst = new Map<string, { line: number; category: string; name: string }>();
    const out: ProductRow[] = [];
    const TEXT = ['maker_name', 'product_name', 'variant_label', 'size_evidence_ref'];

    for (const { line, cells } of records) {
      let ok = true;
      const bad = (column: string, code: CatalogueImportErrorCode, message: string) => {
        ok = false;
        add(line, column, code, message, cells[column] ?? '');
      };
      for (const c of [
        'maker_slug',
        'maker_name',
        'product_slug',
        'product_name',
        'category',
        'variant_code',
        'variant_label',
        'width_mm',
        'depth_mm',
        'height_mm',
        'front_access',
        'size_provenance',
      ])
        if (!cells[c]) bad(c, 'REQUIRED', 'This cell is empty.');
      for (const c of TEXT)
        if (cells[c] && isFormulaCell(cells[c]))
          bad(c, 'FORMULA', 'A cell may not start with =, +, - or @.');
      for (const c of ['maker_slug', 'product_slug'])
        if (cells[c] && !SLUG.test(cells[c]))
          bad(c, 'TYPE', 'Use lower-case letters, numbers and hyphens (2 to 60).');
      if (cells.maker_slug === DEMO_MAKER)
        bad('maker_slug', 'TYPE', 'The demo maker cannot be imported; its rows are fixed.');
      if (cells.product_name && (cells.product_name.length < 2 || cells.product_name.length > 120))
        bad('product_name', 'RANGE', 'A product name is 2 to 120 characters.');
      if (cells.maker_name && cells.maker_name.length > 120)
        bad('maker_name', 'RANGE', 'A maker name is at most 120 characters.');
      if (cells.variant_code && cells.variant_code.length > 60)
        bad('variant_code', 'RANGE', 'A variant code is at most 60 characters.');
      if (cells.variant_label && cells.variant_label.length > 120)
        bad('variant_label', 'RANGE', 'A variant label is at most 120 characters.');
      if (cells.category && !CatalogueCategory.safeParse(cells.category).success)
        bad('category', 'UNKNOWN_CATEGORY', 'This category is not in the catalogue list.');
      const styles = (cells.styles ?? '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      if (styles.length > 20 || styles.some((s) => !SLUG.test(s)))
        bad('styles', 'TYPE', 'Styles are up to 20 slugs separated by semicolons.');
      const size: Record<string, number> = {};
      for (const c of ['width_mm', 'depth_mm', 'height_mm']) {
        const v = cells[c];
        if (!v) continue;
        if (!INT.test(v)) bad(c, 'TYPE', 'A size is a whole number of millimetres.');
        else if (Number(v) < 10 || Number(v) > 20_000)
          bad(c, 'RANGE', 'A size is between 10 and 20,000 mm.');
        else size[c] = Number(v);
      }
      if (cells.front_access && !FrontAccess.safeParse(cells.front_access).success)
        bad('front_access', 'TYPE', 'Use none, hinged_doors, sliding_doors, drawers or seat.');
      if (cells.size_provenance && !SizeProvenance.safeParse(cells.size_provenance).success)
        bad('size_provenance', 'TYPE', 'Use demo_template or manufacturer_confirmed.');
      if (cells.size_provenance === 'manufacturer_confirmed') {
        const maker = makers.get(cells.maker_slug ?? '');
        if (!cells.size_evidence_ref)
          bad(
            'size_evidence_ref',
            'SIZE_EVIDENCE_MISSING',
            "A maker's size needs the evidence reference (spec sheet or upload id).",
          );
        else if (
          maker &&
          (maker.maker_status !== 'active' ||
            (maker.source_status !== null && maker.source_status !== 'active'))
        )
          bad(
            'size_evidence_ref',
            'SIZE_EVIDENCE_MISSING',
            "This maker's agreement is not active, so its sizes cannot be confirmed.",
          );
      }
      const fs = (cells.finish_slugs ?? '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const unknown = fs.find((f) => !finishes.has(f));
      if (unknown)
        bad('finish_slugs', 'UNKNOWN_FINISH', `There is no finish "${unknown.slice(0, 40)}".`);
      if (fs.length > 40) bad('finish_slugs', 'RANGE', 'At most 40 finishes per variant.');
      const def = cells.default_finish_slug || null;
      if (def && !fs.includes(def))
        bad('default_finish_slug', 'UNKNOWN_FINISH', 'The default finish must be in finish_slugs.');
      const key = `${cells.maker_slug}/${cells.product_slug}/${cells.variant_code}`;
      const dup = seen.get(key);
      if (dup !== undefined)
        bad('variant_code', 'DUPLICATE_IN_FILE', `This variant is also on row ${dup}.`);
      else seen.set(key, line);
      const pkey = `${cells.maker_slug}/${cells.product_slug}`;
      const first = productFirst.get(pkey);
      if (first && (first.category !== cells.category || first.name !== cells.product_name))
        bad(
          'product_name',
          'TYPE',
          `The product's name or category differs from row ${first.line}.`,
        );
      else if (!first)
        productFirst.set(pkey, {
          line,
          category: cells.category ?? '',
          name: cells.product_name ?? '',
        });
      if (!ok) continue;
      out.push({
        line,
        maker_slug: cells.maker_slug!,
        maker_name: cells.maker_name!,
        product_slug: cells.product_slug!,
        product_name: cells.product_name!,
        category: cells.category!,
        styles,
        variant_code: cells.variant_code!,
        variant_label: cells.variant_label!,
        width_mm: size.width_mm!,
        depth_mm: size.depth_mm!,
        height_mm: size.height_mm!,
        front_access: cells.front_access!,
        size_provenance: cells.size_provenance!,
        size_evidence_ref: cells.size_evidence_ref || null,
        finish_slugs: fs,
        default_finish_slug: def,
      });
    }
    return out;
  }

  private async writeProducts(tx: Tx, staff: StaffActor, rows: ProductRow[]): Promise<void> {
    const created = new Set<string>();
    for (const r of rows) {
      const [maker] = (await tx.execute(sql`
        INSERT INTO catalogue_makers (slug, name) VALUES (${r.maker_slug}, ${r.maker_name})
        ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
        RETURNING id`)) as unknown as { id: string }[];
      const [product] = (await tx.execute(sql`
        INSERT INTO catalogue_products (maker_id, slug, name, category, styles, created_by_staff)
        VALUES (${maker!.id}, ${r.product_slug}, ${r.product_name}, ${r.category},
                ${pgArray(r.styles, 'text')}, ${staff.staffId})
        ON CONFLICT (maker_id, slug) DO UPDATE
          SET name = EXCLUDED.name, category = EXCLUDED.category, styles = EXCLUDED.styles
        RETURNING id, (xmax = 0) AS inserted`)) as unknown as { id: string; inserted: boolean }[];
      // EC-004: a new product lands in review (column default) with its first history entry.
      if (product!.inserted && !created.has(product!.id)) {
        created.add(product!.id);
        await recordEvent(tx, {
          productId: product!.id,
          kind: 'imported',
          staffId: staff.staffId,
          reason: null,
          changes: { maker: r.maker_slug, product: r.product_slug },
          bump: false,
        });
      }
      const [variant] = (await tx.execute(sql`
        INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                        front_access, size_provenance, size_evidence_ref)
        VALUES (${product!.id}, ${r.variant_code}, ${r.variant_label}, ${r.width_mm},
                ${r.depth_mm}, ${r.height_mm}, ${r.front_access}, ${r.size_provenance},
                ${r.size_evidence_ref})
        ON CONFLICT (product_id, code) DO UPDATE
          SET label = EXCLUDED.label, width_mm = EXCLUDED.width_mm,
              depth_mm = EXCLUDED.depth_mm, height_mm = EXCLUDED.height_mm,
              front_access = EXCLUDED.front_access, size_provenance = EXCLUDED.size_provenance,
              size_evidence_ref = EXCLUDED.size_evidence_ref, status = 'active'
        RETURNING id`)) as unknown as { id: string }[];
      await tx.execute(
        sql`DELETE FROM catalogue_variant_finishes WHERE variant_id = ${variant!.id}`,
      );
      if (r.finish_slugs.length)
        await tx.execute(sql`
          INSERT INTO catalogue_variant_finishes (variant_id, finish_id, is_default)
          SELECT ${variant!.id}, f.id, f.slug = ${r.default_finish_slug}
            FROM catalogue_finishes f WHERE f.slug = ANY(${pgArray(r.finish_slugs, 'text')})`);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Prices

  private async checkPrices(
    records: { line: number; cells: Cells }[],
    add: (
      row: number,
      column: string,
      code: CatalogueImportErrorCode,
      message: string,
      value?: string,
    ) => void,
    settingCities: readonly string[],
  ): Promise<PriceRow[]> {
    if (records.length === 0) return [];
    const localityRows = (await this.db.execute(
      sql`SELECT DISTINCT city_slug FROM localities`,
    )) as unknown as { city_slug: string }[];
    const cities = new Set([...settingCities, ...localityRows.map((l) => l.city_slug)]);
    const variantRows = (await this.db.execute(sql`
      SELECT v.id, m.slug AS maker_slug, p.slug AS product_slug, v.code
        FROM catalogue_variants v
        JOIN catalogue_products p ON p.id = v.product_id
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE m.slug <> ${DEMO_MAKER}`)) as unknown as {
      id: string;
      maker_slug: string;
      product_slug: string;
      code: string;
    }[];
    const variants = new Map(
      variantRows.map((v) => [`${v.maker_slug}/${v.product_slug}/${v.code}`, v.id]),
    );
    const today = todayInIndia();
    const seen = new Map<string, number>();
    const out: PriceRow[] = [];
    for (const { line, cells } of records) {
      let ok = true;
      const bad = (column: string, code: CatalogueImportErrorCode, message: string) => {
        ok = false;
        add(line, column, code, message, cells[column] ?? '');
      };
      for (const c of ['maker_slug', 'product_slug', 'variant_code', 'amount_paise', 'price_type'])
        if (!cells[c]) bad(c, 'REQUIRED', 'This cell is empty.');
      for (const c of ['city', 'observed_on', 'source'])
        if (!cells[c])
          bad(
            c,
            'PRICE_SOURCE_MISSING',
            'A price needs its city, the date it was seen and who published it.',
          );
      for (const c of ['source', 'source_ref'])
        if (cells[c] && isFormulaCell(cells[c]))
          bad(c, 'FORMULA', 'A cell may not start with =, +, - or @.');
      if (cells.source && cells.source.length > 120)
        bad('source', 'RANGE', 'A source is at most 120 characters.');
      if (cells.source_ref && cells.source_ref.length > 300)
        bad('source_ref', 'RANGE', 'A source reference is at most 300 characters.');
      const key = `${cells.maker_slug}/${cells.product_slug}/${cells.variant_code}`;
      const variantId = variants.get(key);
      if (cells.maker_slug && cells.product_slug && cells.variant_code && !variantId)
        bad(
          'variant_code',
          'UNKNOWN_PRODUCT',
          'No catalogue variant has this maker, product and code.',
        );
      const amount = cells.amount_paise ?? '';
      if (amount && !INT.test(amount)) bad('amount_paise', 'TYPE', 'An amount is whole paise.');
      else if (amount && (Number(amount) < 1 || Number(amount) > 10_000_000_000))
        bad('amount_paise', 'RANGE', 'An amount is between 1 and 10,000,000,000 paise.');
      if (cells.city && !cities.has(cells.city))
        bad('city', 'UNKNOWN_CITY', 'This city is not in the accepted list.');
      if (cells.observed_on) {
        const d = cells.observed_on;
        if (
          !DATE.test(d) ||
          Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ||
          new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d
        )
          bad('observed_on', 'TYPE', 'A date is written YYYY-MM-DD.');
        else if (d > today)
          bad('observed_on', 'FUTURE_DATE', 'A price cannot be seen in the future.');
      }
      if (cells.price_type && !CataloguePriceType.safeParse(cells.price_type).success)
        bad('price_type', 'TYPE', 'Use mrp, list or retailer_advertised.');
      const dkey = `${key}/${cells.city}/${cells.observed_on}/${cells.price_type}`;
      const dup = seen.get(dkey);
      if (dup !== undefined)
        bad('observed_on', 'DUPLICATE_IN_FILE', `This price is also on row ${dup}.`);
      else seen.set(dkey, line);
      if (!ok) continue;
      out.push({
        line,
        variant_id: variantId!,
        amount_paise: Number(amount),
        city: cells.city!,
        observed_on: cells.observed_on!,
        source: cells.source!,
        source_ref: cells.source_ref || null,
        price_type: cells.price_type!,
      });
    }
    return out;
  }

  private async writePrices(tx: Tx, runId: string, rows: PriceRow[]): Promise<void> {
    for (const r of rows)
      await tx.execute(sql`
        INSERT INTO catalogue_prices (variant_id, amount_paise, currency, city, observed_on, source,
                                      source_ref, price_type, import_run_id)
        VALUES (${r.variant_id}, ${r.amount_paise}, 'INR', ${r.city}, ${r.observed_on}::date,
                ${r.source}, ${r.source_ref}, ${r.price_type}, ${runId})`);
  }

  async runs(): Promise<CatalogueImportRunList> {
    const rows = (await this.db.execute(sql`
      SELECT id, kind, dry_run, content_sha256, rows_total, rows_ok, rows_failed, created_at
        FROM catalogue_import_runs ORDER BY created_at DESC, id DESC LIMIT 100`)) as unknown as {
      id: string;
      kind: CatalogueImportKind;
      dry_run: boolean;
      content_sha256: string;
      rows_total: number;
      rows_ok: number;
      rows_failed: number;
      created_at: string | Date;
    }[];
    return {
      data: rows.map((r) => ({
        ...r,
        created_at: new Date(r.created_at).toISOString().replace(/\.\d{3}Z$/, '.000Z'),
      })),
    };
  }
}
