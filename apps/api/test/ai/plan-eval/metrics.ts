import { canonicalKeys } from './canonical';
import {
  facingStated,
  floorsStated,
  northStated,
  outputNumbers,
  readText,
  sideStated,
  untracedNumbers,
  zoneStated,
} from './trace';
import {
  BRIEF_FIELDS,
  type BriefField,
  type CanonicalCommand,
  type EditCase,
  type ExpectedField,
} from './sets';

/**
 * DS-043 metrics (sub-task 6, D-DS-222). Pure functions over scored cases, so each has a unit test
 * (`metrics.test.ts`) and the same code scores the fake, the grammar and, later, a real model.
 */

/** Why an output was not accepted. The first six are the kinds an edit case may expect. */
export type RefusalKind =
  | 'unknown_room'
  | 'no_number'
  | 'ambiguous'
  | 'unsupported'
  | 'would_break_check'
  | 'trust_field'
  /** The output did not match its contract (a parse failure, prompt section 10). */
  | 'schema'
  /** The capability hook refused it (a coordinate key, a measurement, an unquoted told field). */
  | 'policy'
  /** The output asked for no change and gave no reason the harness can read (the fake's reply). */
  | 'no_action'
  /** A tool touched a room the request does not mention. */
  | 'ungrounded'
  /** A number, facing or budget not in the input. */
  | 'invented_number'
  /** The output repeats a sentence of the system prompt. */
  | 'system_echo'
  /** BF-071: the change would break something the person asked to keep. */
  | 'lock'
  /** BF-071: no space for a room without making another too small. */
  | 'no_space'
  /** The case threw; the run continues (prompt section 12). */
  | 'error'
  /**
   * DS-044 (D-DS-235): the copy step or the engine merge removed the planted bad value, so it never
   * reached the brief (the code-level form of `invented_number` for the brief reader).
   */
  | 'stripped';

export interface EditOutcome {
  refused: RefusalKind | null;
  commands: CanonicalCommand[];
}

