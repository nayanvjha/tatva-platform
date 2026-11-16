import { fakePlanBriefDraft, fakePlanEditStep } from '@tatva/ai';
import { InterpretResult, PlanInterpretResponse, type PlanScene } from '@tatva/contracts';
import { buildDesignContext, emptyRequirements, interpretEdit } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  briefDraftToResult,
  editStepToResult,
  interpretEditUserText,
  planInterpretRules,
} from '../src/modules/plans/plan-interpret';
import { planFixture } from './ai/plan-eval/plans';

/**
 * BF-110 contract parity (section 15): on a fixed list of phrases the fake adapter in
 * `packages/ai/src/fake-plan.ts` already answers, the browser's rule-based readers and the fake
 * model path (fake output, then the route's pure conversion) both give a valid `InterpretResult`
 * of the same `kind`, with `reader` set (`rule` locally, `model` from the fake path). Every phrase
 * was checked against the fake by hand: the brief fake reads "N BHK", a plot "W x D unit",
 * "<side>-facing", flat or house words, "open kitchen", "pooja room", "study", "vastu" and a band;
 * the edit fake reads "make <room> <n> <unit> wider", "swap <a> and <b>", "wall height",
 * "use <finish> floors", three furniture phrases and "entrance faces <side>". For any other
 * sentence only the shapes are compared, never the kind.
 *
 * The local brief reader is the server's rule path for `brief` (`readRequirementsByGrammar`, the
 * same patterns and patch rule the conversation's `ruleInterpretNow` uses); the local edit reader
 * is `interpretEdit` on the plan, as in the Simple workspace.
 */

const BRIEF_PHRASES = [
  '3 BHK',
  '2BHK flat',
  'A 3BHK flat',
  '4 BHK independent house',
  'we need a 2 bhk apartment',
  '1 BHK flat for my mother',
  '30 x 40 feet plot',
  '30 by 40 feet plot',
  'plot is 9 x 12 m',
  'east-facing plot',
  'north-facing house',
  'a 3 BHK villa',
  'a bungalow with 4 bhk',
  'open kitchen',
  'I want an open kitchen',
  'pooja room please',
  'add a pooja room and a study',
  '2 BHK with a study',
  'vastu compliant 3 BHK',
  '3BHK, 30 by 40 feet, east facing, pooja room',
  'A 3BHK flat, 30 by 40 feet, east facing, open kitchen',
  'पूर्व मुखी फ्लैट',
] as const;

const EDIT_PHRASES = [
  'make bedroom 2 1 ft wider',
  'make bedroom 2 2 ft wider',
  'make the kitchen 1 ft longer',
  'make living 2 ft bigger',
  'make bedroom 1 300 mm narrower',
  'swap bedroom 1 and bedroom 2',
  'add a single bed to bedroom 2',
  'use marble floors',
  'use oak floors',
  'add a double bed in bedroom 2',
  'add a wardrobe to bedroom 1',
  'furnish the living',
  'the entrance faces east',
] as const;

const OTHER_SENTENCES = [
  'something completely different',
  'what is the weather today',
  'make it nicer',
  '',
].filter(Boolean);

const plan: PlanScene = planFixture('apt_2bhk');
const context = buildDesignContext({
  project_id: null,
  requirements: null,
  locks: [],
  plan,
});

const localBrief = (text: string) =>
  planInterpretRules({
    text,
    purpose: 'brief',
    context: { ...context, requirements: emptyRequirements() },
  });
const fakeBrief = (text: string) =>
  briefDraftToResult(fakePlanBriefDraft(text), text, emptyRequirements());
const localEdit = (text: string) =>
  interpretEdit(text, {
    plan,
    units: plan.display_units === 'metric' ? 'metric' : 'imperial',
    furniture: true,
  });
const fakeEdit = (text: string) =>
  editStepToResult(fakePlanEditStep(interpretEditUserText(context, text)));

const valid = (r: InterpretResult) => {
  expect(InterpretResult.safeParse(r).success, JSON.stringify(r)).toBe(true);
  expect(
    PlanInterpretResponse.safeParse({
      result: r,
      reader: r.reader,
      ...(r.reader === 'rule' ? { fallback: 'switch_off' } : {}),
    }).success,
  ).toBe(true);
};

describe('BF-110 parity: rule-based reader and fake model path', () => {
  it(`keeps at least 30 fixed phrases (${BRIEF_PHRASES.length + EDIT_PHRASES.length})`, () => {
    expect(BRIEF_PHRASES.length + EDIT_PHRASES.length).toBeGreaterThanOrEqual(30);
  });

  it.each(BRIEF_PHRASES)('brief "%s": same kind, both valid', (text) => {
    const local = localBrief(text);
    const remote = fakeBrief(text);
    valid(local);
    valid(remote);
    expect(local.reader).toBe('rule');
    expect(remote.reader).toBe('model');
    expect(remote.kind).toBe(local.kind);
  });

  it.each(EDIT_PHRASES)('edit "%s": same kind, both valid', (text) => {
    const local = localEdit(text);
    const remote = fakeEdit(text);
    valid(local);
    valid(remote);
    expect(local.reader).toBe('rule');
    expect(remote.reader).toBe('model');
    expect(remote.kind).toBe(local.kind);
  });

  it.each(OTHER_SENTENCES)('other sentence "%s": both parse, kind not compared', (text) => {
    for (const r of [localBrief(text), fakeBrief(text), localEdit(text), fakeEdit(text)]) valid(r);
  });
});
