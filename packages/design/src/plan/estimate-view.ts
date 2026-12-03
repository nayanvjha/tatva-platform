import {
  BOQ_CATEGORY_LABEL,
  BOQ_CAUTION_TEXT,
  type BoqCategory,
  type BoqLine,
  type BoqUnitPreference,
  type BudgetBand,
  type HomeRequirements,
  type InterpretResult,
  type PlanBoq,
  type PlanScene,
  QUOTATION_UNIT_LABEL,
  type QuotationUnit,
} from '@tatva/contracts';
import type { PlanAnalysis } from './analyse';
import {
  BOQ_CATEGORY_ORDER,
  BOQ_FAILED_REASON,
  BOQ_NOTE_EMPTY,
  BOQ_NOTE_NO_ELECTRICAL,
  BOQ_NOTE_NO_FURNITURE,
  boqQuantityText,
  planBoq,
} from './boq';

/**
 * BF-130 (D-BF-1300 to D-BF-1305, REVIEW): the honest estimate view for Simple mode. Pure: it
 * reads DS-056's `planBoq` (no second count) and the person's budget choice, and groups the
 * quantities into building work, interior work and facts about the home. It carries no money of
 * any kind: no rate, no total, no currency. SD-12 is decided as B (delegated, 16 Nov 2026): staff
 * enter dated rate cards later and homeowners see no rupee figure until then, so every line here is
 * a rule-calculated quantity. Rupee ranges belong to BF-131 (DS-058), which adds its own file.
 *
 * This file never reads a price field of any kind, so nothing in a plan file can put money on
 * this screen.
 */

/** Where a BOQ category is shown (D-BF-1300): a building trade, an interior trade or a fact. */
export type EstimateSection = 'building' | 'interior' | 'facts';

/**
 * The one trade table (D-BF-1300). Building work: walls and masonry, doors, windows, ventilators,
 * flooring, skirting, wall finish and ceiling. Interior work: furniture and, once plans hold them,
 * electrical points. Areas and the door and window schedule are facts about the home. A test fails
 * if a `BoqCategory` is missing here.
 */
export const ESTIMATE_TRADE_OF: Readonly<Record<BoqCategory, EstimateSection>> = Object.freeze({
  walls: 'building',
  doors: 'building',
  windows: 'building',
  ventilators: 'building',
  flooring: 'building',
  skirting: 'building',
  wall_finish: 'building',
  ceiling: 'building',
  furniture: 'interior',
  cabinets: 'interior',
  panels: 'interior',
  electrical: 'interior',
  area: 'facts',
  schedule: 'facts',
});

/** The order trades read in: walls first, then openings, then finishes (building work). */
export const ESTIMATE_TRADE_ORDER: readonly BoqCategory[] = [
  'walls',
  'doors',
  'windows',
  'ventilators',
  'flooring',
  'skirting',
  'wall_finish',
  'ceiling',
  'furniture',
  'cabinets',
  'panels',
  'electrical',
];

/** A trade's heading: the BOQ's own label, except walls, which read as walls and masonry. */
export function tradeTitle(category: BoqCategory): string {
  return category === 'walls' ? 'Walls and masonry' : BOQ_CATEGORY_LABEL[category];
}

/** The four kinds of figure (`03` section 10, D-BF-1303). Only the first exists before SD-12. */
export type FigureKind = 'rule_quantity' | 'indicative' | 'vendor_confirmed' | 'professional';

export interface FigureLabel {
  kind: FigureKind;
  name: string;
  meaning: string;
  /** True for the one kind Tatva can show today. */
  available: boolean;
  availability: string;
}

