import type { AssistantNumber } from '@tatva/contracts';
import { MM_PER_FOOT, MM_PER_INCH } from './units';

/**
 * TB-9 reply guards (27/04 section 6: G2 number guard, G6 phrase guard; D-TB-74, D-TB-75). Pure
 * code run on every assistant reply before it is shown. A number in a reply must be one a tool
 * produced this turn, the brief holds, or the member typed, with the same value after normalising
 * mm, cm, m, ft and in (an imperial figure is matched within its own rounding). A blocked phrase
 * or a price fails the reply. A failed reply is replaced by fixed copy with no numbers.
 */

/** Shown in place of a reply that failed a guard. It holds no number and no claim. */
export const ASSISTANT_FALLBACK_REPLY =
  'I could not put that safely in words. The room check and the brief beside this chat show what the engine found.';

type Kind = 'length' | 'area' | 'count' | 'pct' | 'money';

interface Reading {
  raw: string;
  kind: Kind;
  /** mm for lengths, m² for areas, the plain value otherwise. */
  value: number;
  /** Half the step of the last written digit, in the same unit as `value`. */
  tol: number;
}

const NUM = String.raw`\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
// "in" counts as inches only before punctuation, the end, or a size word ("3 in wide").
const INCH = String.raw`inches|inch|in(?=\s*(?:$|[.,;:)!?]|wide|deep|long|tall|high|thick))|"|″`;
const UNIT = String.raw`sq\.?\s?ft|sq\.?\s?feet|square\s+feet|square\s+metres?|square\s+meters?|sq\.?\s?m|sqm|m²|m2|mm|cm|metres|meters|metre|meter|m|feet|foot|ft|'|′|${INCH}|%|percent`;
const TOKEN = new RegExp(
  String.raw`(?<![\w.,-])(₹\s?|rs\.?\s?|inr\s?)?(${NUM})\s*(${UNIT})?(?:\s*(${NUM})\s*(${INCH}))?(?![\w])`,
  'gi',
);

const decimals = (s: string) => (s.includes('.') ? s.split('.')[1]!.length : 0);
const num = (s: string) => Number(s.replace(/,/g, ''));
const half = (s: string) => 0.5 * 10 ** -decimals(s);

function lengthFactor(unit: string): number | null {
  const u = unit.toLowerCase();
  if (u === 'mm') return 1;
  if (u === 'cm') return 10;
  if (u === 'm' || u.startsWith('metre') || u.startsWith('meter')) return 1_000;
  if (u === 'ft' || u === 'feet' || u === 'foot' || u === "'" || u === '′') return MM_PER_FOOT;
  if (u.startsWith('in') || u === '"' || u === '″') return MM_PER_INCH;
  return null;
}

function areaFactor(unit: string): number | null {
  const u = unit.toLowerCase().replace(/\s+/g, ' ');
  if (/^(sq\.? ?(ft|feet)|square feet)$/.test(u)) return 0.09290304;
  if (/^(sq\.? ?m|sqm|m²|m2|square met(re|er)s?)$/.test(u)) return 1;
  return null;
}

/** Every numeral in a text, read with its unit. Numbers glued to letters ("BED-01", "3BHK") are not read. */
export function readNumbers(text: string): Reading[] {
  const out: Reading[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const [raw, money, n, unit, inch] = m;
    if (money) {
      out.push({ raw, kind: 'money', value: num(n!), tol: half(n!) });
      continue;
    }
    if (!unit) {
      out.push({ raw, kind: 'count', value: num(n!), tol: half(n!) });
      continue;
    }
    if (unit === '%' || unit.toLowerCase() === 'percent') {
      out.push({ raw, kind: 'pct', value: num(n!), tol: half(n!) });
      continue;
    }
    const area = areaFactor(unit);
    if (area !== null) {
      out.push({ raw, kind: 'area', value: num(n!) * area, tol: half(n!) * area });
      continue;
    }
    const f = lengthFactor(unit);
    if (f === null) continue;
    if (inch) {
      // Feet and inches: the step is the inch figure's.
      out.push({
        raw,
        kind: 'length',
        value: num(n!) * f + num(inch) * MM_PER_INCH,
        tol: half(inch) * MM_PER_INCH,
      });
    } else {
      out.push({ raw, kind: 'length', value: num(n!) * f, tol: half(n!) * f });
    }
  }
  return out;
}

