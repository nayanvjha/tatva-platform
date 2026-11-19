import type {
  Facing,
  HomeRequirements,
  PlanBriefField,
  PlanBriefLanguage,
  RequirementAreaUnit,
  RequirementField,
  RequirementPatch,
  RequirementQuote,
  VastuMode,
} from '@tatva/contracts';
import {
  type BriefDropReason,
  detectBriefLanguage,
  isQuoteOf,
  normaliseForQuote,
  readBriefByGrammar,
} from '../brief-draft';
import { applyRequirementPatch, emptyRequirements, requirementsFromBrief } from '../requirements';
import { readCity } from './city';

/**
 * BF-031 (D-BF-0310 to D-BF-0317, REVIEW): the beginner reader. Words in, `HomeRequirements` out,
 * by fixed patterns, not a language model; the screen labels it "Understood by Tatva's rule-based
 * reader (not AI)".
 *
 * It runs the DS-044 brief reader (`readBriefByGrammar`, unchanged) and maps its result with
 * `requirementsFromBrief(..., { unquoted: 'unknown' })`, so a `DEFAULT_BRIEF` value the person did
 * not say stays "Not known yet". It then reads the beginner fields (parking, floors, elders on the
 * ground floor, attached baths, a plot area, the Vastu mode, units, Devanagari facing and wishes),
 * each kept only when its quote is the person's own words (`isQuoteOf`). Everything is applied
 * through `applyRequirementPatch`, the one place a requirement changes.
 *
 * Gaj is never converted (D-BF-0314): "200 gaj" is kept as an area and the plot is asked. A bare
 * "parking" sets no count and is listed in `pending` (D-BF-0312). A bare positive "vastu" reads as
 * follow (D-BF-0313). A home kind not said is assumed to be a house on its own plot, never an
 * apartment (D-BF-0311). Pure and deterministic; never throws. Every regex is linear (no nested
 * quantifiers on the person's text).
 */

/** Why a value was not kept. */
export type RequirementDropReason = BriefDropReason | 'contradiction' | 'invalid';

export interface RequirementsRead {
  reader: 'rule';
  requirements: HomeRequirements;
  /** Plain lines for the understanding card. */
  understood: string[];
  /** Words that looked like requirements but were not read. */
  ignored: string[];
  dropped: { field: RequirementField; reason: RequirementDropReason }[];
  /** Fields the person named without a value (a bare "parking"), to be asked about. */
  pending: RequirementField[];
  language: PlanBriefLanguage;
}

/** The line shown when Tatva assumed the home kind (D-BF-0311). */
export const HOME_ASSUMED_LINE = 'Tatva assumed a house on its own plot, you can change this';

/** Words the DS-044 brief reader lists as ignored that this reader now reads. */
const NOW_READ = new Set(['garage', 'parking', 'floor', 'floors', 'storey']);

const MAX_WISHES = 10;
const MAX_TEXT = 4_000;

// ---------------------------------------------------------------------------------------------
// Patterns. Run on `normaliseForQuote(text)` (lower case, NFC, commas as spaces, single spaces),
// so every matched string passes `isQuoteOf`.

/** Not a letter, mark or digit (a word edge that also works for Devanagari). */
const B0 = String.raw`(?<![\p{L}\p{M}\p{N}])`;
const B1 = String.raw`(?![\p{L}\p{M}\p{N}])`;
/** NFC like the text, so a Devanagari nukta letter matches in either spelling. */
const re = (src: string) => new RegExp(src.normalize('NFC'), 'u');

const COUNT_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  single: 1,
  double: 2,
  ek: 1,
  do: 2,
  teen: 3,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
};
const DEVANAGARI_DIGITS = '०१२३४५६७८९';
const toAscii = (s: string) => s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
const countOf = (w: string): number => COUNT_WORDS[w] ?? Number(toAscii(w));
const COUNT = String.raw`(\d{1,2}|[०-९]{1,2}|one|two|three|four|single|double|ek|do|teen|एक|दो|तीन|चार)`;

