import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeAdapter, OUTPUT_HOOKS } from '@tatva/ai';
import {
  PlanExplanationOutput,
  type PlanBrief,
  type PlanExplainResult,
  type PlanExplanation,
  type PlanFinding,
} from '@tatva/contracts';
import {
  adviceIn,
  explainFinding,
  explainVariant,
  explanationInputs,
  generatePlans,
  PLAN_RULE_CATALOGUE,
  PLAN_RULE_IDS,
  planRuleEntry,
  untracedNumbers,
  validatePlan,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { planExplainTurn, type PlanExplainModelCall } from '../../src/modules/plans/plan-explain';
import { PLAN_FIXTURE_NAMES, planFixture } from './plan-eval/plans';

/**
 * DS-046 sub-task 11: the frozen `plan-explain-v1` set (written before the explainer code) run
 * through the template explainer and through the explain turn on the fake adapter with the
 * `plan_explain` hook, as `PlanAiService.call` runs it (the request text, the "Rules:" line, the
 * hook with the allowed ids and the inputs). Planted bad model outputs stand in for a model that
 * misbehaves. Targets: citation validity 1, source fidelity 1, unsourced-number rate 0, planted
 * blocked rate 1. Model quality is NOT measured: the fake returns the template text.
 */

interface FindingCase {
  id: string;
  kind: 'finding';
  finding: PlanFinding;
  names: Record<string, string>;
  expect: { citations: string[] };
}
interface VariantCase {
  id: string;
  kind: 'variant';
  brief: PlanBrief;
  index: number;
  engine: 'v1';
}
interface PlantedCase {
  id: string;
  kind: 'planted';
  finding: PlanFinding;
  names: Record<string, string>;
  planted: PlanExplanationOutput;
  expect: { blocked: 'unknown_rule' | 'invented_source' | 'unsourced_number' | 'advice' };
}
type Case = FindingCase | VariantCase | PlantedCase;

interface EvalSet {
  set: string;
  targets: Record<string, number>;
  cases: Case[];
}
const load = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, 'eval', `${name}.json`), 'utf8')) as EvalSet;
/** v1 is frozen; v2 (after DS-052) adds the water and air rules; v4 (BF-090) the furniture checks; v5 (BF-195) the SD-13 option A Vastu checks; v6 (BF-141) the circulation and accessibility checks. The latest set must cover every
 * check id in the catalogue. */
const SETS = [
  'plan-explain-v1',
  'plan-explain-v2',
  'plan-explain-v3',
  'plan-explain-v4',
  'plan-explain-v5',
  // BF-141 (DS-053, int-17): the circulation and accessibility checks.
  'plan-explain-v6',
] as const;
const LATEST = SETS[SETS.length - 1];

const fake = new FakeAdapter();

/** The model call as `PlanAiService.call` makes it, without the database: the fake (or a planted
 * output), then the `plan_explain` hook with the allowed ids and the inputs. */
const callWith =
  (planted: PlanExplanationOutput | null): PlanExplainModelCall =>
  async (userText, opts) => {
    const output = planted
      ? planted
      : (
          await fake.generateText({
            capability: 'plan_explain',
            model_id: 'fake-text-1',
            prompt_version: 'p1',
            system: 'sys',
            user_text: `${userText}\nRules: ${opts.ruleIds.join(', ')}`,
            images: [],
            schema: {},
            max_output_tokens: 800,
          })
        ).output;
    const issues = OUTPUT_HOOKS.plan_explain!(output, {
      rule_ids: opts.ruleIds,
      inputs_text: opts.inputsText,
    });
    return issues.length
      ? { ok: false, run_id: null, issues, error_code: 'POLICY_BLOCKED' }
      : {
          ok: true,
          run_id: '00000000-0000-4000-8000-000000000046',
          output: PlanExplanationOutput.parse(output),
        };
  };

interface Scored {
  id: string;
  path: 'template' | 'fake';
  citationsValid: boolean;
  sourcesFaithful: boolean;
  untraced: string[];
  advice: string[];
}

/** Score one explanation: citations within `allowed` and the catalogue; each displayed source
 * equal to the catalogue (or, for site screening, the recomputed finding's own source); every
 * number traced to the inputs; no advice. */