/** Required exact copy (BF-130 section 8). The word "price" appears only in a label name. */
export const ESTIMATE_COPY = Object.freeze({
  entry: 'What will it take to build?',
  title: 'What it takes to build your home',
  rupee_line: 'Rupee estimates arrive once rate data is approved',
  building: 'Building work',
  interior: 'Interior work',
  about: 'About your home',
  words: 'What these words mean',
  line_label: 'Rule-calculated quantity',
  caution: BOQ_CAUTION_TEXT,
  interior_empty: 'No furniture placed yet.',
  empty: 'Make or open a design first.',
  reply: 'Here is what Tatva can measure today. Rupee estimates arrive once rate data is approved.',
  budget_prefix: 'Your budget choice:',
  budget_suffix: 'Your choice, used later for estimates.',
  budget_change: 'Change',
  smaller: 'See a smaller design',
  download: 'Download quantities',
  download_sheet: 'Quantities sheet to print',
  download_failed: 'The file could not be made. Try again.',
  unmeasured: 'Rooms not measured',
  whole_home: 'Whole home',
});

/** The four labels with their meanings and when each arrives (BF-130 section 8, exact). */
export const FIGURE_LABELS: readonly FigureLabel[] = Object.freeze([
  {
    kind: 'rule_quantity',
    name: 'Rule-calculated quantity',
    meaning: "measured from your plan by Tatva's rules.",
    available: true,
    availability: 'Available now',
  },
  {
    kind: 'indicative',
    name: 'Indicative estimate',
    meaning: 'a rupee range from approved rate data. Not available yet.',
    available: false,
    availability: 'After rate data is approved',
  },
  {
    kind: 'vendor_confirmed',
    name: 'Vendor-confirmed price',
    meaning: 'an amount a seller has confirmed for a product. Not available yet.',
    available: false,
    availability: 'After products and partners are set up',
  },
  {
    kind: 'professional',
    name: 'Professional quotation',
    meaning: 'a written quotation from your architect or contractor.',
    available: false,
    availability: 'From your architect or contractor',
  },
] satisfies FigureLabel[]);

/** The three budget choices shown (D-BF-1301), on the existing five-value `BudgetBand`. */
export type BudgetChoice = 'budget_friendly' | 'balanced' | 'premium' | 'not_chosen';

export const BUDGET_CHOICE_LABEL: Readonly<Record<BudgetChoice, string>> = Object.freeze({
  budget_friendly: 'Budget-friendly',
  balanced: 'Balanced',
  premium: 'Premium',
  not_chosen: 'Not chosen yet',
});

/** The band each choice stores (D-BF-1301). No contract change: `luxury` is never written. */
export const BUDGET_CHOICE_BAND: Readonly<Record<Exclude<BudgetChoice, 'not_chosen'>, BudgetBand>> =
  Object.freeze({ budget_friendly: 'essential', balanced: 'comfort', premium: 'premium' });

/** How a stored band reads: a stored `luxury` reads as Premium; `unknown` as not chosen. */
export function budgetChoiceOf(band: BudgetBand | null | undefined): BudgetChoice {
  switch (band) {
    case 'essential':
      return 'budget_friendly';
    case 'comfort':
      return 'balanced';
    case 'premium':
    case 'luxury':
      return 'premium';
    default:
      return 'not_chosen';
  }
}

export interface BudgetAssumption {
  band: BudgetBand;
  choice: BudgetChoice;
  label: string;
  /** "Your budget choice: Balanced. Your choice, used later for estimates." */
  line: string;
}

export function budgetAssumption(band: BudgetBand | null | undefined): BudgetAssumption {
  const choice = budgetChoiceOf(band);
  const label = BUDGET_CHOICE_LABEL[choice];
  return {
    band: band ?? 'unknown',
    choice,
    label,
    line: `${ESTIMATE_COPY.budget_prefix} ${label}. ${ESTIMATE_COPY.budget_suffix}`,
  };
}

/** One quantity on the view: where, what, how many, and its label. Never a money figure. */
export interface EstimateLine {
  id: string;
  category: BoqCategory;
  /** The room's name, or "Whole home" for a whole-home line. */
  where: string;
  /** The floor's name when the plan has more than one floor. */
  level: string | null;
  item: string;
  quantity: number;
  /** The quantity as the BOQ writes it ("12.50", "2"). */
  quantity_text: string;
  unit: QuotationUnit;
  unit_label: string;
  /** "Rule-calculated quantity" for every line before SD-12's rate data exists. */
  label: string;
  /** True when the line rests on estimated lengths (DS-056's caution). */
  caution: boolean;
}

