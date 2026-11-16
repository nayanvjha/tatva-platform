import { Inject, Injectable } from '@nestjs/common';
import {
  RATE_CARD_CSV_COLUMNS,
  RATE_CARD_ERRORS_MAX,
  RateBudgetBand,
  RateCardItem,
  RateCategory,
  QuotationUnit,
  type AdminRateCard,
  type AdminRateCardList,
  type CreateRateCard,
  type RateCard,
  type RateCardList,
  type RateCardRowError,
  type RateCardRowErrorCode,
} from '@tatva/contracts';
import { CsvError, isFormulaCell, parseCsv } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** Items on one card (the contract's own cap). */
const MAX_ITEMS = 500;
const RUPEES = /^\d{1,7}(\.\d{1,2})?$/;

interface CardRow {
  id: string;
  title: string;
  source_kind: 'public_works_schedule';
  source_name: string;
  source_url: string;
  edition: string;
  city_slug: string;
  effective_date: string | Date;
  retrieved_on: string | Date;
  review_by: string | Date;
  band_method: string;
  licence_note: string;
  status: 'draft' | 'published' | 'withdrawn';
  entered_by_staff_id: string | null;
  entered_by: string | null;
  published_by: string | null;
  published_at: string | Date | null;
  withdrawn_at: string | Date | null;
  created_at: string | Date;
  item_count: number;
}

interface ItemRow {
  card_id: string;
  item_code: string;
  category: RateCardItem['category'];
  description: string;
  unit: RateCardItem['unit'];
  budget_band: RateCardItem['budget_band'];
  low_paise: string | number;
  high_paise: string | number;
  notes: string;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const day = (v: string | Date) =>
  typeof v === 'string'
    ? v.slice(0, 10)
    : new Date(v.getTime() - v.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** Today in India (UTC+5:30), `YYYY-MM-DD`. */
export function todayIndia(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * A city's display name from its slug (D-DS-330): "gurugram" reads "Gurugram". No cities table
 * exists (`localities` holds Gurugram only); the slug list staff may use is the catalogue's.
 */
export function cityName(slug: string): string {
  return slug
    .split('-')
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** Rupees with up to two decimals ("1234.5") as whole paise, by string arithmetic. */
export function rupeesToPaise(text: string): number {
  const [whole, frac = ''] = text.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

/**
 * DS-058 items 2 and 5 run by BF-131 (SD-12 B, staged): rate cards. Staff enter a draft card from
 * a dated public works schedule with its items as CSV (all rows checked, all or nothing); a
 * different staff member publishes it (D-DS-329); a published card is never edited, only
 * withdrawn, and a correction is a new card (the database enforces both). Every write is audited
 * with the staff reason. Members read published cards only when both `features.plan_estimates`
 * and `features.plan_estimates_display` are on; the second waits for the publisher's written
 * permission (D-DS-071). No AI reads or writes anything here (D-DS-074).
 */
@Injectable()
export class RateCardsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async flag(key: { key: string; schema: typeof SETTING.planEstimates.schema }) {
    return (await this.settings.get(key.key, key.schema)).enabled;
  }

  /** True when members may see rupee bands: estimates on and the display permission recorded. */
  async displayOn(): Promise<boolean> {
    return (
      (await this.flag(SETTING.planEstimates)) && (await this.flag(SETTING.planEstimatesDisplay))
    );
  }

  /** 404 unless members may see rupee bands (BF-131 requirement 4, D-BF-1312). */
  async assertDisplayOn(): Promise<void> {
    if (!(await this.displayOn())) throw new ApiError('NOT_FOUND');
  }

  private async rows(where: ReturnType<typeof sql>): Promise<CardRow[]> {
    return (await this.db.execute(sql`
      SELECT c.id, c.title, c.source_kind, c.source_name, c.source_url, c.edition, c.city_slug,
             c.effective_date::text AS effective_date, c.retrieved_on::text AS retrieved_on,
             c.review_by::text AS review_by, c.band_method, c.licence_note, c.status,
             c.entered_by_staff_id, e.email AS entered_by, p.email AS published_by,
             c.published_at, c.withdrawn_at, c.created_at,
             (SELECT count(*)::int FROM rate_card_items i WHERE i.card_id = c.id) AS item_count
        FROM rate_cards c
        LEFT JOIN staff e ON e.id = c.entered_by_staff_id
        LEFT JOIN staff p ON p.id = c.published_by_staff_id
       WHERE ${where}
       ORDER BY c.effective_date DESC, c.created_at DESC
       LIMIT 200`)) as unknown as CardRow[];
  }

  private async items(cardIds: string[]): Promise<Map<string, RateCardItem[]>> {
    const out = new Map<string, RateCardItem[]>();
    if (cardIds.length === 0) return out;
    const list = sql.join(
      cardIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const rows = (await this.db.execute(sql`
      SELECT card_id, item_code, category, description, unit, budget_band, low_paise, high_paise, notes
        FROM rate_card_items WHERE card_id IN (${list})
       ORDER BY item_code`)) as unknown as ItemRow[];
    for (const r of rows) {
      const list = out.get(r.card_id) ?? [];
      list.push({
        item_code: r.item_code,
        category: r.category,
        description: r.description,
        unit: r.unit,
        budget_band: r.budget_band,
        low_paise: Number(r.low_paise),
        high_paise: Number(r.high_paise),
        notes: r.notes,
      });
      out.set(r.card_id, list);
    }
    return out;
  }

  private summary(r: CardRow) {
    return {
      id: r.id,
      title: r.title,
      source_kind: r.source_kind,
      source_name: r.source_name,
      source_url: r.source_url,
      edition: r.edition,
      city_slug: r.city_slug,
      city_name: cityName(r.city_slug),
      effective_date: day(r.effective_date),
      review_by: day(r.review_by),
      band_method: r.band_method,
    };
  }

  private toMember(r: CardRow, items: RateCardItem[]): RateCard {
    return { ...this.summary(r), published_at: iso(r.published_at!), items };
  }

  private toAdmin(r: CardRow, items: RateCardItem[]): AdminRateCard {
    return {
      ...this.summary(r),
      status: r.status,
      retrieved_on: day(r.retrieved_on),
      licence_note: r.licence_note,
      entered_by: r.entered_by ?? 'Former staff member',
      published_by: r.status === 'draft' ? null : (r.published_by ?? 'Former staff member'),
      published_at: r.published_at ? iso(r.published_at) : null,
      withdrawn_at: r.withdrawn_at ? iso(r.withdrawn_at) : null,
      created_at: iso(r.created_at),
      item_count: r.item_count,
      due_for_review: todayIndia() > day(r.review_by),
      items,
    };
  }

  // Member reads ------------------------------------------------------------------------------

  /** `GET /rate-cards?city=`: published cards for the city, newest first (at most 20). */
  async published(city: string): Promise<RateCardList> {
    await this.assertDisplayOn();
    const rows = (await this.rows(sql`c.status = 'published' AND c.city_slug = ${city}`)).slice(
      0,
      20,
    );
    const items = await this.items(rows.map((r) => r.id));
    return { data: rows.map((r) => this.toMember(r, items.get(r.id) ?? [])) };
  }

  /** One published card for the engine (the newest for the city when `id` is not given). */
  async publishedCard(city: string, id?: string): Promise<RateCard | null> {
    const rows = await this.rows(
      id
        ? sql`c.status = 'published' AND c.id = ${id}::uuid`
        : sql`c.status = 'published' AND c.city_slug = ${city}`,
    );
    const row = rows[0];
    if (!row) return null;
    const items = await this.items([row.id]);
    return this.toMember(row, items.get(row.id) ?? []);
  }

  // Staff -------------------------------------------------------------------------------------

  async adminList(): Promise<AdminRateCardList> {
    const rows = await this.rows(sql`TRUE`);
    return {
      data: rows.map((r) => {
        const { items: _items, ...rest } = this.toAdmin(r, []);
        return rest;
      }),
    };
  }

  async adminGet(id: string): Promise<AdminRateCard> {
    const [row] = await this.rows(sql`c.id = ${id}::uuid`);
    if (!row) throw new ApiError('NOT_FOUND');
    const items = await this.items([row.id]);
    return this.toAdmin(row, items.get(row.id) ?? []);
  }

  /** Every row checked; any error answers 422 `RATE_CARD_INVALID` with the rows, nothing written. */
  checkItems(csv: string): { items: RateCardItem[]; errors: RateCardRowError[] } {
    const errors: RateCardRowError[] = [];
    const add = (
      row: number,
      column: string,
      code: RateCardRowErrorCode,
      message: string,
      value = '',
    ) => {
      if (errors.length < RATE_CARD_ERRORS_MAX)
        errors.push({
          row,
          column,
          code,
          message: message.slice(0, 200),
          value: value.slice(0, 60),
        });
    };
    const items: RateCardItem[] = [];
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(csv, { maxRows: MAX_ITEMS + 1 });
    } catch (err) {
      if (!(err instanceof CsvError)) throw err;
      add(err.line, '*', err.code === 'TOO_MANY_ROWS' ? 'TOO_MANY_ROWS' : 'PARSE', err.message);
      return { items, errors };
    }
    const header = (parsed.rows[0] ?? []).map((h) => h.trim());
    const want = RATE_CARD_CSV_COLUMNS as readonly string[];
    if (header.length !== want.length || header.some((h, i) => h !== want[i])) {
      add(1, '*', 'HEADER', `The first row must be: ${want.join(',')}`, header.join(','));
      return { items, errors };
    }
    if (parsed.rows.length < 2) add(1, '*', 'EMPTY', 'The file has no item rows.');
    const codes = new Set<string>();
    const picks = new Set<string>();
    for (let i = 1; i < parsed.rows.length; i++) {
      const row = parsed.rows[i]!;
      const line = parsed.lines[i]!;
      if (row.length !== want.length) {
        add(line, '*', 'TYPE', `This row has ${row.length} cells; it needs ${want.length}.`);
        continue;
      }
      const c: Record<string, string> = {};
      want.forEach((k, j) => (c[k] = row[j]!.trim()));
      let bad = false;
      const fail = (col: string, code: RateCardRowErrorCode, msg: string) => {
        bad = true;
        add(line, col, code, msg, c[col] ?? '');
      };
      for (const col of ['item_code', 'description', 'notes'])
        if (c[col] && isFormulaCell(c[col]!))
          fail(col, 'FORMULA', 'Text may not start with =, +, - or @.');
      for (const col of [
        'item_code',
        'category',
        'description',
        'unit',
        'low_rupees',
        'high_rupees',
      ])
        if (!c[col]) fail(col, 'EMPTY', 'This cell is required.');
      if (bad) continue;
      if (!RateCategory.safeParse(c.category).success)
        fail('category', 'TYPE', `Use one of: ${RateCategory.options.join(', ')}.`);
      if (!QuotationUnit.safeParse(c.unit).success)
        fail('unit', 'TYPE', `Use one of: ${QuotationUnit.options.join(', ')}.`);
      if (c.budget_band && !RateBudgetBand.safeParse(c.budget_band).success)
        fail('budget_band', 'TYPE', `Leave empty or use: ${RateBudgetBand.options.join(', ')}.`);
      for (const col of ['low_rupees', 'high_rupees'])
        if (!RUPEES.test(c[col]!)) fail(col, 'TYPE', 'Rupees, up to two decimals, no commas.');
      if (bad) continue;
      const item = {
        item_code: c.item_code!,
        category: c.category as RateCardItem['category'],
        description: c.description!,
        unit: c.unit as RateCardItem['unit'],
        budget_band: (c.budget_band || null) as RateCardItem['budget_band'],
        low_paise: rupeesToPaise(c.low_rupees!),
        high_paise: rupeesToPaise(c.high_rupees!),
        notes: c.notes ?? '',
      };
      const ok = RateCardItem.safeParse(item);
      if (!ok.success) {
        const issue = ok.error.issues[0]!;
        const col =
          issue.path[0] === 'low_paise'
            ? 'low_rupees'
            : issue.path[0] === 'high_paise'
              ? 'high_rupees'
              : String(issue.path[0] ?? '*');
        fail(
          col,
          'RANGE',
          issue.message === 'low_above_high'
            ? 'The low rate is above the high rate.'
            : `Not accepted (${issue.message}).`,
        );
        continue;
      }
      if (codes.has(item.item_code)) {
        fail('item_code', 'DUPLICATE', 'This item code is already on the card.');
        continue;
      }
      const pick = `${item.category}|${item.unit}|${item.budget_band ?? ''}`;
      if (picks.has(pick)) {
        fail(
          'budget_band',
          'DUPLICATE',
          'Another row has the same category, unit and budget mark; the estimate would not know which to use.',
        );
        continue;
      }
      codes.add(item.item_code);
      picks.add(pick);
      items.push(ok.data);
    }
    return { items, errors };
  }

  async create(staff: StaffActor, body: CreateRateCard, reason: string): Promise<AdminRateCard> {
    const dates: [string, boolean, string][] = [
      ['retrieved_on', body.retrieved_on >= body.effective_date, 'on or after the effective date'],
      ['review_by', body.review_by > body.effective_date, 'after the effective date'],
      ['retrieved_on', body.retrieved_on <= todayIndia(), 'not in the future'],
    ];
    const bad = dates.find(([, ok]) => !ok);
    if (bad) throw new ApiError('VALIDATION_FAILED', { field: bad[0], rule: bad[2] });
    const limits = await this.settings.get(
      SETTING.catalogueImport.key,
      SETTING.catalogueImport.schema,
    );
    if (!limits.cities.includes(body.city_slug))
      throw new ApiError('VALIDATION_FAILED', { field: 'city_slug', rule: 'a listed city' });
    const { items, errors } = this.checkItems(body.csv);
    if (errors.length) throw new ApiError('RATE_CARD_INVALID', { rows: errors });

    const id = await this.db.transaction(async (tx) => {
      const [card] = (await tx.execute(sql`
        INSERT INTO rate_cards (title, source_kind, source_name, source_url, edition, city_slug,
                                effective_date, retrieved_on, review_by, band_method, licence_note,
                                entered_by_staff_id)
        VALUES (${body.title}, ${body.source_kind}, ${body.source_name}, ${body.source_url},
                ${body.edition}, ${body.city_slug}, ${body.effective_date}::date,
                ${body.retrieved_on}::date, ${body.review_by}::date, ${body.band_method},
                ${body.licence_note}, ${staff.staffId})
        RETURNING id`)) as unknown as { id: string }[];
      for (const i of items)
        await tx.execute(sql`
          INSERT INTO rate_card_items (card_id, item_code, category, description, unit, budget_band,
                                       low_paise, high_paise, notes)
          VALUES (${card!.id}, ${i.item_code}, ${i.category}, ${i.description}, ${i.unit},
                  ${i.budget_band}, ${i.low_paise}, ${i.high_paise}, ${i.notes})`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'rate_card.create',
        entityType: 'rate_card',
        entityId: card!.id,
        after: {
          title: body.title,
          source_kind: body.source_kind,
          edition: body.edition,
          city_slug: body.city_slug,
          effective_date: body.effective_date,
          items: items.length,
        },
      });
      return card!.id;
    });
    return this.adminGet(id);
  }

  /** Draft to published, by a staff member other than the one who entered it (D-DS-329). */
  async publish(staff: StaffActor, id: string, reason: string): Promise<AdminRateCard> {
    await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT status, entered_by_staff_id,
               (SELECT count(*)::int FROM rate_card_items WHERE card_id = ${id}::uuid) AS n
          FROM rate_cards WHERE id = ${id}::uuid FOR UPDATE`)) as unknown as {
        status: string;
        entered_by_staff_id: string | null;
        n: number;
      }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.status !== 'draft') throw new ApiError('RATE_CARD_STATE', { reason: 'state' });
      if (row.entered_by_staff_id === staff.staffId)
        throw new ApiError('RATE_CARD_STATE', { reason: 'same_staff' });
      if (row.n === 0) throw new ApiError('RATE_CARD_STATE', { reason: 'no_items' });
      await tx.execute(sql`
        UPDATE rate_cards SET status = 'published', published_at = now(),
                              published_by_staff_id = ${staff.staffId}
         WHERE id = ${id}::uuid`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'rate_card.publish',
        entityType: 'rate_card',
        entityId: id,
        before: { status: 'draft' },
        after: { status: 'published' },
      });
    });
    return this.adminGet(id);
  }

  /** Published to withdrawn; the card stays for the record and is never edited. */
  async withdraw(staff: StaffActor, id: string, reason: string): Promise<AdminRateCard> {
    await this.db.transaction(async (tx) => {
      const [row] = (await tx.execute(sql`
        SELECT status FROM rate_cards WHERE id = ${id}::uuid FOR UPDATE`)) as unknown as {
        status: string;
      }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.status !== 'published') throw new ApiError('RATE_CARD_STATE', { reason: 'state' });
      await tx.execute(sql`
        UPDATE rate_cards SET status = 'withdrawn', withdrawn_at = now(),
                              withdrawn_by_staff_id = ${staff.staffId}
         WHERE id = ${id}::uuid`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'rate_card.withdraw',
        entityType: 'rate_card',
        entityId: id,
        before: { status: 'published' },
        after: { status: 'withdrawn' },
      });
    });
    return this.adminGet(id);
  }
}