// Parking (D-BF-0312).
const CAR = String.raw`(?:cars?|gaadi|gaadiyan|gaadiyon|gadi|gadiyan|गाड़ी|गाड़ियाँ|गाड़ियों|गाडी|कार|कारों)`;
const PARK = String.raw`(?:parking|garage|car porch|porch|पार्किंग|गैराज)`;
const PARKING_COUNT = [
  re(String.raw`${B0}${PARK} (?:for |of |space for )?${COUNT}[- ]?${CAR}${B1}`),
  re(String.raw`${B0}${COUNT}[- ]?${CAR}(?: ki| ka| के लिए| की)? ${PARK}${B1}`),
  re(
    String.raw`${B0}${COUNT}[- ]?(?:gaadi|gaadiyan|gaadiyon|gadi|gadiyan|गाड़ी|गाड़ियाँ|गाड़ियों|गाडी)${B1}`,
  ),
];
const PARKING_NONE = re(
  String.raw`${B0}(?:no (?:car )?parking|without (?:car )?parking|(?:car )?parking (?:is )?not (?:needed|required|wanted)|(?:don'?t|do not) need (?:car )?parking|parking nahi(?:n)?(?: chahiye)?|पार्किंग नहीं(?: चाहिए)?)${B1}`,
);
const PARKING_BARE = re(
  String.raw`${B0}(?:car parking|parking|garage|car porch|पार्किंग|गैराज)${B1}`,
);

// Floors. "Ground floor" alone never sets floors.
const FLOORS: { re: RegExp; count: 1 | 2 | 3; layout: 'single' | 'g_plus' | 'duplex' }[] = [
  {
    re: re(
      String.raw`${B0}(?:single[- ]stor(?:e)?y|single floor|one floor|1 floor|ek floor|one[- ]stor(?:e)?y|ek manzil(?:a)?|एक मंज़िल(?:ा)?|एक मंजिल(?:ा)?)${B1}`,
    ),
    count: 1,
    layout: 'single',
  },
  {
    re: re(String.raw`${B0}(?:duplex|डुप्लेक्स)${B1}`),
    count: 2,
    layout: 'duplex',
  },
  {
    re: re(
      String.raw`${B0}(?:two floors|2 floors|double[- ]stor(?:e)?y|two[- ]stor(?:e)?y|2[- ]stor(?:e)?y|do manzil(?:a)?|do floor (?:ka|ki|ke|wala|wali)|g ?\+ ?1|ground plus one|ground \+ 1|दो मंज़िल(?:ा)?|दो मंजिल(?:ा)?|दो फ्लोर|जी ?\+ ?1)${B1}`,
    ),
    count: 2,
    layout: 'g_plus',
  },
  {
    re: re(
      String.raw`${B0}(?:three floors|3 floors|three[- ]stor(?:e)?y|3[- ]stor(?:e)?y|teen manzil(?:a)?|g ?\+ ?2|ground plus two|तीन मंज़िल(?:ा)?|तीन मंजिल(?:ा)?|जी ?\+ ?2)${B1}`,
    ),
    count: 3,
    layout: 'g_plus',
  },
];
/** More floors than Tatva lays out (G+3 and up, four floors and up). */
const FLOORS_TOO_MANY = re(
  String.raw`${B0}(?:g ?\+ ?[3-9]|(?:four|five|4|5) floors|(?:four|4)[- ]stor(?:e)?y)${B1}`,
);

// Elders and the ground floor.
const ELDER = String.raw`(?:parents|elders?|seniors?|senior citizens?|grand ?parents|dadi|nani|dada|nana|maa papa|mummy papa|मम्मी पापा|माता पिता|माँ पापा|बुज़ुर्ग|बुजुर्ग|दादी|नानी)`;
const GROUND = String.raw`(?:ground floor|neeche|niche|downstairs|(?:cannot|can'?t|can not) climb(?: the)? stairs|ground par|नीचे|ग्राउंड फ्लोर|भूतल|सीढ़ियाँ नहीं चढ़ सकते|सीढ़ी नहीं चढ़ सकते)`;
const ELDER_RE = re(String.raw`${B0}${ELDER}${B1}`);
const ELDER_GROUND = [
  re(String.raw`${B0}${ELDER}${B1}[^.!?।]{0,80}?${B0}${GROUND}${B1}`),
  re(String.raw`${B0}${GROUND}${B1}[^.!?।]{0,80}?${B0}${ELDER}${B1}`),
];

