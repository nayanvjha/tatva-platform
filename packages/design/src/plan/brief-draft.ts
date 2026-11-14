import type {
  BudgetBand,
  Facing,
  HomeKind,
  PlanBrief,
  PlanBriefDraft,
  PlanBriefField,
  PlanBriefLanguage,
  PlanBriefQuestion,
} from '@tatva/contracts';
import { DEFAULT_BRIEF, parseBrief } from './language';

/**
 * DS-044 brief understanding (D-DS-230 to D-DS-233; proposal). Words in, a brief draft out, with
 * every filled field tied to the person's own words. A reader (a language model when one is
 * approved and switched on, or the PS-1 fixed grammar) proposes a `PlanBriefDraft`; this module is
 * the engine code that decides what is kept:
 *
 * - a field with no quote, or a quote that is not in the person's text, keeps its form value and
 *   is not "from your words";
 * - facing, plot size and budget are never filled without a quote; the plot is listed in `needs`
 *   until the person states it;
 * - every number behind a value (plot sides, bedroom and bathroom counts) must be written in the
 *   quote; a facing, a budget band, a home kind, a kitchen and a Vastu answer must be named in it;
 * - units are converted here, never by the model: feet (304.8 mm), metres (1,000 mm) and yards
 *   (914.4 mm), rounded to whole millimetres. Gaj, an area and a size with no unit are asked about,
 *   never converted by guess;
 * - values outside the brief's range are dropped and asked about.
 *
 * Pure and deterministic: the same draft, text and base give the same result. It never produces
 * geometry: generating layouts stays the person's own action.
 */

export const BRIEF_DRAFT_FIELDS: readonly PlanBriefField[] = [
  'home',
  'plot',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'extras',
  'priorities',
  'vastu',
  'budget',
];

/** Why a reader's value was not kept. */
export type BriefDropReason =
  | 'not_quoted'
  | 'number_not_in_words'
  | 'word_not_in_quote'
  | 'no_unit'
  | 'unsupported_unit'
  | 'area_not_size'
  | 'out_of_range'
  | 'money_figure';

export interface BriefDraftMerge {
  brief: PlanBrief;
  /** The fields filled from the person's words, each with its quote. */
  fromWords: Partial<Record<PlanBriefField, string>>;
  /** Fields the person still needs to give (plot, facing, home, bedrooms, budget when not said,
   * and any field whose value was dropped). */
  needs: PlanBriefField[];
  dropped: { field: PlanBriefField; reason: BriefDropReason }[];
  /** At most five short questions, one per needed field, most important first. */
  questions: PlanBriefQuestion[];
}

