import {
  type BoqLine,
  type PlanBoq,
  PLAN_ESTIMATE_DISCLAIMER,
  type PlanEstimate,
  type PlanEstimateGap,
  type PlanEstimateLine,
  RATE_SOURCE_KIND_TEXT,
  type RateBudgetBand,
  type RateCard,
  type RateCardItem,
  type RateCategory,
  RateCategory as RateCategorySchema,
  type QuotationUnit,
} from '@tatva/contracts';
import type { BudgetChoice, EstimateView } from './estimate-view';

/**
 * DS-058 run by BF-131 (D-BF-1310 to D-BF-1316, D-DS-326 to D-DS-330, REVIEW): estimate bands from
 * a published rate card. Pure: no clock, no network, no randomness. SD-12 is decided as B, staged:
 * staff enter dated public works schedule cards and members see no rupee figure until the
 * publisher's written permission is recorded (a server switch, off). This file is the only place
 * in the design engine that multiplies a quantity by a rate; `estimate-view.ts` stays money-free.
 *
 * Rules (each a test):
 * - A line's band is `quantity times low rate` to `quantity times high rate`, in whole paise with
 *   integer arithmetic. There is no grand total, no room total and no section total (D-BF-1310).
 * - The budget choice only picks among card items staff marked for a budget; it never scales a
 *   figure (D-BF-1311).
 * - A trade line the card does not cover is listed as "No rate yet. Ask for quotes." and never
 *   gets a figure (D-DS-073; EC-016 D-EC-1602 uses the spec's "No rate yet" words). The count of
 *   such lines is said once above the lines; there is still no total (D-BF-1310, D-EC-1601).
 * - A line resting on estimated lengths keeps its band unchanged and says "Measure before you rely
 *   on this range." (D-DS-327: no widening factor is invented).
 * - Every band string names its source, city and date.
 */

/** Exact copy (BF-131 section 8 and 14). "price" never appears. */
export const BAND_COPY = Object.freeze({
  label: 'Indicative estimate',
  no_split: 'This range does not change with your budget choice.',
  not_chosen: 'Choose a budget to narrow this range.',
  not_covered: 'No rate yet. Ask for quotes.',
  measure: 'Measure before you rely on this range.',
  load_failed: 'Ranges could not be loaded. Quantities are still shown.',
  stale: 'This rate list is due to be checked again.',
  professional_link: 'Ask your architect or contractor for a quotation.',
  /** The "Indicative estimate" meaning once a published card is on screen. */
  label_meaning: 'a rupee range from approved rate data, with its source and date.',
  available_now: 'Available now',
});

/**
 * EC-016 (D-EC-1602): how many trade lines have no rate yet, said once above the lines: "1 line
 * has no rate yet." or "{n} lines have no rate yet."; null when every trade line has a range.
 */
export function noRateCountLine(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? '1 line has no rate yet.' : `${n} lines have no rate yet.`;
}

/** "These ranges come from {source kind}, not from sellers. Ask for quotations before you decide." */
export function bandsUnderLine(card: Pick<RateCard, 'source_kind'>): string {
  return `These ranges come from ${RATE_SOURCE_KIND_TEXT[card.source_kind]}, not from sellers. Ask for quotations before you decide.`;
}