// Attached baths.
const ATTACHED = re(
  String.raw`${B0}(?:${COUNT} )?attached (?:bath ?rooms?|baths?|toilets?|washrooms?)${B1}|${B0}(?:${COUNT} )?(?:अटैच्ड|अटैच) (?:बाथरूम|टॉयलेट)`,
);

// Plot area. Read on the text with its commas, so "1,200" is one number and "G+1, 150 sq yards"
// stays 150; the quote is then normalised like any other.
const AREA_NUM = String.raw`(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?|[०-९]+)`;
const AREA_UNITS: [string, RequirementAreaUnit][] = [
  [
    String.raw`sq\.? ?ft|sqft|square feet|square foot|sq\.? ?feet|वर्ग फ़ीट|वर्ग फीट|स्क्वायर फ़ीट|स्क्वायर फीट`,
    'sq_ft',
  ],
  [String.raw`sq\.? ?yards?|sq\.? ?yds?|square yards?|sq\.? ?yd`, 'sq_yd'],
  [String.raw`sq\.? ?m|sqm|square met(?:re|er)s?|sq\.? ?met(?:re|er)s?|m²|वर्ग मीटर`, 'sq_m'],
  [String.raw`gaj|gaz|गज|वर्ग गज`, 'gaj'],
];
const AREA_RE = re(
  String.raw`${B0}${AREA_NUM} ?(${AREA_UNITS.map(([u]) => u).join('|')})(?![\p{L}\p{M}])`,
);

// Vastu mode (D-BF-0313). Checked in this order: off, practical, follow, then a bare "vastu".
const VASTU_WORD = String.raw`(?:vastu|vaastu|वास्तु)`;
const VASTU_OFF = re(
  String.raw`${B0}(?:no ${VASTU_WORD}|without ${VASTU_WORD}|${VASTU_WORD} (?:is )?not (?:needed|required|wanted|necessary|important)|${VASTU_WORD} nahi(?:n)?(?: chahiye)?|${VASTU_WORD} na|(?:don'?t|do not|dont) (?:need|want|care about|follow) ${VASTU_WORD}|${VASTU_WORD} ki (?:koi )?(?:zarurat|zaroorat|jarurat) nahi(?:n)?|${VASTU_WORD} नहीं(?: चाहिए)?|${VASTU_WORD} की (?:कोई )?ज़रूरत नहीं|${VASTU_WORD} की (?:कोई )?जरूरत नहीं)${B1}`,
);
const VASTU_PRACTICAL = re(
  String.raw`${B0}(?:${VASTU_WORD} (?:if|where|wherever|as far as) (?:possible|practical)|${VASTU_WORD} (?:jahan|jitna) (?:tak )?(?:ho sake|possible)|(?:some|thoda|thodi|basic|partial|light) ${VASTU_WORD}|${VASTU_WORD} if we can|जहाँ तक हो सके ${VASTU_WORD}|${VASTU_WORD} जहाँ तक हो सके|थोड़ा ${VASTU_WORD})${B1}`,
);
const VASTU_FOLLOW = re(
  String.raw`${B0}(?:as per ${VASTU_WORD}|(?:follow|according to) ${VASTU_WORD}|${VASTU_WORD}[- ]compliant|strictly ${VASTU_WORD}|strict ${VASTU_WORD}|full ${VASTU_WORD}|100 ?% ${VASTU_WORD}|${VASTU_WORD} ke (?:hisaab|hisab|anusar) se|${VASTU_WORD} के अनुसार|${VASTU_WORD} के हिसाब से|${VASTU_WORD} ke according)${B1}`,
);
const VASTU_BARE = re(String.raw`${B0}${VASTU_WORD}${B1}`);