/** Lower case, NFC, commas and semicolons as spaces, single spaces (the quote check's form). */
export function normaliseForQuote(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Whether `quote` is the person's own words: a substring of `text` after normalising both. */
export function isQuoteOf(text: string, quote: string | null | undefined): quote is string {
  if (typeof quote !== 'string') return false;
  const q = normaliseForQuote(quote);
  return q.length > 0 && normaliseForQuote(text).includes(q);
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Number words read as counts (English, Hindi in Devanagari, Hinglish), as in DS-043's tracer. */
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  single: 1,
  double: 2,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  पांच: 5,
  छह: 6,
};

/** Every number written in `s`: digits (Devanagari digits read as ASCII) and number words. */
export function numbersIn(s: string): number[] {
  const t = s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  const out = [...t.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  for (const w of t.toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
    const v = NUMBER_WORDS[w];
    if (v !== undefined) out.push(v);
  }
  return out;
}

const written = (quote: string, n: number) => numbersIn(quote).some((x) => Math.abs(x - n) < 1e-9);

const UNIT_WORDS: Record<'ft' | 'm' | 'yd', RegExp> = {
  ft: /(?:\d\s*|\b)(?:ft|feet|foot)\b|\d\s*['′]|फ़ीट|फीट|फ़ुट|फुट/i,
  m: /(?:\d\s*|\b)(?:m|mtrs?|metres?|meters?)\b|मीटर/i,
  yd: /(?:\d\s*|\b)(?:yds?|yards?)\b/i,
};
const GAJ = /\bgaj\b|गज/i;
const AREA = /\bsq\b|\bsq\.|square|sqft|sqm|sq\s*ft|m²|वर्ग/i;
const MM_PER: Record<'ft' | 'm' | 'yd', number> = { ft: 304.8, m: 1_000, yd: 914.4 };

/** The brief's plot range (`PlanBrief.plot_width_mm`, `plot_depth_mm`). */
export const PLOT_MIN_MM = 3_000;
export const PLOT_MAX_MM = 60_000;

const FACING_WORDS: Record<Facing, RegExp> = {
  north: /\bnorth\b|उत्तर|\buttar\b/i,
  east: /\beast\b|पूर्व|पूरब|\bpurab\b|\bpoorab\b|\bpurv\b|\bpurva\b/i,
  south: /\bsouth\b|दक्षिण|\bdakshin\b/i,
  west: /\bwest\b|पश्चिम|\bpaschim\b|\bpashchim\b/i,
};

/** A band must be named in the quote; the bare word "budget" names no band (D-DS-231). */
const BUDGET_WORDS: Record<Exclude<BudgetBand, 'unknown'>, RegExp> = {
  essential: /\b(economical|basic|essential|affordable|low[- ]cost)\b|किफ़ायती|किफायती|सस्ता/i,
  comfort: /\b(comfort|comfortable|mid[- ]range|medium)\b|मध्यम/i,
  premium: /\bpremium\b|प्रीमियम/i,
  luxury: /\b(luxury|luxurious)\b|लग्ज़री|लग्जरी/i,
};

/** A money figure: a rupee amount or an amount word after a number. Never turned into a band. */
export const MONEY_FIGURE_RE =
  /(?:₹|rs\.?\s?|inr\s?|\$)\s?\d|\d[\d,.]*\s?(?:k\b|lakhs?|lacs?|crores?|thousand)|लाख|करोड़/i;

const HOME_WORDS: Record<HomeKind, RegExp> = {
  apartment: /\b(flat|apartment)\b|फ्लैट|फ़्लैट|अपार्टमेंट/i,
  independent_house:
    /\b(house|villa|independent|bungalow|kothi|duplex)\b|मकान|बंगला|कोठी|इंडिपेंडेंट|स्वतंत्र/i,
  // DS-051: a villa is also an independent house above, so either reading of "villa" is backed.
  row_house: /\brow[- ]?houses?\b|\brow housing\b|रो हाउस/i,
  villa: /\bvillas?\b|विला/i,
};

const KITCHEN_WORDS: Record<'open' | 'closed', RegExp> = {
  open: /\bopen\b|\bkhul[ai]\b|ओपन|खुला|खुली/i,
  closed: /\b(closed|close|separate|enclosed)\b|बंद|अलग/i,
};

const VASTU = /\bvastu\b|वास्तु/i;
const NEGATION = /\b(no|not|without|nahi|nahin|na)\b|नहीं|बिना|ना\b/i;

/** Fixed, plain questions per field (no measurement, no money figure, and no word a number
 * reader takes for a count, such as the Hinglish "do"). */
export const BRIEF_QUESTION_TEXT: Record<PlanBriefField, string> = {
  plot: 'How wide and how deep is the plot or flat? Give both sizes with a unit, feet or metres.',
  facing:
    'Which way does the entrance side face: north, east, south or west? Or say it is not known yet.',
  home: 'Is it an apartment (a flat), an independent house, a row house or a villa?',
  bedrooms: 'How many bedrooms would you like?',
  bathrooms: 'How many bathrooms would you like?',
  kitchen: 'Would you like a closed kitchen or an open kitchen?',
  extras: 'Which extra rooms would you like, such as a pooja room or a study?',
  priorities: 'What matters most to you, such as elders at home or working from home?',
  vastu: 'Should the layout follow Vastu as a preference?',
  budget: 'Which budget band suits you: essential, comfort, premium or luxury? You can skip this.',
};

const PLOT_QUESTION: Partial<Record<BriefDropReason, string>> = {
  no_unit: 'Which unit is the plot size in, feet or metres? Please give both sizes with the unit.',
  unsupported_unit:
    'Tatva cannot convert gaj yet. Please give the width and depth in feet or metres.',
  area_not_size:
    'Tatva needs the width and the depth, not the area. Please give both in feet or metres.',
  out_of_range: 'That size is outside what Tatva lays out. Please check the width and the depth.',
};

const QUESTION_ORDER: readonly PlanBriefField[] = [
  'plot',
  'facing',
  'home',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'budget',
  'vastu',
  'extras',
  'priorities',
];

/** Always asked when not from the person's words (the DS-043 brief set's `missing` rule, plus
 * budget so it is never left at a default the person did not choose). */
const ASK_WHEN_UNSAID: readonly PlanBriefField[] = ['home', 'plot', 'facing', 'bedrooms', 'budget'];

/** `en`, `hi` (Devanagari), `hinglish` (Hindi words in Latin script) or `other`. */
export function detectBriefLanguage(text: string): PlanBriefLanguage {
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  if (
    /\b(chahiye|chaahiye|hai|hain|ka|ki|ke|aur|wala|wali|ghar|kamra|kamre|mujhe|humein|hamara|hamko|banana|banao|chahte)\b/i.test(
      text,
    )
  )
    return 'hinglish';
  if (/[a-z]/i.test(text)) return 'en';
  return 'other';
}

/**
 * Merge a reader's draft into `base` (D-DS-231). See the module note for the rules. `text` is the
 * person's words after PII strip, the same text the reader saw.
 */
export function mergeBriefDraft(
  draft: PlanBriefDraft,
  text: string,
  base: PlanBrief = DEFAULT_BRIEF,
): BriefDraftMerge {
  const brief: PlanBrief = { ...base, extras: [...base.extras], priorities: [...base.priorities] };
  const fromWords: Partial<Record<PlanBriefField, string>> = {};
  const dropped: BriefDraftMerge['dropped'] = [];
  const drop = (field: PlanBriefField, reason: BriefDropReason) => {
    if (!dropped.some((d) => d.field === field)) dropped.push({ field, reason });
  };

  /** A `{ value, quote }` field: kept only when the quote is in the text and passes `check`. */
  const take = <T>(
    field: PlanBriefField,
    f: { value: T | null; quote: string | null },
    check: (value: T, quote: string) => BriefDropReason | null,
    apply: (value: T) => void,
  ) => {
    if (f.value === null) return;
    if (!isQuoteOf(text, f.quote)) {
      if (f.quote !== null) drop(field, 'not_quoted');
      return;
    }
    const why = check(f.value, f.quote);
    if (why) return drop(field, why);
    apply(f.value);
    fromWords[field] = f.quote.trim();
  };

  take(
    'home',
    draft.home,
    (v, q) => (HOME_WORDS[v].test(q) ? null : 'word_not_in_quote'),
    (v) => {
      brief.home = v;
    },
  );

  const plot = draft.plot;
  if (plot) {
    if (!isQuoteOf(text, plot.quote)) drop('plot', 'not_quoted');
    else if (GAJ.test(plot.quote)) drop('plot', 'unsupported_unit');
    else if (AREA.test(plot.quote)) drop('plot', 'area_not_size');
    else if (!written(plot.quote, plot.width) || !written(plot.quote, plot.depth))
      drop('plot', 'number_not_in_words');
    else if (!UNIT_WORDS[plot.unit].test(plot.quote)) drop('plot', 'no_unit');
    else {
      const w = Math.round(plot.width * MM_PER[plot.unit]);
      const d = Math.round(plot.depth * MM_PER[plot.unit]);
      if (w < PLOT_MIN_MM || d < PLOT_MIN_MM || w > PLOT_MAX_MM || d > PLOT_MAX_MM)
        drop('plot', 'out_of_range');
      else {
        brief.plot_width_mm = w;
        brief.plot_depth_mm = d;
        fromWords.plot = plot.quote.trim();
      }
    }
  }

  take(
    'facing',
    draft.facing,
    (v, q) => (FACING_WORDS[v].test(q) ? null : 'word_not_in_quote'),
    (v) => {
      brief.facing = v;
    },
  );

  const count = (field: 'bedrooms' | 'bathrooms') =>
    take(
      field,
      draft[field],
      (v, q) => (!written(q, v) ? 'number_not_in_words' : v < 1 || v > 4 ? 'out_of_range' : null),
      (v) => {
        brief[field] = v;
      },
    );
  count('bedrooms');
  count('bathrooms');

  take(
    'kitchen',
    draft.kitchen,
    (v, q) => (KITCHEN_WORDS[v].test(q) ? null : 'word_not_in_quote'),
    (v) => {
      brief.kitchen = v;
    },
  );

  for (const key of ['extras', 'priorities'] as const) {
    const items = draft[key] as { value: string; quote: string }[];
    const kept = items.filter((i) => isQuoteOf(text, i.quote));
    if (kept.length < items.length) drop(key, 'not_quoted');
    if (kept.length) {
      const values = [...new Set(kept.map((i) => i.value))];
      (brief[key] as string[]) = [...new Set([...(brief[key] as string[]), ...values])].slice(0, 6);
      fromWords[key] = [...new Set(kept.map((i) => i.quote.trim()))].join(', ').slice(0, 120);
    }
  }

  take(
    'vastu',
    draft.vastu,
    (v, q) =>
      !VASTU.test(q) ? 'word_not_in_quote' : NEGATION.test(q) === v ? 'word_not_in_quote' : null,
    (v) => {
      brief.vastu = v;
    },
  );

  take(
    'budget',
    draft.budget,
    (v, q) =>
      MONEY_FIGURE_RE.test(q)
        ? 'money_figure'
        : v === 'unknown' || !BUDGET_WORDS[v].test(q)
          ? 'word_not_in_quote'
          : null,
    (v) => {
      brief.budget = v;
    },
  );

  const needs = QUESTION_ORDER.filter(
    (f) =>
      !(f in fromWords) &&
      (ASK_WHEN_UNSAID.includes(f) || dropped.some((d) => d.field === f)) &&
      // A facing or budget the form already holds from the person stays theirs.
      !(f === 'facing' && base.facing !== null) &&
      !(f === 'budget' && base.budget !== 'unknown'),
  );

  const modelQuestion = new Map(draft.questions.map((q) => [q.field, q.text]));
  const questions = needs.slice(0, 5).map((field) => {
    const reason = dropped.find((d) => d.field === field)?.reason;
    const text =
      (field === 'plot' && reason && PLOT_QUESTION[reason]) ||
      modelQuestion.get(field) ||
      BRIEF_QUESTION_TEXT[field];
    return { field, text };
  });

  return { brief, fromWords, needs, dropped, questions };
}

/**
 * The PS-1 grammar's reading as a draft (D-DS-231): only fields it understood, each with the words
 * it matched. Passed through `mergeBriefDraft`, so a plot read without a unit (the grammar guesses
 * feet or metres) is asked about instead of kept, and the bare word "budget" sets no band.
 */
export function grammarDraft(text: string, base: PlanBrief = DEFAULT_BRIEF) {
  const p = parseBrief(text, base);
  const qt = p.quotes;
  const none = { value: null, quote: null };
  const field = <T>(value: T, quote: string | undefined) =>
    quote ? { value, quote: quote.slice(0, 120) } : none;
  let plot: PlanBriefDraft['plot'] = null;
  if (qt.plot) {
    const nums = [...qt.plot.matchAll(/\d{1,3}(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const metric = /\d\s*(?:m|metres?|meters?)\b/.test(qt.plot);
    if (nums.length >= 2)
      plot = {
        width: nums[0]!,
        depth: nums[1]!,
        unit: metric ? 'm' : 'ft',
        quote: qt.plot.slice(0, 120),
      };
  }
  const draft: PlanBriefDraft = {
    home: field(p.brief.home, qt.home),
    plot,
    facing: field(p.brief.facing, qt.facing),
    // BF-031: a count above 4 is passed on, so the merge drops it as out of range and asks.
    bedrooms: qt.bedroomsOutOfRange
      ? {
          value: qt.bedroomsOutOfRange.value,
          quote: qt.bedroomsOutOfRange.quote.slice(0, 120),
        }
      : field(p.brief.bedrooms, qt.bedrooms),
    bathrooms: field(p.brief.bathrooms, qt.bathrooms),
    kitchen: field(p.brief.kitchen, qt.kitchen),
    extras: Object.entries(qt.extras).map(([value, quote]) => ({
      value: value as PlanBrief['extras'][number],
      quote: quote.slice(0, 120),
    })),
    priorities: Object.entries(qt.priorities).map(([value, quote]) => ({
      value: value as PlanBrief['priorities'][number],
      quote: quote.slice(0, 120),
    })),
    vastu: field(p.brief.vastu, qt.vastu),
    budget: field(p.brief.budget, qt.budget),
    questions: [],
    language: detectBriefLanguage(text),
    flags: { injection_suspected: false },
  };
  return { draft, understood: p.understood, ignored: p.ignored };
}

export interface BriefRead extends BriefDraftMerge {
  reader: 'model' | 'grammar';
  language: PlanBriefLanguage;
  understood?: string[];
  ignored?: string[];
  /** BF-044 (the fixed reader only): parking, attached bathrooms and the elders' bedroom
   * downstairs, each with the person's words. A car count is set only when it was said; a bare
   * "parking" sets `parking_cars_unknown` so the question flow asks "For how many cars?". */
  family?: BriefFamilyRead;
}

export interface BriefFamilyRead {
  parking_cars?: { value: 1 | 2; quote: string };
  parking_cars_unknown?: { quote: string };
  attached_baths?: { value: number; quote: string };
  elders_ground?: { quote: string };
}

/** BF-044: the question for a car count the person did not say. */
export const PARKING_CARS_QUESTION = 'For how many cars?';

/** The fixed reader end to end: the browser path without a session, and the API's fallback. */
export function readBriefByGrammar(text: string, base: PlanBrief = DEFAULT_BRIEF): BriefRead {
  const g = grammarDraft(text, base);
  const merged = mergeBriefDraft(g.draft, text, base);
  // BF-044: the family words, each kept only when its quote is the person's own words.
  const qt = parseBrief(text, base).quotes;
  const family: BriefFamilyRead = {};
  const brief = { ...merged.brief };
  if (qt.parking && isQuoteOf(text, qt.parking.quote)) {
    if (qt.parking.cars !== null) {
      family.parking_cars = { value: qt.parking.cars, quote: qt.parking.quote };
      brief.parking_cars = qt.parking.cars;
    } else family.parking_cars_unknown = { quote: qt.parking.quote };
  }
  if (qt.attached && isQuoteOf(text, qt.attached.quote)) {
    const want = qt.attached.every
      ? merged.fromWords.bedrooms
        ? brief.bedrooms
        : null
      : qt.attached.count;
    if (want !== null) {
      if (want > brief.bathrooms && !merged.fromWords.bathrooms)
        brief.bathrooms = Math.min(4, want);
      const value = Math.min(want, brief.bedrooms, brief.bathrooms);
      family.attached_baths = { value, quote: qt.attached.quote };
      brief.attached_baths = value;
    }
  }
  if (qt.eldersGround && isQuoteOf(text, qt.eldersGround)) {
    family.elders_ground = { quote: qt.eldersGround };
    if (!brief.priorities.includes('elders'))
      brief.priorities = [...brief.priorities, 'elders' as const].slice(0, 6);
  }
  return {
    reader: 'grammar',
    language: g.draft.language,
    ...merged,
    brief,
    understood: g.understood,
    ignored: g.ignored,
    ...(Object.keys(family).length ? { family } : {}),
  };
}
