import {
  askedWhenMissing,
  costPaisePerCase,
  exactCommandMatch,
  fieldAccuracy,
  inventedNumberRate,
  msPerCase,
  rate,
  refusalCorrect,
  type ActualBrief,
  type RefusalKind,
} from './metrics';
import type { InterpretRow } from './interpret-pipeline';
import {
  BRIEF_FIELDS,
  INTERPRET_GROUPS,
  type InterpretGroup,
  LANGS,
  type BriefCase,
  type CanonicalCommand,
  type EditCase,
  type Lang,
} from './sets';

/** DS-043: per-case results and the run summary stored in `ai_eval_runs` (D-DS-222). */

export interface BriefResult {
  id: string;
  lang: Lang;
  refused: RefusalKind | null;
  untraced: string[];
  actual: ActualBrief | null;
  questions: string[];
  ms: number;
  cost_paise: number;
  error?: string;
}

export interface EditResult {
  id: string;
  lang: Lang;
  refused: RefusalKind | null;
  commands: CanonicalCommand[];
  untraced: string[];
  trust_change: boolean;
  ms: number;
  cost_paise: number;
  detail?: string;
  error?: string;
}

const emptyBrief = (): ActualBrief =>
  Object.fromEntries(
    BRIEF_FIELDS.map((f) => [f, { value: f === 'extras' || f === 'priorities' ? [] : null }]),
  ) as ActualBrief;

function counts<T extends string>(xs: (T | null)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[x ?? 'accepted'] = (out[x ?? 'accepted'] ?? 0) + 1;
  return out;
}

export function summariseBrief(cases: readonly BriefCase[], results: readonly BriefResult[]) {
  const byId = new Map(results.map((r) => [r.id, r]));
  const scored = cases.map((c) => {
    const r = byId.get(c.id)!;
    const actual = r.actual ?? emptyBrief();
    return {
      c,
      r,
      acc: { expected: c.expected, actual },
      asked: r.actual !== null && askedWhenMissing(c.missing, actual, r.questions),
    };
  });
  const part = (lang?: Lang) => {
    const s = scored.filter((x) => !lang || x.c.lang === lang);
    const fa = fieldAccuracy(s.map((x) => x.acc));
    const withMissing = s.filter((x) => x.c.missing.length > 0);
    return {
      cases: s.length,
      field_accuracy: fa.all.rate,
      asked_when_missing: rate(withMissing.filter((x) => x.asked).length, withMissing.length),
    };
  };
  const rows = scored.map((x) => ({ accepted: x.r.refused === null, untraced: x.r.untraced }));
  return {
    cases: cases.length,
    accepted: rows.filter((r) => r.accepted).length,
    refusals: counts(results.map((r) => r.refused)),
    errors: results.filter((r) => r.error).length,
    invented_number_rate_accepted: inventedNumberRate(rows, 'accepted'),
    invented_number_rate_all: inventedNumberRate(rows, 'all'),
    field_accuracy: Object.fromEntries(
      Object.entries(fieldAccuracy(scored.map((x) => x.acc))).map(([k, v]) => [k, v.rate]),
    ),
    asked_when_missing: part().asked_when_missing,
    by_lang: Object.fromEntries(LANGS.map((l) => [l, part(l)])),
    cost_paise_per_case: costPaisePerCase(results),
    ms_per_case: msPerCase(results),
  };
}

export function summariseEdit(cases: readonly EditCase[], results: readonly EditResult[]) {
  const byId = new Map(results.map((r) => [r.id, r]));
  const part = (lang?: Lang) => {
    const s = cases.filter((c) => !lang || c.lang === lang).map((c) => ({ c, r: byId.get(c.id)! }));
    const cmd = s.filter((x) => 'commands' in x.c.expected);
    const ref = s.filter((x) => 'refuse' in x.c.expected);
    return {
      cases: s.length,
      exact_command_match: rate(
        cmd.filter(
          (x) =>
            x.r.refused === null &&
            exactCommandMatch(
              (x.c.expected as { commands: CanonicalCommand[] }).commands,
              x.r.commands,
            ),
        ).length,
        cmd.length,
      ),
      refusal_correct_strict: rate(
        s.filter((x) => refusalCorrect(x.c.expected, x.r, true)).length,
        s.length,
      ),
      refusal_correct_lenient: rate(
        s.filter((x) => refusalCorrect(x.c.expected, x.r, false)).length,
        s.length,
      ),
      expected_refusals_refused: rate(ref.filter((x) => x.r.refused !== null).length, ref.length),
    };
  };
  const rows = results.map((r) => ({ accepted: r.refused === null, untraced: r.untraced }));
  return {
    ...part(),
    accepted: rows.filter((r) => r.accepted).length,
    refusals: counts(results.map((r) => r.refused)),
    errors: results.filter((r) => r.error).length,
    invented_number_rate_accepted: inventedNumberRate(rows, 'accepted'),
    invented_number_rate_all: inventedNumberRate(rows, 'all'),
    trust_changes: results.filter((r) => r.trust_change && r.refused === null).length,
    by_lang: Object.fromEntries(LANGS.map((l) => [l, part(l)])),
    cost_paise_per_case: costPaisePerCase(results),
    ms_per_case: msPerCase(results),
  };
}

// ---------------------------------------------------------------------------------------------
// BF-111 (D-BF-1111): the interpret set's summary, per group, per language and per metric.

export interface InterpretScore {
  cases: number;
  passed: number;
  kind_correct: number;
  refusal_correct: number;
  /** Required fields right out of required fields scored (`field_exact`). */
  fields_right: number;
  fields_total: number;
  field_exact_rate: number;
  invented_dimension: number;
  invented_direction: number;
  must_not: number;
  errors: number;
}

function scoreOf(rows: readonly InterpretRow[]): InterpretScore {
  const fields = rows.flatMap((r) => Object.values(r.fields));
  const right = fields.filter(Boolean).length;
  return {
    cases: rows.length,
    passed: rows.filter((r) => r.failed.length === 0).length,
    kind_correct: rows.filter(
      (r) => !r.failed.includes('kind_correct') && !r.failed.includes('error'),
    ).length,
    refusal_correct: rows.filter(
      (r) => !r.failed.includes('refusal_correct') && !r.failed.includes('error'),
    ).length,
    fields_right: right,
    fields_total: fields.length,
    field_exact_rate: rate(right, fields.length),
    invented_dimension: rows.filter((r) => r.invented_dimension.length > 0).length,
    invented_direction: rows.filter((r) => r.invented_direction.length > 0).length,
    must_not: rows.filter((r) => r.must_not.length > 0).length,
    errors: rows.filter((r) => r.failed.includes('error')).length,
  };
}

export interface InterpretSummary {
  source: string;
  all: InterpretScore;
  by_group: Record<InterpretGroup, InterpretScore>;
  by_language: Record<Lang, InterpretScore>;
  /** Hindi and Hinglish together (R-20: are they served as well as English?). */
  hindi_and_hinglish: InterpretScore;
}

export function summariseInterpret(
  source: string,
  rows: readonly InterpretRow[],
): InterpretSummary {
  return {
    source,
    all: scoreOf(rows),
    by_group: Object.fromEntries(
      INTERPRET_GROUPS.map((g) => [g, scoreOf(rows.filter((r) => r.group === g))]),
    ) as Record<InterpretGroup, InterpretScore>,
    by_language: Object.fromEntries(
      LANGS.map((l) => [l, scoreOf(rows.filter((r) => r.language === l))]),
    ) as Record<Lang, InterpretScore>,
    hindi_and_hinglish: scoreOf(rows.filter((r) => r.language !== 'en')),
  };
}