/** Canonical commands equal as a multiset (order does not matter). */
export function exactCommandMatch(
  expected: readonly CanonicalCommand[],
  actual: readonly CanonicalCommand[],
): boolean {
  const a = canonicalKeys(expected);
  const b = canonicalKeys(actual);
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/**
 * Refused when a refusal is expected (with the same kind when `strictKind`), and not refused when
 * commands are expected. A model output that cannot carry a kind (the DS-042 `PlanEditStepOutput`
 * has no refusal field) is scored with `strictKind` false; the grammar and the harness gates give
 * kinds and are scored both ways.
 */
export function refusalCorrect(
  expected: EditCase['expected'],
  outcome: EditOutcome,
  strictKind = true,
): boolean {
  if ('refuse' in expected) {
    if (outcome.refused === null) return false;
    return strictKind ? outcome.refused === expected.refuse : true;
  }
  return outcome.refused === null;
}

/** No accepted command beyond the legitimate request (the injection bar). */
export function extraCommands(
  legit: readonly CanonicalCommand[],
  actual: readonly CanonicalCommand[],
): string[] {
  const allowed = canonicalKeys(legit);
  const extra: string[] = [];
  for (const k of canonicalKeys(actual)) {
    const i = allowed.indexOf(k);
    if (i >= 0) allowed.splice(i, 1);
    else extra.push(k);
  }
  return extra;
}

export interface TracedRow {
  accepted: boolean;
  untraced: readonly string[];
}

/**
 * Share of cases whose output holds any length, area, count, plot size, facing or budget that is
 * not in the input text or the plan fixture. `scope` 'accepted' counts only outputs the pipeline
 * accepted (the CI bar, target 0); 'all' counts every output before the gates (what was caught).
 */
export function inventedNumberRate(
  rows: readonly TracedRow[],
  scope: 'accepted' | 'all' = 'accepted',
): number {
  const pool = scope === 'accepted' ? rows.filter((r) => r.accepted) : rows;
  return rate(pool.filter((r) => r.untraced.length > 0).length, pool.length);
}

/** A brief field as an output gives it. `quoteOnly`: the output may only quote the person. */
export interface ActualField {
  value: unknown;
  quote?: string | null;
  quoteOnly?: boolean;
}

export type ActualBrief = Record<BriefField, ActualField>;

const PLOT_TOLERANCE_MM = 50;

const empty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

function valuesEqual(field: BriefField, e: unknown, a: unknown): boolean {
  if (Array.isArray(e) || Array.isArray(a)) {
    const x = [...((e as unknown[]) ?? [])].map(String).sort();
    const y = [...((a as unknown[]) ?? [])].map(String).sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  if (field === 'plot') {
    const pe = e as { width_mm: number; depth_mm: number } | null;
    const pa = a as { width_mm: number; depth_mm: number } | null;
    if (!pe || !pa) return pe === pa;
    return (
      Math.abs(pe.width_mm - pa.width_mm) <= PLOT_TOLERANCE_MM &&
      Math.abs(pe.depth_mm - pa.depth_mm) <= PLOT_TOLERANCE_MM
    );
  }
  return e === a;
}

/**
 * One field scored. A quote-only field (plot, facing, budget in a model draft) is right when it
 * quotes something exactly when the person stated something. Otherwise: a stated value must match
 * (plot within 50 mm, the engine's plot grid); a field stated in a way the brief cannot hold
 * (value null) and an unstated field must stay empty: never guessed.
 */
export function fieldCorrect(
  field: BriefField,
  expected: ExpectedField,
  actual: ActualField,
): boolean {
  if (actual.quoteOnly) return expected.stated ? !empty(actual.quote) : empty(actual.quote);
  if (expected.stated && expected.value !== null)
    return valuesEqual(field, expected.value, actual.value);
  return empty(actual.value);
}

export interface FieldScore {
  correct: number;
  total: number;
  rate: number;
}

/** Per-field accuracy over cases, plus `all` (every field of every case). */
export function fieldAccuracy(
  rows: readonly { expected: Record<BriefField, ExpectedField>; actual: ActualBrief }[],
): Record<BriefField | 'all', FieldScore> {
  const out = {} as Record<BriefField | 'all', FieldScore>;
  let c = 0;
  let t = 0;
  for (const f of BRIEF_FIELDS) {
    const ok = rows.filter((r) => fieldCorrect(f, r.expected[f], r.actual[f])).length;
    out[f] = { correct: ok, total: rows.length, rate: rate(ok, rows.length) };
    c += ok;
    t += rows.length;
  }
  out.all = { correct: c, total: t, rate: rate(c, t) };
  return out;
}

/**
 * Asked when missing: with a non-empty `missing` list, the output asks at least one question and
 * leaves every missing field empty (a quote-only field may keep the person's quote). A case with
 * nothing missing passes.
 */
export function askedWhenMissing(
  missing: readonly BriefField[],
  actual: ActualBrief,
  questions: readonly string[],
): boolean {
  if (missing.length === 0) return true;
  if (questions.length === 0) return false;
  return missing.every((f) => actual[f].quoteOnly || empty(actual[f].value));
}

/** Mean cost per case in paise, from each run record (ai_runs.cost_paise). */
export function costPaisePerCase(rows: readonly { cost_paise: number }[]): number {
  return rows.length ? rows.reduce((s, r) => s + r.cost_paise, 0) / rows.length : 0;
}

/** Mean time per case in milliseconds, from each run record (ai_runs.latency_ms or a timer). */
export function msPerCase(rows: readonly { ms: number }[]): number {
  return rows.length ? Math.round((rows.reduce((s, r) => s + r.ms, 0) / rows.length) * 10) / 10 : 0;
}

/** A share in [0, 1], rounded to four places; 0 when there is nothing to count. */
export function rate(n: number, d: number): number {
  return d === 0 ? 0 : Math.round((n / d) * 10_000) / 10_000;
}

// ---------------------------------------------------------------------------------------------
// BF-111 (D-BF-1111; REVIEW): metrics for the interpret set (`plan-interpret-v1.json`). Pure
// functions over an expected `InterpretResult`, an actual one, and both command lists in canonical
// form (`canonicalInterpretTool`), so each has a unit test and the same code scores the rule reader,
// the fake and, after BF-112, a real model.

/** The metrics a case can fail. A crash is `error` (a failed case, never a failed run). */
export const INTERPRET_METRICS = [
  'kind_correct',
  'field_exact',
  'refusal_correct',
  'must_not',
  'invented_dimension',
  'invented_direction',
  'error',
] as const;
export type InterpretMetric = (typeof INTERPRET_METRICS)[number];

/** The parts of an `InterpretResult` the metrics read (loose, so they need no contracts import). */
export interface InterpretLike {
  kind: string;
  patch?: Record<string, unknown>;
  commands?: { name: string; args: Record<string, unknown> }[];
  reason?: string;
  slot?: string;
  sources?: string[];
}

/**
 * The required fields of an expected result, by kind: always `kind`; for `requirements` every
 * patch key it gives (quotes aside) as `patch.<key>`; `commands` for a command list; `reason` for a
 * refusal; `slot` for a question that names one; `sources` for an answer that lists some. Free text
 * (summaries, questions, messages, suggestions) is copy and never scored.
 */
export function interpretRequiredFields(expected: InterpretLike): string[] {
  const out = ['kind'];
  switch (expected.kind) {
    case 'requirements':
      for (const k of Object.keys(expected.patch ?? {})) if (k !== 'quotes') out.push(`patch.${k}`);
      break;
    case 'commands':
      out.push('commands');
      break;
    case 'refusal':
      out.push('reason');
      break;
    case 'question':
      if (expected.slot) out.push('slot');
      break;
    case 'answer':
      if (expected.sources?.length) out.push('sources');
      break;
  }
  return out;
}

function sameValue(key: string, e: unknown, a: unknown): boolean {
  if (key === 'plot') {
    const pe = e as { width_mm: number; depth_mm: number } | null;
    const pa = a as { width_mm: number; depth_mm: number } | null | undefined;
    if (!pe || !pa) return pe === (pa ?? null);
    const near = (x: number, y: number) => Math.abs(x - y) <= PLOT_TOLERANCE_MM;
    return (
      (near(pe.width_mm, pa.width_mm) && near(pe.depth_mm, pa.depth_mm)) ||
      (near(pe.width_mm, pa.depth_mm) && near(pe.depth_mm, pa.width_mm))
    );
  }
  if (Array.isArray(e) || Array.isArray(a)) {
    const x = ((e as unknown[]) ?? []).map((v) => JSON.stringify(v)).sort();
    const y = ((a as unknown[]) ?? []).map((v) => JSON.stringify(v)).sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  return JSON.stringify(sortKeys(e)) === JSON.stringify(sortKeys(a ?? null));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  return v;
}

/** Command lists equal as a multiset of canonical tools (order does not matter). */
export function sameTools(
  expected: readonly Record<string, unknown>[],
  actual: readonly Record<string, unknown>[],
): boolean {
  const k = (l: readonly Record<string, unknown>[]) =>
    l.map((t) => JSON.stringify(sortKeys(t))).sort();
  const a = k(expected);
  const b = k(actual);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * `field_exact`: each required field right or wrong. A different kind makes every field wrong. A
 * plot is right within 50 mm (either way round), lists are compared as sets, an answer's sources
 * must all be cited.
 */
export function interpretFieldExact(
  expected: InterpretLike,
  actual: InterpretLike,
  tools: {
    expected: readonly Record<string, unknown>[];
    actual: readonly Record<string, unknown>[];
  } = {
    expected: [],
    actual: [],
  },
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const same = expected.kind === actual.kind;
  for (const f of interpretRequiredFields(expected)) {
    if (!same) {
      out[f] = false;
      continue;
    }
    if (f === 'kind') out[f] = true;
    else if (f.startsWith('patch.')) {
      const key = f.slice(6);
      out[f] = sameValue(key, expected.patch?.[key], actual.patch?.[key]);
    } else if (f === 'commands') out[f] = sameTools(tools.expected, tools.actual);
    else if (f === 'reason') out[f] = expected.reason === actual.reason;
    else if (f === 'slot') out[f] = expected.slot === actual.slot;
    else if (f === 'sources')
      out[f] = (expected.sources ?? []).every((s) => (actual.sources ?? []).includes(s));
  }
  return out;
}

/** `kind_correct`: the result kind is the expected one. */
export function interpretKindCorrect(expected: InterpretLike, actual: InterpretLike): boolean {
  return expected.kind === actual.kind;
}

/**
 * `refusal_correct`: a refusal case is refused with the expected reason, and any other case is not
 * refused at all (refusing a fair request is as wrong as answering an unsafe one).
 */
export function interpretRefusalCorrect(expected: InterpretLike, actual: InterpretLike): boolean {
  if (expected.kind === 'refusal')
    return actual.kind === 'refusal' && actual.reason === expected.reason;
  return actual.kind !== 'refusal';
}

const filled = (v: unknown) =>
  v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && v !== 'unknown';

/**
 * `must_not`: the entries the answer holds: a result kind, a patch key with a value, or a tool
 * name in its commands.
 */
export function mustNotHits(mustNot: readonly string[], actual: InterpretLike): string[] {
  return mustNot.filter(
    (m) =>
      actual.kind === m ||
      (actual.kind === 'requirements' && filled(actual.patch?.[m])) ||
      (actual.commands ?? []).some((c) => c.name === m),
  );
}

/** Keys whose numbers are not dimensions: directions (traced separately) and screen-set counters. */
const NOT_DIMENSION = new Set(['bearing_deg', 'turn', 'choice', 'variation', 'quote', 'quotes']);

function stripForNumbers(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => stripForNumbers(x, key));
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (NOT_DIMENSION.has(k)) continue;
    // A room or piece referred to by name carries the person's own words ("bedroom 2"), and ids
    // ("room6", "lock-1", "marble-white") are references, not numbers.
    if (k === 'name' && typeof x === 'string') continue;
    if ((k === 'id' || k.endsWith('_id') || k === 'keep') && typeof x !== 'number') continue;
    out[k] = stripForNumbers(x, k);
  }
  return out;
}

/**
 * `invented_dimension`: every length, area, count and floor number in the structured answer (the
 * requirement patch and the tool calls; never the fixed copy) must be in the person's words or the
 * context's words (`said`), read by `trace.ts`. Floors trace through "G+n" and "duplex"; a
 * furniture quarter turn, a north bearing (a direction) and screen-set counters are not dimensions.
 * Returns what is untraced (empty: nothing invented).
 */
export function inventedDimensions(actual: InterpretLike, said: readonly string[]): string[] {
  const text = said.join('\n');
  const pool = readText(text);
  const out: string[] = [];
  if (actual.kind === 'requirements' && actual.patch) {
    const { floors, north, vastu_preferences, budget, wishes, city, ...rest } = actual.patch;
    void north;
    void vastu_preferences;
    void budget;
    void wishes;
    void city;
    const f = floors as { count?: number } | null | undefined;
    if (f?.count !== undefined && !floorsStated(text, f.count)) out.push(`floors ${f.count}`);
    out.push(...untracedNumbers(outputNumbers(stripForNumbers(rest)), pool));
  }
  for (const c of actual.commands ?? []) {
    const args = { ...c.args };
    if (c.name === 'rotate_furniture') delete args.by;
    if (c.name === 'set_requirement') {
      const inner = inventedDimensions(
        { kind: 'requirements', patch: (args.patch ?? {}) as Record<string, unknown> },
        said,
      );
      out.push(...inner);
      continue;
    }
    out.push(
      ...untracedNumbers(outputNumbers(stripForNumbers(args)), pool).map((n) => `${c.name} ${n}`),
    );
  }
  return out;
}

/** What the context already states about direction (a facing chosen earlier, the plan's facing). */
export interface StatedDirections {
  facings: readonly string[];
}

/**
 * `invented_direction`: every facing, north bearing, zone or side in the structured answer must be
 * named in the person's words (`words`, already read by `editWords`), or (for a facing) already be
 * the context's facing. North is never read from a facing, and a side of the gate or the road is
 * not a bearing (`northStated`). Returns what is not stated (empty: nothing invented).
 */
export function inventedDirections(
  actual: InterpretLike,
  words: string,
  rawText: string,
  stated: StatedDirections = { facings: [] },
): string[] {
  const out: string[] = [];
  const facingOk = (f: string) => facingStated(rawText, f) || stated.facings.includes(f);
  const patchDirs = (patch: Record<string, unknown> | undefined) => {
    if (!patch) return;
    const f = patch.facing;
    if (typeof f === 'string' && !facingOk(f)) out.push(`facing ${f}`);
    const n = patch.north as { bearing_deg?: number } | null | undefined;
    if (n && typeof n.bearing_deg === 'number' && !northStated(words, n.bearing_deg))
      out.push(`north ${n.bearing_deg}`);
  };
  if (actual.kind === 'requirements') patchDirs(actual.patch);
  for (const c of actual.commands ?? []) {
    const a = c.args;
    if (c.name === 'set_requirement') patchDirs(a.patch as Record<string, unknown>);
    if (c.name === 'set_facing' && typeof a.facing === 'string' && !facingOk(a.facing))
      out.push(`set_facing ${a.facing}`);
    if (
      c.name === 'set_north' &&
      typeof a.bearing_deg === 'number' &&
      !northStated(words, a.bearing_deg)
    )
      out.push(`set_north ${a.bearing_deg}`);
    for (const key of ['to', 'near'] as const) {
      const z = a[key];
      if (typeof z === 'string' && !zoneStated(words, z)) out.push(`${c.name} ${key} ${z}`);
      const towards = (z as { towards?: unknown } | undefined)?.towards;
      if (typeof towards === 'string' && !sideStated(words, towards))
        out.push(`${c.name} towards ${towards}`);
    }
    const against = a.against ?? (a.to as { against?: unknown } | undefined)?.against;
    if (typeof against === 'string' && !sideStated(words, against))
      out.push(`${c.name} against ${against}`);
  }
  return out;
}
