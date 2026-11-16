import { parseBrief } from '@tatva/design';
import { casePlan, scoreGrammarBrief, scoreGrammarEdit } from './pipeline';
import type { BriefCase, EditCase } from './sets';
import type { InterpretRow } from './interpret-pipeline';
import {
  summariseInterpret,
  type BriefResult,
  type EditResult,
  type InterpretSummary,
} from './summary';

/**
 * DS-043 grammar baseline (sub-task 8): PS-1's fixed readers (`parseBrief`, `parsePlanEdit`) on
 * the same sets, through the same number, preview and trust gates. Round 0 scores are recorded as
 * the bar any model must beat, not judged. Cost is 0 paise (no provider); time is measured here.
 */

export const GRAMMAR_MODEL_ID = 'grammar-ps1';

export function runGrammarBrief(cases: readonly BriefCase[]): BriefResult[] {
  return cases.map((c) => {
    const t0 = performance.now();
    try {
      const s = scoreGrammarBrief(parseBrief(c.text), c.text);
      return { id: c.id, lang: c.lang, ...s, ms: performance.now() - t0, cost_paise: 0 };
    } catch (err) {
      return {
        id: c.id,
        lang: c.lang,
        refused: 'error',
        untraced: [],
        actual: null,
        questions: [],
        ms: performance.now() - t0,
        cost_paise: 0,
        error: String(err),
      };
    }
  });
}

export function runGrammarEdit(cases: readonly EditCase[]): EditResult[] {
  return cases.map((c) => {
    const t0 = performance.now();
    try {
      const s = scoreGrammarEdit(casePlan(c), c.text, c.selected);
      return { id: c.id, lang: c.lang, ...s, ms: performance.now() - t0, cost_paise: 0 };
    } catch (err) {
      return {
        id: c.id,
        lang: c.lang,
        refused: 'error',
        commands: [],
        untraced: [],
        trust_change: false,
        ms: performance.now() - t0,
        cost_paise: 0,
        error: String(err),
      };
    }
  });
}

/**
 * BF-111 (D-BF-1111; REVIEW): the interpret set's baseline, measured on the rule-based reader and
 * the fake on a named commit and date. The numbers are copied into `docs/ai/plan-eval.md` and the
 * known-failures file; CI then holds `kind_correct` at or above them and lets the known-failures
 * list only shrink. Measured figures, never targets.
 */
export interface InterpretBaseline {
  set: string;
  measured_on: string;
  commit: string;
  sources: Record<string, InterpretSummary>;
}

export function interpretBaseline(
  set: string,
  measuredOn: string,
  commit: string,
  runs: Record<string, readonly InterpretRow[]>,
): InterpretBaseline {
  return {
    set,
    measured_on: measuredOn,
    commit,
    sources: Object.fromEntries(
      Object.entries(runs).map(([source, rows]) => [source, summariseInterpret(source, rows)]),
    ),
  };
}

/** One known failure: the case id and the metrics it fails today. */
export interface KnownFailure {
  id: string;
  metrics: string[];
}

/** The frozen known-failures list from one run (every case that fails any metric). */
export function knownFailuresOf(rows: readonly InterpretRow[]): KnownFailure[] {
  return rows.filter((r) => r.failed.length > 0).map((r) => ({ id: r.id, metrics: [...r.failed] }));
}
