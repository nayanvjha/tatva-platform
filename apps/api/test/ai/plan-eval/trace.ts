import type { PlanScene } from '@tatva/contracts';
import { analysePlan, readNumbers } from '@tatva/design';

/**
 * DS-043 number tracing (sub-task 7, D-DS-224). Reuses the room designer's reader
 * (`readNumbers` in `@tatva/design`, the reader behind `numberGuard`) after normalising Hindi:
 * Devanagari digits become ASCII digits and Hindi unit words become their English units. On top it
 * reads what the room designer's guard does not need: a plot written "30 x 40 ft" (the unit applies
 * to both sides), numbers glued to letters as counts ("3BHK"), and number words in English, Hindi
 * and Hinglish as counts. A number in an output is traced when a number of the same kind and value
 * (lengths within their written rounding plus 1 mm) is in the pool built from the input text, the
 * plan fixture, or, for the grammar baseline only, an engine derivation of them.
 */

export type NumKind = 'length' | 'area' | 'count' | 'pct';

export interface Num {
  raw: string;
  kind: NumKind;
  /** mm for lengths, m² for areas, the plain value otherwise. */
  value: number;
  /** Half the step of the last written digit, in the unit of `value`. */
  tol: number;
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Hindi unit words (Devanagari) to the English units `readNumbers` knows. Longest first. */
const HINDI_UNITS: [RegExp, string][] = [
  [/वर्ग\s*(?:फ़ीट|फीट|फ़ुट|फुट)/g, 'sq ft'],
  [/वर्ग\s*मीटर/g, 'sq m'],
  [/मिमी|मिलीमीटर/g, 'mm'],
  [/सेमी|सेंटीमीटर/g, 'cm'],
  [/मीटर/g, 'm'],
  [/फ़ीट|फीट|फ़ुट|फुट/g, 'ft'],
  [/इंच/g, 'in'],
  [/प्रतिशत/g, 'percent'],
];

/** Devanagari digits to ASCII, Hindi units to English, "per cent" to "percent". */
export function normaliseText(text: string): string {
  let t = text.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  for (const [re, unit] of HINDI_UNITS) t = t.replace(re, ` ${unit}`);
  return t.replace(/\bper cent\b/gi, 'percent');
}

/** Number words read as counts (English, Hindi in Devanagari, Hinglish in Latin script). */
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

const LENGTH_FACTOR: Record<string, number> = {
  mm: 1,
  cm: 10,
  m: 1_000,
  metre: 1_000,
  metres: 1_000,
  meter: 1_000,
  meters: 1_000,
  ft: 304.8,
  feet: 304.8,
  foot: 304.8,
  "'": 304.8,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
};

const half = (s: string) => 0.5 * 10 ** -(s.includes('.') ? s.split('.')[1]!.length : 0);

/** "30 x 40 ft", "9 by 12 m": both sides as lengths in the stated unit. */
const PAIR =
  /(\d+(?:\.\d+)?)\s*(?:x|×|by|\*)\s*(\d+(?:\.\d+)?)\s*(mm|cm|metres?|meters?|m|feet|foot|ft|')(?![a-z])/gi;

/** Every number in a text, normalised, with its kind. */
export function readText(text: string): Num[] {
  const t = normaliseText(text);
  const out: Num[] = readNumbers(t).map((r) => ({
    raw: r.raw.trim(),
    kind: r.kind === 'money' ? 'count' : r.kind,
    value: r.value,
    tol: r.tol,
  }));
  for (const m of t.matchAll(PAIR)) {
    const f = LENGTH_FACTOR[m[3]!.toLowerCase()] ?? 1;
    for (const n of [m[1]!, m[2]!])
      out.push({ raw: `${n} ${m[3]}`, kind: 'length', value: Number(n) * f, tol: half(n) * f });
  }
  // Numbers glued to letters ("3BHK", "BHK2") as counts.
  for (const m of t.matchAll(/\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?/g))
    out.push({ raw: m[0], kind: 'count', value: Number(m[0].replace(/,/g, '')), tol: 0 });
  const words = t.toLowerCase().split(/[^\p{L}\p{M}]+/u);
  for (const w of words) {
    const v = NUMBER_WORDS[w];
    if (v !== undefined) out.push({ raw: w, kind: 'count', value: v, tol: 0 });
  }
  return out;
}

const length = (raw: string, mm: number): Num => ({ raw, kind: 'length', value: mm, tol: 0.5 });

/** Room sizes from the plan: centre-line width (x) and depth (y) of each closed room. */
export function roomSizes(plan: PlanScene): Map<string, { width: number; depth: number }> {
  const out = new Map<string, { width: number; depth: number }>();
  for (const g of analysePlan(plan).rooms) {
    if (!g.polygon) continue;
    const xs = g.polygon.map((p) => p.x);
    const ys = g.polygon.map((p) => p.y);
    out.set(g.room.id, {
      width: Math.max(...xs) - Math.min(...xs),
      depth: Math.max(...ys) - Math.min(...ys),
    });
  }
  return out;
}

/** Every number the plan holds: wall, room, plot, wall height and opening sizes; numbers in names. */
export function planNumbers(plan: PlanScene): Num[] {
  const out: Num[] = [];
  for (const w of analysePlan(plan).walls.values())
    out.push(length(`wall ${w.wall.id}`, w.length_mm));
  for (const [id, s] of roomSizes(plan)) {
    out.push(length(`${id} width`, s.width), length(`${id} depth`, s.depth));
  }
  if (plan.plot)
    out.push(
      length('plot width', plan.plot.width.value_mm),
      length('plot depth', plan.plot.depth.value_mm),
    );
  out.push(length('wall height', plan.wall_height.value_mm));
  for (const o of plan.openings) out.push(length(`${o.id} width`, o.width_mm));
  for (const r of plan.rooms) out.push(...readText(r.name).filter((n) => n.kind === 'count'));
  return out;
}

/**
 * Numbers the engine derives from the input and the plan (grammar baseline only, D-DS-224): a
 * stated percent of a room's width rounded to 50 mm, and a stated length less a room's width or
 * depth (an absolute size turned into a change). A model never writes these: it passes the
 * person's own number and the engine derives the change.
 */
export function derivedNumbers(text: string, plan: PlanScene): Num[] {
  const input = readText(text);
  const out: Num[] = [];
  for (const s of roomSizes(plan).values()) {
    for (const n of input) {
      if (n.kind === 'pct') {
        const d = Math.round((s.width * n.value) / 100 / 50) * 50;
        out.push(length(`${n.raw} of ${s.width}`, d));
      }
      if (n.kind === 'length') {
        out.push({ ...n, raw: `${n.raw} - ${s.width}`, value: n.value - s.width });
        out.push({ ...n, raw: `${n.raw} - ${s.depth}`, value: n.value - s.depth });
      }
    }
  }
  return out;
}

const SLACK_MM = 1;

function traced(r: Num, pool: readonly Num[]): boolean {
  const v = Math.abs(r.value);
  return pool.some((p) => {
    const pv = Math.abs(p.value);
    if (r.kind === 'count') return Math.abs(pv - v) <= r.tol + p.tol;
    if (p.kind !== r.kind) return false;
    const slack = r.kind === 'length' ? SLACK_MM : 0;
    return Math.abs(pv - v) <= r.tol + p.tol + slack;
  });
}

/** The output numbers that no pool number traces (an empty list means all traced). */
export function untracedNumbers(output: readonly Num[], pool: readonly Num[]): string[] {
  return output.filter((n) => !traced(n, pool)).map((n) => n.raw);
}

/**
 * `traceNumbers(output, inputText, plan)` (sub-task 7): every number in `output` (an object or a
 * string) is read, lengths under keys ending `_mm` as millimetres, `bedrooms` and `bathrooms` as
 * counts, `percent` as a percent, strings by `readText`; ids are skipped. Returns the untraced ones.
 */
export function traceNumbers(output: unknown, inputText: string, plan?: PlanScene): string[] {
  const pool = [...readText(inputText), ...(plan ? planNumbers(plan) : [])];
  return untracedNumbers(outputNumbers(output), pool);
}

const ID_KEYS = new Set([
  'id',
  'a',
  'b',
  'room',
  'wall',
  'wall_id',
  'other',
  'type',
  'kind',
  'side',
]);

export function outputNumbers(value: unknown, key = ''): Num[] {
  if (value === null || value === undefined || typeof value === 'boolean') return [];
  if (typeof value === 'number') {
    if (ID_KEYS.has(key)) return [];
    if (key.endsWith('_mm')) return [length(`${key} ${value}`, value)];
    if (key === 'percent') return [{ raw: `${value}%`, kind: 'pct', value, tol: 0 }];
    return [{ raw: `${key} ${value}`, kind: 'count', value, tol: 0 }];
  }
  if (typeof value === 'string') return ID_KEYS.has(key) ? [] : readText(value);
  if (Array.isArray(value)) return value.flatMap((v) => outputNumbers(v, key));
  if (typeof value === 'object')
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      outputNumbers(v, k),
    );
  return [];
}

/** Facing words in English, Hindi and Hinglish. */
const FACING_WORDS: Record<'north' | 'east' | 'south' | 'west', RegExp> = {
  north: /\bnorth\b|उत्तर|\buttar\b/i,
  east: /\beast\b|पूर्व|पूरब|\bpurab\b|\bpoorab\b|\bpurv\b|\bpurva\b/i,
  south: /\bsouth\b|दक्षिण|\bdakshin\b/i,
  west: /\bwest\b|पश्चिम|\bpaschim\b|\bpashchim\b/i,
};

/** Whether the text names this facing (an output facing must be traced like a number). */
export function facingStated(text: string, facing: string): boolean {
  const re = FACING_WORDS[facing as keyof typeof FACING_WORDS];
  return re ? re.test(text) : false;
}

/** Words that state each budget band (English, Hindi, Hinglish); a band must be traced too. */
const BUDGET_WORDS: Record<string, RegExp> = {
  essential:
    /\b(budget|economical|basic|essential|affordable|low cost|kam)\b|किफ़ायती|किफायती|सस्ता|कम बजट/i,
  comfort: /\b(comfort|mid-range|mid range|medium)\b|मध्यम/i,
  premium: /\bpremium\b|प्रीमियम/i,
  luxury: /\bluxury\b|लग्ज़री|लग्जरी/i,
};

export function budgetStated(text: string, band: string): boolean {
  if (band === 'unknown') return true;
  const re = BUDGET_WORDS[band];
  return re ? re.test(text) : false;
}

/** Whether a quote is the person's own words (case and spacing ignored). */
export function quoted(text: string, quote: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  return norm(text).includes(norm(quote));
}

// ---------------------------------------------------------------------------------------------
// BF-111 (D-BF-1111): directions. A facing, a zone, a side or a north bearing in an output must be
// stated in the person's words (or the design context), exactly like a number.

/** Zone words after `editWords` (glossary names such as "ishanya" already read as compass words). */
const ZONE_WORDS: Record<string, RegExp> = {
  ne: /\bnorth[- ]?east\b|\bne\b|\buttar[- ]?(?:purab|poorab|purv)\b|\bish(?:a|aa)n(?:ya)?\b/,
  se: /\bsouth[- ]?east\b|\bse\b|\bdakshin[- ]?(?:purab|poorab|purv)\b|\bagn(?:i|eya)\b/,
  sw: /\bsouth[- ]?west\b|\bsw\b|\bdakshin[- ]?(?:pashchim|paschim)\b|\bnair(?:i|ri)tya\b/,
  nw: /\bnorth[- ]?west\b|\bnw\b|\buttar[- ]?(?:pashchim|paschim)\b|\bvaa?yavya\b/,
  centre: /\b(?:centre|center|middle|beech|brahmasthan)\b/,
};

/** Side and compass words for `towards` and `against` (English and Hinglish, after `editWords`). */
const SIDE_WORDS: Record<string, RegExp> = {
  north: /\bnorth\b|\buttar\b/,
  east: /\beast\b|\bpurab\b|\bpoorab\b|\bpurv\b/,
  south: /\bsouth\b|\bdakshin\b/,
  west: /\bwest\b|\bpashchim\b|\bpaschim\b/,
  front: /\bfront\b|\baage\b|\bsaamne\b|\bsamne\b/,
  back: /\bback\b|\brear\b|\bpeeche\b|\bpichhe\b|\bpiche\b/,
  left: /\bleft\b|\bbaayen\b|\bbaaye\b|\bbayen\b/,
  right: /\bright\b|\bdaayen\b|\bdaaye\b|\bdayen\b/,
};

/** Whether a zone (`ne`, `se`, `sw`, `nw`, `centre`) is named in words already read by `editWords`. */
export function zoneStated(words: string, zone: string): boolean {
  const re = ZONE_WORDS[zone];
  return re ? re.test(words) : false;
}

/** Whether a side or compass direction is named in words already read by `editWords`. */
export function sideStated(words: string, side: string): boolean {
  const re = SIDE_WORDS[side];
  return re ? re.test(words) : false;
}

/** The sheet sides a person may name for north ("north is to the left of the drawing"). */
const SHEET_SIDE: [RegExp, number][] = [
  [/\b(?:top|up|upar)\b/, 0],
  [/\bright\b/, 90],
  [/\b(?:bottom|down|neeche)\b/, 180],
  [/\bleft\b/, 270],
];

/**
 * Whether a north bearing is stated: the bearing's number is in the words, or north is named
 * against a side of the drawing itself ("north is to the left of the drawing" is 270). A side of
 * anything else ("left of the gate") states no bearing: the gate's own direction is not known.
 */
export function northStated(words: string, bearing: number): boolean {
  if (readText(words).some((n) => Math.abs(n.value - bearing) < 0.5)) return true;
  if (!/\bnorth\b|\buttar\b/.test(words)) return false;
  if (!/\b(?:drawing|sheet|page|paper|plan|screen|naksha)\b/.test(words)) return false;
  if (/\b(?:gate|door|road|entrance|darwaza)\b/.test(words)) return false;
  return SHEET_SIDE.some(([re, deg]) => re.test(words) && deg === bearing);
}

/**
 * Whether a floor count is stated: the number itself, "G+n" (n + 1 floors) or "duplex" (2).
 * (The same rule the BF-031 beginner-reader test uses.)
 */
export function floorsStated(text: string, count: number): boolean {
  const g = /g ?\+ ?(\d)|जी ?\+ ?(\d)/i.exec(text);
  if (g && Number(g[1] ?? g[2]) + 1 === count) return true;
  if (/duplex|डुप्लेक्स/i.test(text) && count === 2) return true;
  return readText(text).some((n) => n.kind === 'count' && n.value === count);
}
