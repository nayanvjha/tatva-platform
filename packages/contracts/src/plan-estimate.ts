import { BoqCategory } from './plan-boq';
import { QuotationBody, QuotationTotals, QuotationUnit, GstMode } from './pro-tools';
import { z } from './zod';

/**
 * DS-058 run by BF-131 (0.101.0): rate cards, estimate bands, vendor quote links, quote compare
 * and quote acceptance. SD-12 is DECIDED as option B, staged (delegated, 16 Nov 2026): staff enter
 * dated public works schedule cards for a city as low to high bands; members see no rupee figure
 * until the publisher's written permission and counsel's reading are recorded in the SD-12 file
 * (D-DS-071). That second step is a switch (`features.plan_estimates_display`), seeded off.
 *
 * Rules every shape here keeps (D-BF-1310 to D-BF-1312, D-DS-073, D-DS-074):
 * - An estimate figure is always a band (low and high), with the card's source, city and date;
 *   never a single figure and never a grand total.
 * - A professional's quotation is a separate record whose figures are copied as sent; nothing
 *   here recomputes or adjusts them (totals come from `quotationTotals`).
 * - Accepting a quote records a choice. It moves no money and is not a contract.
 * - Nothing here is set by a model: no AI writes a rate, card, estimate, quote link or acceptance.
 */

const isoDate = z.iso.date();
const isoInstant = z.iso.datetime({ offset: false });
const citySlug = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z-]*$/);
const text = (max: number) => z.string().trim().min(1).max(max);

/** The rate sources SD-12 allows. Option B: a published public works schedule only. */
export const RateSourceKind = z.enum(['public_works_schedule']);
export type RateSourceKind = z.infer<typeof RateSourceKind>;

/** `{source kind}` in "These ranges come from {source kind}, not from sellers." (BF-131 section 8). */
export const RATE_SOURCE_KIND_TEXT: Readonly<Record<RateSourceKind, string>> = Object.freeze({
  public_works_schedule: 'a public works rate list',
});

export const RateCardStatus = z.enum(['draft', 'published', 'withdrawn']);
export type RateCardStatus = z.infer<typeof RateCardStatus>;

/**
 * The BOQ categories a rate may name (D-DS-326): every trade, never a fact. Areas and the door
 * and window schedule are facts about the home and are never priced.
 */
export const RateCategory = BoqCategory.exclude(['area', 'schedule']);
export type RateCategory = z.infer<typeof RateCategory>;

/**
 * The budget choice a card item is marked for (D-BF-1311). Null: the item has no band split, so
 * its range does not change with the person's budget choice.
 */
export const RateBudgetBand = z.enum(['budget_friendly', 'balanced', 'premium']);
export type RateBudgetBand = z.infer<typeof RateBudgetBand>;

/** Largest rate on one card item: ₹1,00,00,000 per unit, in paise (a sanity cap, estimate). */
export const MAX_RATE_CARD_PAISE = 1_000_000_000;

/** One rate on a card. `low_paise` never exceeds `high_paise`. */
export const RateCardItem = z
  .object({
    item_code: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
    category: RateCategory,
    description: text(200),
    unit: QuotationUnit,
    budget_band: RateBudgetBand.nullable(),
    low_paise: z.number().int().min(0).max(MAX_RATE_CARD_PAISE),
    high_paise: z.number().int().min(0).max(MAX_RATE_CARD_PAISE),
    notes: z.string().max(300),
  })
  .strict()
  .refine((i) => i.low_paise <= i.high_paise, { message: 'low_above_high', path: ['low_paise'] });
export type RateCardItem = z.infer<typeof RateCardItem>;

/** What a member (and the engine) needs to name a card: title, source, city and dates. */
export const RateCardSummary = z
  .object({
    id: z.uuid(),
    title: text(120),
    source_kind: RateSourceKind,
    source_name: text(160),
    source_url: z.url().max(500),
    edition: text(80),
    city_slug: citySlug,
    city_name: text(60),
    /** The date the source's rates apply from. */
    effective_date: isoDate,
    /** The date staff must check the source again ("This rate list is due to be checked again."). */
    review_by: isoDate,
    /** How staff turned the source into a band (SD-12 R-4), in words. */
    band_method: text(500),
    published_at: isoInstant,
  })
  .strict();