// Units: feet words set imperial, metre words metric, both set both.
// BF-198 (D-BF-1985, BF-170-R6): the number before the unit is read whole, so "40 by 50 feet" quotes
// "50 feet" for "Sizes in", never "0 feet".
const FEET_WORDS = re(
  String.raw`(?<![\d.])\d+(?:\.\d+)? ?(?:ft|feet|foot|')(?![\p{L}])|${B0}(?:feet|foot|ft|sq ?ft|sqft)${B1}|फ़ीट|फीट|फ़ुट|फुट`,
);
const METRE_WORDS = re(
  String.raw`(?<![\d.])\d+(?:\.\d+)? ?(?:m|mtrs?|metres?|meters?)${B1}|${B0}(?:metres?|meters?|mtrs?|sqm|sq m)${B1}|मीटर`,
);

// Devanagari facing ("पूर्व मुखी", "पूर्वमुखी", "मुख पूर्व की ओर"), which the brief reader leaves
// to this reader (BF-031 part 1).
const DEV_SIDES: Record<Facing, string> = {
  north: 'उत्तर',
  east: 'पूर्व|पूरब',
  south: 'दक्षिण',
  west: 'पश्चिम',
};
const DEV_FACING = re(
  String.raw`(${Object.values(DEV_SIDES).join('|')}) ?(?:मुखी|फेसिंग|फ़ेसिंग|दिशा का|दिशा वाला)${B1}|(?:मुख|फेसिंग) (${Object.values(DEV_SIDES).join('|')})${B1}`,
);

/** A light or direction wish (it lets `planQuestions` ask the facing). */
export const LIGHT_WISH_RE =
  /\b(?:sun|sunny|sunlight|sunshine|light|bright|daylight|direction|orientation|roshni|dhoop)\b|धूप|रोशनी|उजाला|दिशा/i;

// ---------------------------------------------------------------------------------------------

const UNDERSTOOD_HOME: Record<NonNullable<HomeRequirements['home']>, string> = {
  apartment: 'A flat',
  independent_house: 'A house on its own plot',
  row_house: 'A row house',
  villa: 'A villa',
};
const EXTRA_LABEL: Record<string, string> = {
  pooja: 'Pooja room',
  study: 'Study',
  utility: 'Utility area',
  store: 'Store room',
  balcony: 'Balcony',
  foyer: 'Entrance foyer',
};
const PRIORITY_LABEL: Record<string, string> = {
  elders: 'Elders at home',
  children: 'Children at home',
  work_from_home: 'Working from home',
  storage: 'More storage',
  large_living: 'A large living room',
  large_bedrooms: 'Large bedrooms',
};
const VASTU_LABEL: Record<Exclude<VastuMode, 'unknown'>, string> = {
  follow: 'Vastu: follow it',
  practical: 'Vastu: follow it where practical',
  off: 'Vastu: not wanted',
};
const AREA_LABEL: Record<RequirementAreaUnit, string> = {
  sq_ft: 'sq ft',
  sq_yd: 'sq yd',
  sq_m: 'sq m',
  gaj: 'gaj',
};
const FLOORS_LABEL = (f: NonNullable<HomeRequirements['floors']>) =>
  f.layout === 'duplex'
    ? 'A duplex (two floors)'
    : f.count === 1
      ? 'One floor'
      : f.count === 2
        ? 'Two floors (ground and first)'
        : 'Three floors (ground and two more)';