/** "Source: {card title}, {city}, {date}." The date is the card's effective date, as 16 Nov 2026. */
export function rateSourceLine(
  card: Pick<RateCard, 'title' | 'city_name' | 'effective_date'>,
): string {
  return `Source: ${card.title}, ${card.city_name}, ${shortDate(card.effective_date)}.`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-11-16` as `16 Nov 2026` (no clock, no locale data). */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/**
 * Whole rupees with Indian digit grouping: 12345678 paise reads "₹1,23,457". Rounded half up to
 * the rupee (a band is indicative; paise would read as false precision).
 */
export function rupees(paise: number): string {
  const r = Math.floor((Math.max(0, paise) + 50) / 100);
  const s = String(r);
  if (s.length <= 3) return `₹${s}`;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `₹${rest},${last3}`;
}

/** "Indicative estimate: {low} to {high}. Source: {card title}, {city}, {date}." */
export function bandLine(
  low: number,
  high: number,
  card: Pick<RateCard, 'title' | 'city_name' | 'effective_date'>,
): string {
  return `${BAND_COPY.label}: ${rupees(low)} to ${rupees(high)}. ${rateSourceLine(card)}`;
}

/** What a screen reader reads for the range: "from ₹a to ₹b". */
export function rangeForReaders(low: number, high: number): string {
  return `from ${rupees(low)} to ${rupees(high)}`;
}

// ---------------------------------------------------------------------------------------------
// Units (D-DS-326). One foot is exactly 0.3048 m (the international foot), so metres and feet
// convert exactly; counts never convert.
// ---------------------------------------------------------------------------------------------

const FT_PER_M = 1 / 0.3048;
const SQFT_PER_SQM = 1 / (0.3048 * 0.3048);

/** `q` in `from` expressed in `to`, rounded to two decimals; null when the units do not convert. */
export function convertQuantity(q: number, from: QuotationUnit, to: QuotationUnit): number | null {
  const round = (n: number) => Math.round(n * 100) / 100;
  if (from === to) return round(q);
  if (from === 'sq_m' && to === 'sq_ft') return round(q * SQFT_PER_SQM);
  if (from === 'sq_ft' && to === 'sq_m') return round(q / SQFT_PER_SQM);
  if (from === 'running_m' && to === 'running_ft') return round(q * FT_PER_M);
  if (from === 'running_ft' && to === 'running_m') return round(q / FT_PER_M);
  return null;
}

/** `quantity times rate`, in whole paise, rounded half up; integer arithmetic (BigInt). */
export function lineAmount(quantity: number, ratePaise: number): number {
  const hundredths = BigInt(Math.round(quantity * 100));
  const out = (hundredths * BigInt(ratePaise) + 50n) / 100n;
  if (out > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('estimate_overflow');
  return Number(out);
}

/** The budget choice as the card's budget mark (D-BF-1311); null when none is chosen. */
export function rateBudgetOf(choice: BudgetChoice): RateBudgetBand | null {
  return choice === 'not_chosen' ? null : choice;
}

const isRated = (c: string): c is RateCategory => RateCategorySchema.safeParse(c).success;

interface RatePick {
  item_code: string;
  unit: QuotationUnit;
  low_paise: number;
  high_paise: number;
  budget_note: PlanEstimateLine['budget_note'];
}

/**
 * The card item for a BOQ line (D-DS-326): same category, and a unit that is the line's own or
 * converts to it (exact unit first). Items marked for a budget are chosen by the person's choice;
 * with no choice (or no item for it) the range runs from the lowest to the highest marked item.
 */
export function pickRate(
  card: Pick<RateCard, 'items'>,
  category: RateCategory,
  unit: QuotationUnit,
  budget: RateBudgetBand | null,
): RatePick | null {
  const all = card.items.filter(
    (i) => i.category === category && convertQuantity(1, unit, i.unit) !== null,
  );
  if (all.length === 0) return null;
  const exact = all.filter((i) => i.unit === unit);
  const pool = exact.length ? exact : all.filter((i) => i.unit === all[0]!.unit);
  const byCode = (a: RateCardItem, b: RateCardItem) => (a.item_code < b.item_code ? -1 : 1);
  const plain = pool.filter((i) => i.budget_band === null).sort(byCode);
  const split = pool.filter((i) => i.budget_band !== null).sort(byCode);
  if (split.length === 0) {
    const i = plain[0]!;
    return { ...i, budget_note: 'no_split' };
  }
  const chosen = budget ? split.find((i) => i.budget_band === budget) : undefined;
  if (chosen) return { ...chosen, budget_note: 'applied' };
  return {
    item_code: split
      .map((i) => i.item_code)
      .join('+')
      .slice(0, 40),
    unit: split[0]!.unit,
    low_paise: Math.min(...split.map((i) => i.low_paise)),
    high_paise: Math.max(...split.map((i) => i.high_paise)),
    budget_note: 'not_chosen',
  };
}

export interface EstimatePlanOptions {
  budget?: RateBudgetBand | null;
  /** Today in India, `YYYY-MM-DD` (the engine has no clock); for "due to be checked again". */
  today: string;
}

/**
 * Estimate bands for every trade line of a BOQ from one published card. Facts (areas, the door
 * and window schedule) are never rated. Rooms that could not be measured have no lines.
 */
export function estimatePlan(
  boq: PlanBoq,
  card: RateCard,
  opts: EstimatePlanOptions,
): PlanEstimate {
  const budget = opts.budget ?? null;
  const lines: PlanEstimateLine[] = [];
  const gaps: PlanEstimateGap[] = [];
  const add = (l: BoqLine, room: string | null, level: string | null) => {
    if (!isRated(l.category)) return;
    const pick = pickRate(card, l.category, l.unit, budget);
    if (!pick) {
      gaps.push({ boq_line_id: l.id, room, category: l.category, item: l.item });
      return;
    }
    const rated = convertQuantity(l.quantity, l.unit, pick.unit)!;
    lines.push({
      boq_line_id: l.id,
      room,
      level,
      category: l.category,
      item: l.item,
      quantity: l.quantity,
      unit: l.unit,
      rated_quantity: rated,
      rated_unit: pick.unit,
      item_code: pick.item_code,
      low_paise: lineAmount(rated, pick.low_paise),
      high_paise: lineAmount(rated, pick.high_paise),
      budget_note: pick.budget_note,
      caution: l.caution,
    });
  };
  for (const r of boq.rooms) {
    if (r.status !== 'measured') continue;
    for (const l of r.lines) add(l, r.room_name, r.level_name);
  }
  for (const l of boq.home_lines) add(l, null, null);
  const { items: _items, ...summary } = card;
  return {
    label: 'estimate',
    disclaimer: PLAN_ESTIMATE_DISCLAIMER,
    plan_id: boq.plan_id,
    version: boq.version,
    card: summary,
    budget,
    lines,
    not_covered: gaps,
    due_for_review: opts.today > card.review_by,
  };
}

/** The newest card by effective date (then publication), or null. */
export function newestCard<T extends Pick<RateCard, 'effective_date' | 'published_at'>>(
  cards: readonly T[],
): T | null {
  let best: T | null = null;
  for (const c of cards)
    if (
      !best ||
      c.effective_date > best.effective_date ||
      (c.effective_date === best.effective_date && c.published_at > best.published_at)
    )
      best = c;
  return best;
}

// ---------------------------------------------------------------------------------------------
// The estimate view with bands (BF-131 requirement 2). `estimateView` (BF-130) is unchanged; this
// adds a band, or the not-covered line, to each of its trade lines.
// ---------------------------------------------------------------------------------------------

/** What the screen has for rates: off (the BF-130 rupee line), failed, or a published card. */
export type RatesInput =
  { state: 'off' } | { state: 'error' } | { state: 'ready'; card: RateCard; today: string };

export interface LineBand {
  low_paise: number;
  high_paise: number;
  /** "Indicative estimate: ₹a to ₹b. Source: {title}, {city}, {date}." */
  text: string;
  /** "₹a to ₹b": kept on one line on screen. */
  range: string;
  /** "Source: {title}, {city}, {date}." */
  source: string;
  /** "from ₹a to ₹b", for screen readers. */
  spoken: string;
  /** The budget note under the band, or null when the choice applied. */
  budget_line: string | null;
  /** "Measure before you rely on this range." when the line rests on estimated lengths. */
  measure_line: string | null;
}

export type ViewBands =
  | { state: 'off' }
  | { state: 'error'; line: string }
  | {
      state: 'ready';
      estimate: PlanEstimate;
      /** Band per estimate line id. */
      bands: Readonly<Record<string, LineBand>>;
      /** Estimate line ids the card does not cover. */
      not_covered: ReadonlySet<string>;
      under_line: string;
      source_line: string;
      stale_line: string | null;
      /** EC-016: "{n} lines have no rate yet.", or null when every trade line has a range. */
      no_rate_line: string | null;
    };

/** Bands for an estimate view (BF-131). Building and interior stay apart; no total of any kind. */
export function viewBands(view: EstimateView, rates: RatesInput): ViewBands {
  if (rates.state === 'off') return { state: 'off' };
  if (rates.state === 'error') return { state: 'error', line: BAND_COPY.load_failed };
  const { card } = rates;
  const estimate = estimatePlan(view.boq, card, {
    budget: rateBudgetOf(view.budget.choice),
    today: rates.today,
  });
  const bands: Record<string, LineBand> = {};
  for (const l of estimate.lines)
    bands[l.boq_line_id] = {
      low_paise: l.low_paise,
      high_paise: l.high_paise,
      text: bandLine(l.low_paise, l.high_paise, card),
      range: `${rupees(l.low_paise)} to ${rupees(l.high_paise)}`,
      source: rateSourceLine(card),
      spoken: rangeForReaders(l.low_paise, l.high_paise),
      budget_line:
        l.budget_note === 'no_split'
          ? BAND_COPY.no_split
          : l.budget_note === 'not_chosen'
            ? BAND_COPY.not_chosen
            : null,
      measure_line: l.caution ? BAND_COPY.measure : null,
    };
  return {
    state: 'ready',
    estimate,
    bands,
    not_covered: new Set(estimate.not_covered.map((g) => g.boq_line_id)),
    under_line: bandsUnderLine(card),
    source_line: rateSourceLine(card),
    stale_line: estimate.due_for_review ? BAND_COPY.stale : null,
    no_rate_line: noRateCountLine(estimate.not_covered.length),
  };
}

/** Today in India (UTC+5:30), `YYYY-MM-DD`, for callers that hold a clock. */
export function todayInIndia(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
