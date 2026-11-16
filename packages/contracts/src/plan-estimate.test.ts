import { describe, expect, it } from 'vitest';
import { ERROR_STATUS } from './errors';
import {
  AcceptPlanQuote,
  AdminRateCard,
  CreateRateCard,
  PLAN_ESTIMATE_DISCLAIMER,
  PlanEstimate,
  QuoteCompareQuery,
  quoteAcceptWording,
  RATE_CARD_CSV_COLUMNS,
  RATE_SOURCE_KIND_TEXT,
  RateCard,
  RateCardItem,
  RateCategory,
} from './plan-estimate';

/** DS-058 run by BF-131: the shapes. Every figure is a TEST FIXTURE, not a rate. */

const item = {
  item_code: 'FX-1',
  category: 'flooring',
  description: 'TEST FIXTURE',
  unit: 'sq_m',
  budget_band: null,
  low_paise: 100,
  high_paise: 200,
  notes: '',
};
const summary = {
  id: '00000000-0000-4000-8000-000000000131',
  title: 'TEST FIXTURE, not a rate',
  source_kind: 'public_works_schedule',
  source_name: 'Fixture',
  source_url: 'https://example.test/s',
  edition: 'Fixture',
  city_slug: 'gurugram',
  city_name: 'Gurugram',
  effective_date: '2026-04-01',
  review_by: '2027-03-31',
  band_method: 'Fixture',
};

describe('rate cards (DS-058 item 2)', () => {
  it('an item never has low above high, and facts are never rated', () => {
    expect(RateCardItem.safeParse(item).success).toBe(true);
    expect(RateCardItem.safeParse({ ...item, low_paise: 300 }).success).toBe(false);
    expect(RateCategory.options).not.toContain('area');
    expect(RateCategory.options).not.toContain('schedule');
    expect(RateCardItem.safeParse({ ...item, category: 'area' }).success).toBe(false);
  });

  it('the member card carries source, city and dates, and no staff field', () => {
    const card = { ...summary, published_at: '2026-11-16T00:00:00.000Z', items: [item] };
    expect(RateCard.parse(card)).toEqual(card);
    expect(RateCard.safeParse({ ...card, licence_note: 'x' }).success).toBe(false);
    expect(RateCard.safeParse({ ...card, entered_by: 'x' }).success).toBe(false);
    expect(Object.keys(AdminRateCard.shape)).toContain('licence_note');
  });

  it('a new card needs an https source and only the SD-12 source kind', () => {
    const body = {
      ...summary,
      retrieved_on: '2026-11-01',
      licence_note: 'Fixture',
      csv: RATE_CARD_CSV_COLUMNS.join(','),
    };
    const { id: _i, city_name: _c, ...create } = body;
    expect(CreateRateCard.safeParse(create).success).toBe(true);
    expect(CreateRateCard.safeParse({ ...create, source_url: 'http://example.test' }).success).toBe(
      false,
    );
    expect(CreateRateCard.safeParse({ ...create, source_kind: 'partner' }).success).toBe(false);
    expect(RATE_SOURCE_KIND_TEXT.public_works_schedule).toBe('a public works rate list');
  });
});

describe('estimates (D-BF-1310)', () => {
  it('is always labelled estimate with the disclaimer, and has no total field', () => {
    const est = {
      label: 'estimate',
      disclaimer: PLAN_ESTIMATE_DISCLAIMER,
      plan_id: null,
      version: null,
      card: { ...summary, published_at: '2026-11-16T00:00:00.000Z' },
      budget: null,
      lines: [],
      not_covered: [],
      due_for_review: false,
    };
    expect(PlanEstimate.parse(est)).toEqual(est);
    expect(PlanEstimate.safeParse({ ...est, label: 'price' }).success).toBe(false);
    expect(PlanEstimate.safeParse({ ...est, total_paise: 1 }).success).toBe(false);
    expect(PLAN_ESTIMATE_DISCLAIMER).toMatch(/Not a quote/);
  });
});

describe('quotes (DS-058 items 9 and 10)', () => {
  it('compares one to four', () => {
    const id = () => crypto.randomUUID();
    expect(QuoteCompareQuery.safeParse({ ids: [id(), id()].join(',') }).success).toBe(true);
    expect(
      QuoteCompareQuery.safeParse({ ids: Array.from({ length: 5 }, id).join(',') }).success,
    ).toBe(false);
    expect(QuoteCompareQuery.safeParse({ ids: '' }).success).toBe(false);
  });

  it('accepting needs the tick and the fixed wording version', () => {
    expect(AcceptPlanQuote.safeParse({ confirm: true, wording_version: 'qa-1' }).success).toBe(
      true,
    );
    expect(AcceptPlanQuote.safeParse({ confirm: false, wording_version: 'qa-1' }).success).toBe(
      false,
    );
    expect(AcceptPlanQuote.safeParse({ confirm: true, wording_version: 'qa-0' }).success).toBe(
      false,
    );
    expect(
      quoteAcceptWording({ professional: 'A', date: '2026-11-16', plan: 'Flat', version: 2 }),
    ).toBe(
      'I accept this quotation from A dated 2026-11-16 for plan Flat version 2. This records my choice in Tatva. It is not a payment and Tatva is not a party to any agreement.',
    );
  });

  it('the new errors have fixed statuses', () => {
    expect(ERROR_STATUS.RATE_CARD_INVALID).toBe(422);
    expect(ERROR_STATUS.RATE_CARD_STATE).toBe(409);
    expect(ERROR_STATUS.PLAN_ESTIMATE_NO_CARD).toBe(422);
    expect(ERROR_STATUS.PLAN_QUOTE_STATE).toBe(409);
    expect(ERROR_STATUS.PLAN_QUOTE_LINKED).toBe(409);
  });
});