const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** Plain lines for the understanding card, from the values the person said. */
function understoodLines(r: HomeRequirements, pending: RequirementField[]): string[] {
  const said = (f: RequirementField) => {
    const k = r.sources[f]?.kind;
    return k === 'said' || k === 'answered';
  };
  const out: string[] = [];
  if (r.home && said('home')) out.push(UNDERSTOOD_HOME[r.home]);
  if (r.plot && said('plot')) {
    const metric = r.units === 'metric';
    const k = metric ? 1_000 : 304.8;
    const u = metric ? 'm' : 'ft';
    out.push(`Plot ${fmt(r.plot.width_mm / k)} ${u} by ${fmt(r.plot.depth_mm / k)} ${u}`);
  }
  if (r.plot_area && said('plot_area'))
    out.push(
      `Plot area ${fmt(r.plot_area.value)} ${AREA_LABEL[r.plot_area.unit]} (Tatva still needs the width and the depth)`,
    );
  if (r.facing && said('facing')) out.push(`The front faces ${r.facing}`);
  if (r.floors && said('floors')) out.push(FLOORS_LABEL(r.floors));
  if (r.bedrooms !== null && said('bedrooms'))
    out.push(r.bedrooms === 1 ? '1 bedroom' : `${r.bedrooms} bedrooms`);
  if (r.bathrooms !== null && said('bathrooms'))
    out.push(r.bathrooms === 1 ? '1 bathroom' : `${r.bathrooms} bathrooms`);
  if (r.attached_baths !== null && said('attached_baths'))
    out.push(
      r.attached_baths === 1 ? '1 attached bathroom' : `${r.attached_baths} attached bathrooms`,
    );
  if (pending.includes('attached_baths')) out.push('Attached bathrooms (how many is not said yet)');
  if (r.kitchen && said('kitchen'))
    out.push(r.kitchen === 'open' ? 'Open kitchen' : 'Closed kitchen');
  if (said('extras')) for (const e of r.extras) out.push(EXTRA_LABEL[e] ?? e);
  if (said('priorities')) for (const p of r.priorities) out.push(PRIORITY_LABEL[p] ?? p);
  if (r.elder_bedroom_ground && said('elder_bedroom_ground'))
    out.push('A bedroom on the ground floor for elders');
  if (r.parking_cars !== null && said('parking_cars'))
    out.push(
      r.parking_cars === 0
        ? 'No parking'
        : r.parking_cars === 1
          ? 'Parking for 1 car'
          : `Parking for ${r.parking_cars} cars`,
    );
  if (pending.includes('parking_cars')) out.push('Parking (how many cars is not said yet)');
  if (r.vastu_mode !== 'unknown' && said('vastu_mode')) out.push(VASTU_LABEL[r.vastu_mode]);
  if (r.budget !== 'unknown' && said('budget')) out.push(`Budget band: ${r.budget}`);
  if (said('wishes')) for (const w of r.wishes) out.push(`In your words: ${w}`);
  return out;
}

/** The person's sentences, in their own words (split on . ! ? । and line breaks). */
function sentencesOf(text: string): string[] {
  return text
    .split(/[.!?।\n]+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}]{2,}/u.test(s) && s.split(/\s+/).length >= 2);
}

/** Plain text only: no tags or angle brackets, at most 200 characters. */
function plainWish(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
    .trim();
}

interface Read {
  patch: Partial<Record<keyof RequirementPatch, unknown>>;
  quotes: RequirementQuote[];
  dropped: RequirementsRead['dropped'];
  pending: RequirementField[];
  /** Every quote matched, for the wishes check. */
  matched: string[];
}

