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
import {
  BRIEF_FIELDS,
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