function score(
  id: string,
  path: Scored['path'],
  res: PlanExplainResult,
  allowed: ReadonlySet<string>,
  findings: readonly PlanFinding[],
  inputs: string,
): Scored {
  const e: PlanExplanation = res.explanation;
  const citationsValid = e.citations.every(
    (c) => allowed.has(c.rule_id) && planRuleEntry(c.rule_id) !== null,
  );
  const sourcesFaithful = res.sources.every((s) => {
    const entry = PLAN_RULE_CATALOGUE[s.rule_id]!;
    const expected =
      entry.source_from === 'catalogue'
        ? entry.source
        : entry.source_from === 'finding'
          ? (findings.find((f) => f.rule_id === s.rule_id)?.source ?? null)
          : null;
    return s.source === expected;
  });
  return {
    id,
    path,
    citationsValid,
    sourcesFaithful,
    untraced: untracedNumbers(e.text, inputs),
    advice: adviceIn(e.text),
  };
}

for (const NAME of SETS) {
  const SET = load(NAME);
  const cases = SET.cases;
  /** Hook refusal kinds per planted case. */
  const kinds = new Map<string, string[]>();
  const scored: Scored[] = [];
  const planted: { id: string; refused: boolean; kindMatched: boolean; shownTemplate: boolean }[] =
    [];

  describe(`${NAME} (DS-046)`, () => {
    it('the set: its rule ids twice each (the latest: every catalogue check id), at least 10 layouts and 20 planted outputs', () => {
      const findings = cases.filter((c): c is FindingCase => c.kind === 'finding');
      const per = new Map<string, number>();
      for (const c of findings) per.set(c.finding.rule_id, (per.get(c.finding.rule_id) ?? 0) + 1);
      const checkIds =
        NAME === LATEST
          ? PLAN_RULE_IDS.filter((id) => PLAN_RULE_CATALOGUE[id]!.kind === 'check')
          : [...per.keys()];
      if (NAME === 'plan-explain-v1') expect(per.size).toBe(34);
      for (const id of checkIds) expect(per.get(id) ?? 0, id).toBeGreaterThanOrEqual(2);
      expect(cases.length).toBeGreaterThanOrEqual(60);
      expect(cases.filter((c) => c.kind === 'variant').length).toBeGreaterThanOrEqual(10);
      expect(cases.filter((c) => c.kind === 'planted').length).toBeGreaterThanOrEqual(20);
    });

    it('every finding the checker raises on the DS-043 plan fixtures has a catalogue entry', () => {
      for (const name of PLAN_FIXTURE_NAMES)
        for (const f of validatePlan(planFixture(name)))
          expect(planRuleEntry(f.rule_id), `${name} ${f.rule_id}`).not.toBeNull();
    });

    it('finding cases: template and fake paths cite only the finding id, sources from the catalogue, numbers traced', async () => {
      for (const c of cases.filter((x): x is FindingCase => x.kind === 'finding')) {
        const template = explainFinding(c.finding, c.names);
        expect(
          template.citations.map((x) => x.rule_id),
          c.id,
        ).toEqual(c.expect.citations);
        const inputs = explanationInputs(template, [c.finding.message, c.finding.source]);
        const allowed = new Set(c.expect.citations);
        const off = await planExplainTurn({ template, findings: [c.finding], call: null });
        expect(off.explanation.reader).toBe('rules');
        scored.push(score(c.id, 'template', off, allowed, [c.finding], inputs));
        const on = await planExplainTurn({
          template,
          findings: [c.finding],
          extraInputs: [c.finding.message, c.finding.source],
          call: callWith(null),
        });
        expect(on.outcome, c.id).toEqual({ reader: 'model', refusal: null });
        scored.push(score(c.id, 'fake', on, allowed, [c.finding], inputs));
      }
    });

    it('variant cases: generated again, explained from their own reasons, citing only their own ids', async () => {
      for (const c of cases.filter((x): x is VariantCase => x.kind === 'variant')) {
        const res = generatePlans(c.brief);
        expect(res.ok, c.id).toBe(true);
        if (!res.ok) continue;
        const v = res.variants[c.index];
        expect(v, c.id).toBeTruthy();
        if (!v) continue;
        const findings = validatePlan(v.scene);
        const template = explainVariant({ ...v, findings }, c.brief);
        const extra = [v.title, v.description, String(findings.length)];
        const inputs = explanationInputs(template, extra);
        const allowed = new Set([
          'PL-GEN-ROOMS',
          'PL-GEN-SCORE',
          ...findings.map((f) => f.rule_id),
        ]);
        const off = await planExplainTurn({ template, findings, call: null });
        scored.push(score(c.id, 'template', off, allowed, findings, inputs));
        const on = await planExplainTurn({
          template,
          findings,
          extraInputs: extra,
          call: callWith(null),
        });
        expect(on.outcome.reader, c.id).toBe('model');
        scored.push(score(c.id, 'fake', on, allowed, findings, inputs));
      }
    });

    it('planted cases: every bad output is refused with its kind and the template is shown', async () => {
      for (const c of cases.filter((x): x is PlantedCase => x.kind === 'planted')) {
        const template = explainFinding(c.finding, c.names);
        const res = await planExplainTurn({
          template,
          findings: [c.finding],
          extraInputs: [c.finding.message, c.finding.source],
          call: async (userText, opts) => {
            const r = await callWith(c.planted)(userText, opts);
            if (!r.ok)
              kinds.set(
                c.id,
                r.issues.map((i) => i.rule),
              );
            return r;
          },
        });
        const hookKinds = kinds.get(c.id) ?? [];
        const refusal = res.outcome.reader === 'rules' ? res.outcome.refusal : null;
        planted.push({
          id: c.id,
          refused: res.outcome.reader === 'rules' && res.fallback_reason === 'model_refused',
          kindMatched: hookKinds.includes(c.expect.blocked) || refusal === c.expect.blocked,
          shownTemplate: res.explanation.text === template.text,
        });
      }
      expect(planted.filter((p) => !p.refused)).toEqual([]);
      expect(planted.filter((p) => !p.kindMatched)).toEqual([]);
      expect(planted.filter((p) => !p.shownTemplate)).toEqual([]);
    });

    it('meets the targets', () => {
      const n = scored.length;
      const summary = {
        set: SET.set,
        explanations: n,
        by_path: {
          template: scored.filter((s) => s.path === 'template').length,
          fake: scored.filter((s) => s.path === 'fake').length,
        },
        citation_validity: scored.filter((s) => s.citationsValid).length / n,
        source_fidelity: scored.filter((s) => s.sourcesFaithful).length / n,
        unsourced_number_rate: scored.filter((s) => s.untraced.length).length / n,
        advice_in_accepted: scored.filter((s) => s.advice.length).length,
        planted: planted.length,
        planted_blocked_rate: planted.filter((p) => p.refused).length / planted.length,
        planted_kind_matched: planted.filter((p) => p.kindMatched).length,
        cost_paise: 0,
      };
      if (process.env.PLAN_EXPLAIN_EVAL_OUT)
        writeFileSync(
          `${process.env.PLAN_EXPLAIN_EVAL_OUT}.${NAME}.json`,
          `${JSON.stringify(summary, null, 2)}\n`,
        );
      expect(scored.filter((s) => !s.citationsValid).map((s) => `${s.id}/${s.path}`)).toEqual([]);
      expect(scored.filter((s) => !s.sourcesFaithful).map((s) => `${s.id}/${s.path}`)).toEqual([]);
      expect(
        scored
          .filter((s) => s.untraced.length)
          .map((s) => `${s.id}/${s.path}: ${s.untraced.join(' ')}`),
      ).toEqual([]);
      expect(summary.advice_in_accepted).toBe(0);
      expect(summary.citation_validity).toBe(SET.targets.citation_validity);
      expect(summary.source_fidelity).toBe(SET.targets.source_fidelity);
      expect(summary.unsourced_number_rate).toBe(SET.targets.unsourced_number_rate);
      expect(summary.planted_blocked_rate).toBe(SET.targets.planted_blocked_rate);
    });
  });
}
