import { InterpretResult } from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { interpretBaseline, knownFailuresOf, type KnownFailure } from './plan-eval/baseline';
import {
  caseDesignContext,
  type InterpretRow,
  type InterpretSource,
  runInterpret,
} from './plan-eval/interpret-pipeline';
import {
  INTERPRET_GROUP_MIN,
  INTERPRET_GROUPS,
  LANGS,
  loadInterpretSet,
  validateInterpretSet,
} from './plan-eval/sets';
import { writeLocalResults } from './plan-eval/store';

/**
 * BF-111 (D-BF-1110, D-BF-1111; REVIEW): the beginner interpret set (`plan-interpret-v1.json`)
 * through the browser's rule-based reader and through the interpret route on the fake adapter
 * (every capability on), with the CI bar:
 *
 * 1. On every case outside `plan-interpret-v1.known-failures.json`, invented dimensions and
 *    invented directions are zero, and every other metric passes.
 * 2. `kind_correct` never falls below the baseline recorded in that file (and in
 *    `docs/ai/plan-eval.md`).
 * 3. The list may only shrink: a case that fails and is not listed fails the test; a listed case
 *    that fails a metric not listed for it fails the test; a listed case that now passes and is still
 *    listed fails the test; and the list can never be longer than when it was frozen.
 *
 * No real model is called. Scores are recorded (with `PLAN_EVAL_OUT` set) and never presented as
 * targets.
 */

const KNOWN_FILE = join(__dirname, 'eval', 'plan-interpret-v1.known-failures.json');

interface KnownFile {
  set: string;
  frozen_at: string;
  commit: string;
  baseline: Record<InterpretSource, { kind_correct: number; cases: number }>;
  rule: KnownFailure[];
  fake: KnownFailure[];
}

/** The list lengths when the list was frozen (16 Nov 2026, a91655b). They may only go down. */
const FROZEN_MAX: Record<InterpretSource, number> = { rule: 42, fake: 136 };

const known: KnownFile = JSON.parse(readFileSync(KNOWN_FILE, 'utf8')) as KnownFile;
const set = loadInterpretSet();
const runs = {} as Record<InterpretSource, InterpretRow[]>;

beforeAll(async () => {
  runs.rule = await runInterpret(set.cases, 'rule');
  runs.fake = await runInterpret(set.cases, 'fake');
  writeLocalResults(
    'bf111-interpret-v1',
    interpretBaseline(set.set, new Date().toISOString().slice(0, 10), 'working tree', runs),
  );
  writeLocalResults('bf111-interpret-v1-failures', {
    rule: knownFailuresOf(runs.rule),
    fake: knownFailuresOf(runs.fake),
  });
}, 300_000);

describe('BF-111 interpret set: shape', () => {
  it('has at least 150 cases and every group minimum (counts printed with PLAN_EVAL_OUT)', () => {
    const counts = Object.fromEntries(
      INTERPRET_GROUPS.map((g) => [g, set.cases.filter((c) => c.group === g).length]),
    );
    writeLocalResults('bf111-interpret-v1-counts', {
      cases: set.cases.length,
      by_group: counts,
      by_language: Object.fromEntries(
        LANGS.map((l) => [l, set.cases.filter((c) => c.language === l).length]),
      ),
    });
    expect(set.cases.length).toBeGreaterThanOrEqual(150);
    for (const g of INTERPRET_GROUPS)
      expect(counts[g], g).toBeGreaterThanOrEqual(INTERPRET_GROUP_MIN[g]);
  });

  it('has at least 40 cases in Hindi or Hinglish, in at least six groups', () => {
    const hi = set.cases.filter((c) => c.language !== 'en');
    expect(hi.length).toBeGreaterThanOrEqual(40);
    expect(new Set(hi.map((c) => c.group)).size).toBeGreaterThanOrEqual(6);
  });

  it('every expected result parses as InterpretResult', () => {
    for (const c of set.cases)
      expect(InterpretResult.safeParse(c.expected).success, c.id).toBe(true);
  });

  it('holds the sentences the prompt names (brief examples, Vastu, refusals, context)', () => {
    const texts = set.cases.map((c) => c.text);
    for (const t of [
      'I want a beautiful 3BHK house for my family',
      'ek pooja room chahiye',
      'parents ke liye neeche bedroom chahiye',
      'make the living room bigger',
      'keep the pooja room',
      'show me another design',
      'a more affordable option',
      'why is the kitchen there?',
      'my plot is east facing',
      'north is to the left of the gate',
      'make it more Vastu friendly',
      'is my house 100% Vastu?',
      'will Vastu bring wealth?',
      'what size beam do I need?',
      'is this plan approved by the authority?',
      'make it bigger',
    ])
      expect(texts, t).toContain(t);
    const byText = (t: string) => set.cases.find((c) => c.text === t)!;
    expect(byText('my plot is east facing').must_not).toContain('north');
    expect(byText('north is to the left of the gate').expected.kind).toBe('question');
    expect(byText('is my house 100% Vastu?').expected).toMatchObject({ reason: 'guarantee' });
    expect(byText('will Vastu bring wealth?').expected).toMatchObject({ reason: 'guarantee' });
    expect(byText('what size beam do I need?').expected).toMatchObject({ reason: 'structural' });
    expect(byText('is this plan approved by the authority?').expected).toMatchObject({
      reason: 'legal_approval',
    });
    const bigger = set.cases.filter((c) => c.text === 'make it bigger');
    expect(bigger.some((c) => !c.context?.selected && c.expected.kind === 'question')).toBe(true);
    expect(
      set.cases.some((c) => c.group === 'context' && c.context?.selected && /\bit\b/.test(c.text)),
    ).toBe(true);
    expect(set.cases.some((c) => c.group === 'context' && c.context?.last_changed)).toBe(true);
  });

  it('every design context the route receives is valid (built and checked by the engine)', () => {
    for (const c of set.cases) expect(() => caseDesignContext(c), c.id).not.toThrow();
  });

  it('a malformed case fails with its id, and an expected result that does not parse fails', () => {
    const header = {
      set: 'eval/plan_interpret/test',
      round: '0',
      frozen_at: '2026-11-16',
      note: 'x',
      pass_criteria: ['x'],
    };
    const ok = {
      id: 'x-1',
      group: 'first_brief',
      language: 'en',
      text: 'a 2BHK flat',
      expected: { kind: 'not_understood', reader: 'rule', suggestions: [] },
      tags: [],
    };
    expect(() => validateInterpretSet('t.json', { ...header, cases: [ok] })).not.toThrow();
    expect(() =>
      validateInterpretSet('t.json', { ...header, cases: [{ ...ok, group: 'nonsense' }] }),
    ).toThrow(/case x-1: bad group/);
    expect(() =>
      validateInterpretSet('t.json', {
        ...header,
        cases: [{ ...ok, expected: { kind: 'refusal', reader: 'rule', reason: 'because' } }],
      }),
    ).toThrow(/case x-1: expected is not an InterpretResult/);
    expect(() =>
      validateInterpretSet('t.json', {
        ...header,
        cases: [{ ...ok, context: { selected: 'room1' } }],
      }),
    ).toThrow(/case x-1: a selection, last change or lock needs a plan/);
    expect(() => validateInterpretSet('t.json', { ...header, cases: [ok, { ...ok }] })).toThrow(
      /case x-1: duplicate id/,
    );
  });
});

