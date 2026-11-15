import { canonicalKeys } from './canonical';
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