/** The beginner fields, read from the normalised text. */
function readBeginnerFields(t: string, text: string): Read {
  const out: Read = { patch: {}, quotes: [], dropped: [], pending: [], matched: [] };
  const set = (field: RequirementField, key: keyof RequirementPatch, value: unknown, q: string) => {
    const quote = q.trim().slice(0, 120).trim();
    if (!isQuoteOf(text, quote)) {
      out.dropped.push({ field, reason: 'not_quoted' });
      return;
    }
    out.patch[key] = value;
    out.quotes.push({ field, quote });
    out.matched.push(quote);
  };
  const drop = (field: RequirementField, reason: RequirementDropReason, q?: string) => {
    if (!out.dropped.some((d) => d.field === field)) out.dropped.push({ field, reason });
    if (q) out.matched.push(q.trim());
  };
  let m: RegExpExecArray | null;

  // Parking.
  if ((m = PARKING_NONE.exec(t))) set('parking_cars', 'parking_cars', 0, m[0]);
  else {
    m = null;
    for (const r of PARKING_COUNT) if ((m = r.exec(t))) break;
    if (m) {
      const v = countOf(m[1]!);
      if (v >= 1 && v <= 2) set('parking_cars', 'parking_cars', v, m[0]);
      else {
        drop('parking_cars', 'out_of_range', m[0]);
        out.pending.push('parking_cars');
      }
    } else if ((m = PARKING_BARE.exec(t))) {
      out.pending.push('parking_cars');
      out.matched.push(m[0]);
    }
  }

  // Floors.
  if ((m = FLOORS_TOO_MANY.exec(t))) drop('floors', 'out_of_range', m[0]);
  else {
    const hits = FLOORS.map((f) => ({ f, m: f.re.exec(t) })).filter((x) => x.m);
    const counts = new Set(hits.map((x) => x.f.count));
    if (counts.size > 1) {
      drop('floors', 'contradiction');
      for (const h of hits) out.matched.push(h.m![0]);
    } else if (hits.length) {
      // A duplex wins over "two floors" in the same text (both are two floors).
      const h = hits.find((x) => x.f.layout === 'duplex') ?? hits[0]!;
      set('floors', 'floors', { count: h.f.count, layout: h.f.layout }, h.m![0]);
      for (const x of hits) out.matched.push(x.m![0]);
    }
  }

  // Elders on the ground floor (same sentence only).
  for (const r of ELDER_GROUND)
    if ((m = r.exec(t))) {
      if (m[0].length <= 120) set('elder_bedroom_ground', 'elder_bedroom_ground', true, m[0]);
      else {
        const e = ELDER_RE.exec(m[0]);
        if (e) out.matched.push(e[0]);
      }
      break;
    }

  // Attached baths: a count only when one is written.
  if ((m = ATTACHED.exec(t))) {
    const w = m[1] ?? m[2];
    if (w !== undefined) {
      const v = countOf(w);
      if (v >= 0 && v <= 4) set('attached_baths', 'attached_baths', v, m[0]);
      else drop('attached_baths', 'out_of_range', m[0]);
    } else {
      out.pending.push('attached_baths');
      out.matched.push(m[0]);
    }
  }

  // Plot area: kept as written, never a plot.
  const withCommas = text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  if ((m = AREA_RE.exec(withCommas))) {
    const value = Number(toAscii(m[1]!).replace(/,/g, ''));
    const unitWord = m[2]!;
    const unit = AREA_UNITS.find(([u]) => re(String.raw`^(?:${u})$`).test(unitWord))?.[1];
    const q = normaliseForQuote(m[0]);
    if (unit && value > 0 && value <= 10_000_000) set('plot_area', 'plot_area', { value, unit }, q);
    else drop('plot_area', 'out_of_range', q);
  }

  // Vastu mode.
  let vastu: { mode: Exclude<VastuMode, 'unknown'>; q: string } | null = null;
  if ((m = VASTU_OFF.exec(t))) vastu = { mode: 'off', q: m[0] };
  else if ((m = VASTU_PRACTICAL.exec(t))) vastu = { mode: 'practical', q: m[0] };
  else if ((m = VASTU_FOLLOW.exec(t))) vastu = { mode: 'follow', q: m[0] };
  else if ((m = VASTU_BARE.exec(t))) vastu = { mode: 'follow', q: m[0] };
  if (vastu) set('vastu_mode', 'vastu_mode', vastu.mode, vastu.q);

  // Units.
  const ft = FEET_WORDS.exec(t);
  const mt = METRE_WORDS.exec(t);
  if (ft || mt)
    set('units', 'units', ft && mt ? 'both' : ft ? 'imperial' : 'metric', (ft ?? mt)![0]);

  // Devanagari facing (the brief reader reads the Latin forms).
  if ((m = DEV_FACING.exec(t))) {
    const w = m[1] ?? m[2]!;
    const side = (Object.keys(DEV_SIDES) as Facing[]).find((k) =>
      re(String.raw`^(?:${DEV_SIDES[k]})$`).test(w),
    );
    if (side) set('facing', 'facing', side, m[0]);
  }

  // BF-121: the city the plot is in ("in Gurgaon", "Pune mein"), from the fixed list only.
  const city = readCity(text);
  if (city) set('city', 'city', city.city, city.quote);
  return out;
}

/** The requirement field a brief field maps to (`vastu` is held as `vastu_mode`). */
const reqFieldOf = (f: PlanBriefField): RequirementField => (f === 'vastu' ? 'vastu_mode' : f);

const empty = (base?: HomeRequirements): RequirementsRead => {
  const requirements = base ? structuredClone(base) : emptyRequirements();
  const understood: string[] = [];
  if (requirements.home === null) {
    requirements.home = 'independent_house';
    requirements.sources = { ...requirements.sources, home: { kind: 'assumed', quote: null } };
    understood.push(HOME_ASSUMED_LINE);
  }
  return {
    reader: 'rule',
    requirements,
    understood,
    ignored: [],
    dropped: [],
    pending: [],
    language: 'other',
  };
};