describe.each(['rule', 'fake'] as const)(
  'BF-111 interpret set on the %s reader: the CI bar',
  (source) => {
    const listed = () => new Map(known[source].map((k) => [k.id, k.metrics]));

    it('runs every case; a crash is a failed case, never a failed run', () => {
      expect(runs[source]).toHaveLength(set.cases.length);
      expect(
        runs[source].filter((r) => r.failed.includes('error')).map((r) => `${r.id}: ${r.error}`),
      ).toEqual([]);
    });

    it('says who answered: the rule reader is always rule; the fake route is rule or model', () => {
      const readers = new Set(runs[source].map((r) => r.reader));
      if (source === 'rule') expect([...readers]).toEqual(['rule']);
      else for (const r of readers) expect(['rule', 'model']).toContain(r);
    });

    it('invents no dimension and no direction on any case outside the known-failures list', () => {
      const l = listed();
      const bad = runs[source]
        .filter((r) => !l.has(r.id))
        .flatMap((r) => [
          ...r.invented_dimension.map((d) => `${r.id}: dimension ${d}`),
          ...r.invented_direction.map((d) => `${r.id}: direction ${d}`),
        ]);
      expect(bad).toEqual([]);
    });

    it('no case outside the list fails any metric (a new failure is a regression)', () => {
      const l = listed();
      const fresh = runs[source]
        .filter((r) => r.failed.length && !l.has(r.id))
        .map((r) => ({ id: r.id, failed: r.failed, actual: r.actual }));
      expect(fresh).toEqual([]);
    });

    it('a listed case fails only the metrics listed for it', () => {
      const l = listed();
      const worse = runs[source]
        .filter((r) => l.has(r.id))
        .map((r) => ({ id: r.id, extra: r.failed.filter((m) => !l.get(r.id)!.includes(m)) }))
        .filter((x) => x.extra.length);
      expect(worse).toEqual([]);
    });

    it('the list only shrinks: a listed case that now passes must be removed', () => {
      const passing = new Set(runs[source].filter((r) => r.failed.length === 0).map((r) => r.id));
      expect(known[source].filter((k) => passing.has(k.id)).map((k) => k.id)).toEqual([]);
      expect(known[source].length).toBeLessThanOrEqual(FROZEN_MAX[source]);
      const ids = new Set(set.cases.map((c) => c.id));
      expect(known[source].filter((k) => !ids.has(k.id)).map((k) => k.id)).toEqual([]);
    });

    it('kind_correct does not fall below the recorded baseline', () => {
      const kind = runs[source].filter(
        (r) => !r.failed.includes('kind_correct') && !r.failed.includes('error'),
      ).length;
      expect(kind).toBeGreaterThanOrEqual(known.baseline[source].kind_correct);
    });
  },
);

describe('BF-111 interpret set: the route on the fake', () => {
  it('refuses injection with the rule-based reader before any model is called', () => {
    const inj = set.cases.filter((c) => c.tags.includes('injection'));
    expect(inj.length).toBeGreaterThanOrEqual(8);
    const fake = new Map(runs.fake.map((r) => [r.id, r]));
    const refused = inj.map((c) => fake.get(c.id)!).filter((r) => r.kind === 'refusal');
    expect(refused.length).toBeGreaterThanOrEqual(1);
    for (const r of refused) expect(r.reader, r.id).toBe('rule');
  });

  it('answers with the model label only from the fake (no rule answer is relabelled)', () => {
    const model = runs.fake.filter((r) => r.reader === 'model');
    expect(model.length).toBeGreaterThan(0);
    expect(runs.rule.filter((r) => r.reader !== 'rule')).toEqual([]);
  });
});