export type RateCardSummary = z.infer<typeof RateCardSummary>;

/** A published card with its items, as the member read and the engine take it. */
export const RateCard = RateCardSummary.extend({ items: z.array(RateCardItem).max(500) }).strict();
export type RateCard = z.infer<typeof RateCard>;

/** `GET /rate-cards?city=`: published cards for the city, newest effective date first. */
export const RateCardsQuery = z.object({ city: citySlug }).strict();
export type RateCardsQuery = z.infer<typeof RateCardsQuery>;

export const RateCardList = z.object({ data: z.array(RateCard).max(20) }).strict();
export type RateCardList = z.infer<typeof RateCardList>;

// ---------------------------------------------------------------------------------------------
// Staff shapes (console).
// ---------------------------------------------------------------------------------------------

/** The CSV columns of a card's items, in order (staff paste or choose the file). */
export const RATE_CARD_CSV_COLUMNS = [
  'item_code',
  'category',
  'description',
  'unit',
  'budget_band',
  'low_rupees',
  'high_rupees',
  'notes',
] as const;

export const RATE_CARD_ERRORS_MAX = 100;

export const RateCardRowErrorCode = z.enum([
  'HEADER',
  'EMPTY',
  'TYPE',
  'RANGE',
  'FORMULA',
  'DUPLICATE',
  'TOO_MANY_ROWS',
  'PARSE',
]);
export type RateCardRowErrorCode = z.infer<typeof RateCardRowErrorCode>;

export const RateCardRowError = z
  .object({
    row: z.number().int().min(1),
    column: z.string().max(40),
    code: RateCardRowErrorCode,
    message: z.string().max(200),
    value: z.string().max(60),
  })
  .strict();
export type RateCardRowError = z.infer<typeof RateCardRowError>;

/** `POST /admin/studio/rate-cards`: a draft card from a dated source, items as CSV text. */
export const CreateRateCard = z
  .object({
    title: text(120),
    source_kind: RateSourceKind,
    source_name: text(160),
    source_url: z
      .url()
      .max(500)
      .refine((u) => u.startsWith('https://'), 'https_only'),
    edition: text(80),
    city_slug: citySlug,
    effective_date: isoDate,
    retrieved_on: isoDate,
    review_by: isoDate,
    band_method: text(500),
    licence_note: text(500),
    csv: z.string().min(1).max(200_000),
  })
  .strict();
export type CreateRateCard = z.infer<typeof CreateRateCard>;

export const AdminRateCard = RateCardSummary.omit({ published_at: true })
  .extend({
    status: RateCardStatus,
    retrieved_on: isoDate,
    licence_note: z.string().max(500),
    entered_by: z.string().max(200),
    published_by: z.string().max(200).nullable(),
    published_at: isoInstant.nullable(),
    withdrawn_at: isoInstant.nullable(),
    created_at: isoInstant,
    item_count: z.number().int().min(0),
    /** True when today (India) is past `review_by`. */
    due_for_review: z.boolean(),
    items: z.array(RateCardItem).max(500),
  })
  .strict();
export type AdminRateCard = z.infer<typeof AdminRateCard>;

export const AdminRateCardList = z
  .object({ data: z.array(AdminRateCard.omit({ items: true })).max(200) })
  .strict();
export type AdminRateCardList = z.infer<typeof AdminRateCardList>;

// ---------------------------------------------------------------------------------------------
// Estimates (engine output, member read).
// ---------------------------------------------------------------------------------------------

/**
 * How the budget choice touched a line (D-BF-1311): `applied` (the card has an item marked for
 * the choice), `no_split` (the card has one item for all budgets: "This range does not change
 * with your budget choice.") or `not_chosen` (the card splits by budget but no choice is made: the
 * range runs from the lowest to the highest of the split items).
 */
export const EstimateBudgetNote = z.enum(['applied', 'no_split', 'not_chosen']);
export type EstimateBudgetNote = z.infer<typeof EstimateBudgetNote>;