export interface TradeGroup {
  category: BoqCategory;
  title: string;
  lines: EstimateLine[];
}

export interface UnmeasuredRoom {
  room: string;
  reason: string;
}

export interface EstimateView {
  /** True when the plan has no walls: the view shows "Make or open a design first." only. */
  empty: boolean;
  building: TradeGroup[];
  interior: TradeGroup[];
  /** Areas and the door and window schedule ("About your home"). */
  about: EstimateLine[];
  /** Rooms the engine could not measure, with DS-056's reason; the rest still shows. */
  unmeasured: UnmeasuredRoom[];
  budget: BudgetAssumption;
  labels: readonly FigureLabel[];
  notes: string[];
  units: BoqUnitPreference;
  /** The BOQ the view was made from (for "Download quantities": the DS-056 CSV and sheet). */
  boq: PlanBoq;
}

export interface EstimateViewOptions {
  /** Default: the plan's display units (`both` reads as metric). */
  units?: BoqUnitPreference;
  /** Passed to `planBoq` (the engine has no clock); only the downloaded sheet shows it. */
  generated_at?: string;
  analyses?: ReadonlyMap<string, PlanAnalysis>;
}

const NO_CLOCK = '1970-01-01T00:00:00.000Z';

function toLine(l: BoqLine, where: string, level: string | null): EstimateLine {
  return {
    id: l.id,
    category: l.category,
    where,
    level,
    item: l.item,
    quantity: l.quantity,
    quantity_text: boqQuantityText(l),
    unit: l.unit,
    unit_label: QUOTATION_UNIT_LABEL[l.unit],
    label: ESTIMATE_COPY.line_label,
    caution: l.caution,
  };
}

/** The notes this view repeats from the BOQ: the empty-plan and furniture notes have own copy. */
const OWN_COPY_NOTES = new Set([BOQ_NOTE_EMPTY, BOQ_NOTE_NO_FURNITURE]);

/**
 * The honest estimate view of a plan. `requirements` gives the budget choice (the plan's brief is
 * read when there are no requirements). Building work and interior work are separate lists; each
 * trade lists its lines room by room, then the whole-home lines.
 */
export function estimateView(
  scene: PlanScene,
  requirements: Pick<HomeRequirements, 'budget'> | null,
  opts: EstimateViewOptions = {},
): EstimateView {
  const boq = planBoq(scene, {
    generated_at: opts.generated_at ?? NO_CLOCK,
    ...(opts.units ? { units: opts.units } : {}),
    ...(opts.analyses ? { analyses: opts.analyses } : {}),
  });
  const budget = budgetAssumption(requirements?.budget ?? scene.brief?.budget ?? 'unknown');
  const byTrade = new Map<BoqCategory, EstimateLine[]>();
  const about: EstimateLine[] = [];
  const unmeasured: UnmeasuredRoom[] = [];
  const add = (l: BoqLine, where: string, level: string | null) => {
    const line = toLine(l, where, level);
    if (ESTIMATE_TRADE_OF[l.category] === 'facts') {
      about.push(line);
      return;
    }
    const list = byTrade.get(l.category) ?? [];
    list.push(line);
    byTrade.set(l.category, list);
  };
  for (const r of boq.rooms) {
    if (r.status !== 'measured') {
      unmeasured.push({ room: r.room_name, reason: r.reason ?? BOQ_FAILED_REASON });
      continue;
    }
    for (const l of r.lines) add(l, r.room_name, r.level_name);
  }
  for (const l of boq.home_lines) add(l, ESTIMATE_COPY.whole_home, null);
  // Facts read in the BOQ's own order (areas first, then the schedule).
  about.sort(
    (a, b) => BOQ_CATEGORY_ORDER.indexOf(a.category) - BOQ_CATEGORY_ORDER.indexOf(b.category),
  );

  const groups = (section: EstimateSection): TradeGroup[] =>
    ESTIMATE_TRADE_ORDER.filter((c) => ESTIMATE_TRADE_OF[c] === section && byTrade.has(c)).map(
      (c) => ({ category: c, title: tradeTitle(c), lines: byTrade.get(c)! }),
    );

  const empty = scene.walls.length === 0;
  const notes = boq.notes.filter((n) => !OWN_COPY_NOTES.has(n));
  // Electrical points are an interior trade that plans do not hold yet: the note says so.
  if (!notes.includes(BOQ_NOTE_NO_ELECTRICAL)) notes.push(BOQ_NOTE_NO_ELECTRICAL);
  return {
    empty,
    building: empty ? [] : groups('building'),
    interior: empty ? [] : groups('interior'),
    about: empty ? [] : about,
    unmeasured: empty ? [] : unmeasured,
    budget,
    labels: FIGURE_LABELS,
    notes: empty ? [] : notes,
    units: boq.unit_preference,
    boq,
  };
}

