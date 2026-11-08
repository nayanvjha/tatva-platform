import { parseBrief } from '@tatva/design';
import { casePlan, scoreGrammarBrief, scoreGrammarEdit } from './pipeline';
import type { BriefCase, EditCase } from './sets';
import type { BriefResult, EditResult } from './summary';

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