/**
 * Read the person's words into `HomeRequirements` (merged into `base` when given). See the module
 * note. Never throws: unreadable or empty text returns the base (or empty requirements) with the
 * home kind assumed.
 */
export function readRequirementsByGrammar(text: string, base?: HomeRequirements): RequirementsRead {
  if (typeof text !== 'string' || !text.trim()) return empty(base);
  try {
    return read(text.slice(0, MAX_TEXT), base);
  } catch {
    return empty(base);
  }
}

function read(text: string, base?: HomeRequirements): RequirementsRead {
  const t = normaliseForQuote(text);
  const brief = readBriefByGrammar(text);
  const fromBrief = requirementsFromBrief(brief.brief, brief.fromWords, { unquoted: 'unknown' });

  const dropped: RequirementsRead['dropped'] = brief.dropped.map((d) => ({
    field: reqFieldOf(d.field),
    reason: d.reason,
  }));
  const patch: Record<string, unknown> = {};
  const quotes: RequirementQuote[] = [];
  const matched: string[] = [];

  // Brief fields the person said, with their quotes.
  for (const [field, src] of Object.entries(fromBrief.sources)) {
    if (src?.kind !== 'said') continue;
    const f = field as RequirementField;
    if (f === 'plot') patch.plot = fromBrief.plot;
    else if (f === 'vastu_mode') {
      patch.vastu_mode = fromBrief.vastu_mode;
      if (fromBrief.vastu_preferences) patch.vastu_preferences = fromBrief.vastu_preferences;
    } else patch[f] = (fromBrief as Record<string, unknown>)[f];
    quotes.push({ field: f, quote: src.quote });
    for (const part of src.quote.split(', ')) matched.push(part);
  }

  // The beginner fields; a Vastu mode read here replaces the brief's yes or no.
  const extra = readBeginnerFields(t, text);
  for (const [k, v] of Object.entries(extra.patch)) patch[k] = v;
  for (const q of extra.quotes) {
    const i = quotes.findIndex((x) => x.field === q.field);
    if (i >= 0) quotes[i] = q;
    else quotes.push(q);
  }
  for (const d of extra.dropped) if (!dropped.some((x) => x.field === d.field)) dropped.push(d);
  matched.push(...extra.matched);

  // Wishes: a sentence none of the reads touched is kept in the person's words.
  const qs = matched.map(normaliseForQuote).filter((q) => q.length > 0);
  const wishes: string[] = [];
  for (const s of sentencesOf(text)) {
    const n = normaliseForQuote(s);
    if (qs.some((q) => n.includes(q))) continue;
    const w = plainWish(s);
    if (w && !wishes.includes(w)) wishes.push(w);
    if (wishes.length >= MAX_WISHES) break;
  }
  if (wishes.length) {
    patch.wishes = [...(base?.wishes ?? []), ...wishes].slice(0, MAX_WISHES);
    quotes.push({ field: 'wishes', quote: wishes[0]!.slice(0, 120).trim() });
  }

  const merged = applyRequirementPatch(
    base ?? emptyRequirements(),
    { ...(patch as RequirementPatch), quotes: quotes.slice(0, 20) },
    'said',
  );
  for (const f of merged.dropped)
    if (!dropped.some((d) => d.field === f)) dropped.push({ field: f, reason: 'invalid' });
  const requirements = merged.requirements;

  const pending = [...new Set(extra.pending)].filter(
    (f) => (requirements as Record<string, unknown>)[f] === null,
  );
  const understood = understoodLines(requirements, pending);
  if (requirements.home === null) {
    requirements.home = 'independent_house';
    requirements.sources = { ...requirements.sources, home: { kind: 'assumed', quote: null } };
    understood.push(HOME_ASSUMED_LINE);
  }

  return {
    reader: 'rule',
    requirements,
    understood,
    ignored: (brief.ignored ?? []).filter((w) => !NOW_READ.has(w)),
    dropped,
    pending,
    language: detectBriefLanguage(text),
  };
}