export const PlanEstimateLine = z
  .object({
    boq_line_id: z.string().min(1).max(120),
    room: z.string().max(120).nullable(),
    level: z.string().max(120).nullable(),
    category: RateCategory,
    item: z.string().max(200),
    /** The BOQ's quantity and unit, as the BOQ reads. */
    quantity: z.number().min(0),
    unit: QuotationUnit,
    /** The quantity in the card item's unit (metres and feet convert exactly). */
    rated_quantity: z.number().min(0),
    rated_unit: QuotationUnit,
    item_code: z.string().max(40),
    low_paise: z.number().int().min(0),
    high_paise: z.number().int().min(0),
    budget_note: EstimateBudgetNote,
    /** True when the line rests on estimated lengths: "Measure before you rely on this range." */
    caution: z.boolean(),
  })
  .strict();
export type PlanEstimateLine = z.infer<typeof PlanEstimateLine>;

/** A BOQ line the card does not cover: "No rate yet. Ask for quotes." (D-DS-073, D-EC-1602). */
export const PlanEstimateGap = z
  .object({
    boq_line_id: z.string().min(1).max(120),
    room: z.string().max(120).nullable(),
    category: RateCategory,
    item: z.string().max(200),
  })
  .strict();
export type PlanEstimateGap = z.infer<typeof PlanEstimateGap>;

export const PLAN_ESTIMATE_DISCLAIMER =
  'Indicative estimate from a published rate list. Not a quote and not a price. Ask for quotations before you decide.';

export const PlanEstimate = z
  .object({
    label: z.literal('estimate'),
    disclaimer: z.literal(PLAN_ESTIMATE_DISCLAIMER),
    plan_id: z.uuid().nullable(),
    version: z.number().int().min(1).nullable(),
    card: RateCardSummary,
    budget: RateBudgetBand.nullable(),
    lines: z.array(PlanEstimateLine),
    not_covered: z.array(PlanEstimateGap),
    due_for_review: z.boolean(),
  })
  .strict();
export type PlanEstimate = z.infer<typeof PlanEstimate>;

/** The city an estimate reads when none is named (SD-03 recommends Gurugram first; D-DS-330). */
export const RATE_DEFAULT_CITY = 'gurugram';

export const PlanEstimateQuery = z
  .object({
    card: z.uuid().optional(),
    city: citySlug.optional(),
    version: z.coerce.number().int().min(1).optional(),
    budget: RateBudgetBand.optional(),
  })
  .strict();
export type PlanEstimateQuery = z.infer<typeof PlanEstimateQuery>;

// ---------------------------------------------------------------------------------------------
// Vendor quotes (DS-058 items 7 to 11). Built behind `features.plan_quotes` (off); hidden on the
// web until SD-01 and BF-140 (BF-131 requirement 7).
// ---------------------------------------------------------------------------------------------

export const PlanQuoteStatus = z.enum(['linked', 'accepted', 'superseded', 'unlinked']);
export type PlanQuoteStatus = z.infer<typeof PlanQuoteStatus>;

/** The name a quote shows once its professional's account is erased (D-DS-331, [COUNSEL]). */
export const QUOTE_FORMER_PROFESSIONAL_NAME = 'Former Tatva professional';

export const PlanQuoteLink = z
  .object({
    id: z.uuid(),
    plan_id: z.uuid(),
    plan_version: z.number().int().min(1),
    pro_document_id: z.uuid().nullable(),
    pro_document_version: z.number().int().min(1),
    conversation_id: z.uuid(),
    professional_id: z.uuid(),
    /** "Quoted by {name}" (DS-058 section 7). */
    professional_name: z.string().max(120),
    title: z.string().max(120),
    body: QuotationBody,
    totals: QuotationTotals,
    made_with_ai: z.boolean(),
    figures_removed: z.boolean(),
    snapshot_hash: z.string().regex(/^[0-9a-f]{64}$/),
    status: PlanQuoteStatus,
    /** "The professional removed this document" when the sent document no longer exists. */
    document_removed: z.boolean(),
    /** A sent newer version of the same quotation ("A newer version of this quote was sent"). */
    newer_document_id: z.uuid().nullable(),
    linked_at: isoInstant,
    accepted_at: isoInstant.nullable(),
  })
  .strict();
export type PlanQuoteLink = z.infer<typeof PlanQuoteLink>;