// ---------------------------------------------------------------------------------------------
// The cost question in words (D-BF-1302). Rule-based, never called AI. English, Hindi and
// Hinglish. "A more affordable option" is not here: it stays BF-051's regenerate.
// ---------------------------------------------------------------------------------------------

/** Marks an `answer` result as the one that opens the estimate view (the existing outcome). */
export const ESTIMATE_ANSWER_SOURCE = 'plan_boq';

const COST_PATTERNS: readonly RegExp[] = [
  // "how much will it cost", "how much does my house cost", "how much would it cost to build"
  /\bhow\s+much\s+(?:will|would|does|do|is|it|is\s+it|will\s+it)\b.*\bcost\b/i,
  /\bhow\s+much\s+(?:will|would)\s+(?:it|this|my\s+(?:house|home)|the\s+(?:house|home))\s+(?:be|take)\b/i,
  // "what is the cost", "what's the total cost", "what will the cost be"
  /\bwhat(?:'s|\s+is|\s+will\s+be|\s+would\s+be|\s+will)\s+(?:the\s+|my\s+)?(?:total\s+|overall\s+)?cost\b/i,
  /\bcost\s+estimate\b/i,
  /\bestimated?\s+cost\b/i,
  /\bwhat\s+will\s+it\s+take\s+to\s+build\b/i,
  // Hinglish: "budget kitna lagega", "kitna kharcha hoga", "kharcha kitna hoga", "kitna lagega"
  /\b(?:budget|kharcha|kharch|kharchaa|cost|lagat|paisa|paise)\s+kitna\b/i,
  /\bkitna\s+(?:kharcha|kharch|kharchaa|paisa|paise|lagega|lagegaa|lagta|cost|lagat|budget)\b/i,
  // Hindi: "कितना खर्चा होगा", "खर्च कितना आएगा", "लागत कितनी"
  /कितन[ाीे]\s*(?:खर्चा|खर्च|पैसा|पैसे|लगेगा|लागत)/,
  /(?:खर्चा|खर्च|लागत|बजट)\s*कितन[ाीे]/,
];

/** True when the words ask what the home will cost. */
export function isCostQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return COST_PATTERNS.some((re) => re.test(t));
}

/** The answer that opens the estimate view, or null when the words are not a cost question. */
export function costAnswer(text: string): Extract<InterpretResult, { kind: 'answer' }> | null {
  if (!isCostQuestion(text)) return null;
  return {
    kind: 'answer',
    reader: 'rule',
    text: ESTIMATE_COPY.reply,
    sources: [ESTIMATE_ANSWER_SOURCE],
  };
}

/** True for the answer `costAnswer` gives (the screen opens the estimate view for it). */
export function isEstimateAnswer(result: InterpretResult): boolean {
  return result.kind === 'answer' && result.sources.includes(ESTIMATE_ANSWER_SOURCE);
}