function allowedReadings(allowed: readonly AssistantNumber[]): Reading[] {
  return allowed.map((a) => {
    switch (a.unit) {
      case 'mm':
        return { raw: '', kind: 'length', value: a.value, tol: 0.5 };
      case 'm':
        return { raw: '', kind: 'length', value: a.value * 1_000, tol: 0.5 };
      case 'm2':
        return { raw: '', kind: 'area', value: a.value, tol: 0.005 };
      case 'pct':
        return { raw: '', kind: 'pct', value: a.value, tol: 0 };
      case 'nos':
        return { raw: '', kind: 'count', value: a.value, tol: 0 };
    }
  });
}

/** Rounding slack for a converted figure (1 mm, as the engine rounds to whole millimetres). */
const SLACK_MM = 1;

function traced(r: Reading, pool: Reading[]): boolean {
  if (r.kind === 'money') return false;
  return pool.some((p) => {
    if (r.kind === 'count') {
      // A bare figure matches any traced figure of the same written value ("1,219", "3 layouts").
      return Math.abs(p.value - r.value) <= r.tol + p.tol;
    }
    if (p.kind !== r.kind) return false;
    const slack = r.kind === 'length' ? SLACK_MM : 0;
    return Math.abs(p.value - r.value) <= r.tol + p.tol + slack;
  });
}

export type NumberGuardResult =
  { ok: true } | { ok: false; reason: 'untraced_number'; untraced: string[] };

/**
 * G2 (D-TB-74). Every number in `reply` must match a number in `allowed` (tool results of this
 * turn and the brief) or one the member typed in `memberText`. Prices never pass.
 */
export function numberGuard(
  reply: string,
  allowed: readonly AssistantNumber[],
  memberText = '',
): NumberGuardResult {
  const pool = [...allowedReadings(allowed), ...readNumbers(memberText)];
  const untraced = readNumbers(reply)
    .filter((r) => !traced(r, pool))
    .map((r) => r.raw.trim());
  return untraced.length ? { ok: false, reason: 'untraced_number', untraced } : { ok: true };
}

/** G6 (D-TB-75), with the business rules of `@tatva/ai` for prices kept. */
export const BLOCKED_PHRASES: { phrase: string; re: RegExp }[] = [
  { phrase: 'guaranteed', re: /\bguarantee(?:d|s)?\b/i },
  { phrase: 'exact measurement', re: /\bexact\s+measurements?\b/i },
  { phrase: 'accurate to', re: /\baccurate\s+to\b/i },
  { phrase: 'Vastu compliant', re: /\bvastu[\s-]+compliant\b/i },
  { phrase: 'code compliant', re: /\bcode[\s-]+compliant\b/i },
  { phrase: 'approved', re: /\bapproved\b/i },
  { phrase: 'best', re: /\bbest\b/i },
  {
    phrase: 'price',
    re: /₹|\brs\.?\s?\d|\binr\b|\brupees?\b|\d[\d,.]*\s?(?:lakhs?|crores?)\b|\blakhs?\b|\bcrores?\b/i,
  },
  { phrase: 'price', re: /\b(?:price|cost|rate|budget)s?\b[^.\d\n]{0,30}\d/i },
];

export type PhraseGuardResult =
  { ok: true } | { ok: false; reason: 'blocked_phrase'; phrases: string[] };

export function phraseGuard(reply: string): PhraseGuardResult {
  const phrases = [
    ...new Set(BLOCKED_PHRASES.filter((p) => p.re.test(reply)).map((p) => p.phrase)),
  ];
  return phrases.length ? { ok: false, reason: 'blocked_phrase', phrases } : { ok: true };
}

export type GuardedReply =
  | { ok: true; reply: string }
  | {
      ok: false;
      reply: string;
      reason: 'untraced_number' | 'blocked_phrase';
      detail: string[];
    };

/** Both guards, number guard first. A failed reply comes back as the fixed copy. */
export function guardReply(
  reply: string,
  allowed: readonly AssistantNumber[],
  memberText = '',
): GuardedReply {
  const n = numberGuard(reply, allowed, memberText);
  if (!n.ok)
    return { ok: false, reply: ASSISTANT_FALLBACK_REPLY, reason: n.reason, detail: n.untraced };
  const p = phraseGuard(reply);
  if (!p.ok)
    return { ok: false, reply: ASSISTANT_FALLBACK_REPLY, reason: p.reason, detail: p.phrases };
  return { ok: true, reply };
}