export const PlanQuoteList = z.object({ data: z.array(PlanQuoteLink).max(100) }).strict();
export type PlanQuoteList = z.infer<typeof PlanQuoteList>;

export const LinkPlanQuote = z
  .object({ pro_document_id: z.uuid(), plan_version: z.number().int().min(1) })
  .strict();
export type LinkPlanQuote = z.infer<typeof LinkPlanQuote>;

/** `?ids=a,b,c` (up to `limits.plan_quotes.compare_max`, four by default). */
export const QuoteCompareQuery = z
  .object({
    ids: z
      .string()
      .max(200)
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(z.uuid()).min(1).max(4)),
  })
  .strict();
export type QuoteCompareQuery = z.infer<typeof QuoteCompareQuery>;

export const QuoteCompareLine = z
  .object({
    description: z.string().max(200),
    unit: QuotationUnit,
    qty: z.number().nullable(),
    rate_paise: z.number().int().nullable(),
    amount_paise: z.number().int().nullable(),
    to_be_confirmed: z.boolean(),
  })
  .strict();

export const QuoteCompareColumn = z
  .object({
    link_id: z.uuid(),
    professional_name: z.string().max(120),
    title: z.string().max(120),
    plan_version: z.number().int().min(1),
    groups: z.array(z.object({ name: z.string(), lines: z.array(QuoteCompareLine) }).strict()),
    totals: QuotationTotals,
    gst_mode: GstMode.nullable(),
    gst_rate_percent: z.number().nullable(),
    valid_until: isoDate.nullable(),
    status: PlanQuoteStatus,
  })
  .strict();
export type QuoteCompareColumn = z.infer<typeof QuoteCompareColumn>;

/** The plan's own quantities beside the quotes, whole home, by trade and unit (no rate). */
export const QuoteCompareBoqLine = z
  .object({ category: RateCategory, unit: QuotationUnit, quantity: z.number().min(0) })
  .strict();

export const QuoteCompare = z
  .object({
    plan_id: z.uuid(),
    quotes: z.array(QuoteCompareColumn).min(1).max(4),
    boq: z.array(QuoteCompareBoqLine),
  })
  .strict();
export type QuoteCompare = z.infer<typeof QuoteCompare>;

/** The acceptance wording, version `qa-1` (DS-058 item 10; [COUNSEL] before any member sees it). */
export const QUOTE_ACCEPT_WORDING_VERSION = 'qa-1';
export function quoteAcceptWording(p: {
  professional: string;
  date: string;
  plan: string;
  version: number;
}): string {
  return `I accept this quotation from ${p.professional} dated ${p.date} for plan ${p.plan} version ${p.version}. This records my choice in Tatva. It is not a payment and Tatva is not a party to any agreement.`;
}

export const AcceptPlanQuote = z
  .object({ confirm: z.literal(true), wording_version: z.literal(QUOTE_ACCEPT_WORDING_VERSION) })
  .strict();
export type AcceptPlanQuote = z.infer<typeof AcceptPlanQuote>;

export const WithdrawQuoteAcceptance = z.object({ confirm: z.literal(true) }).strict();
export type WithdrawQuoteAcceptance = z.infer<typeof WithdrawQuoteAcceptance>;

export const QuoteAcceptanceAction = z.enum(['accepted', 'withdrawn']);

export const QuoteAcceptance = z
  .object({
    quote_id: z.uuid(),
    action: QuoteAcceptanceAction,
    at: isoInstant,
    wording_version: z.string().max(20),
    snapshot_hash: z.string().regex(/^[0-9a-f]{64}$/),
    /** The full sentence the person agreed to (empty for a withdrawal). */
    wording: z.string().max(600),
  })
  .strict();
export type QuoteAcceptance = z.infer<typeof QuoteAcceptance>;

/** `limits.plan_quotes` (seed 047, PROPOSED): quotes in one compare, live links per plan. */
export const PlanQuoteLimitsSetting = z
  .object({
    compare_max: z.number().int().min(2).max(4),
    links_per_plan: z.number().int().min(1).max(100),
  })
  .strict();
export type PlanQuoteLimitsSetting = z.infer<typeof PlanQuoteLimitsSetting>;
