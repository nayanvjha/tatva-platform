import type { HomeRequirements, RequirementField } from '@tatva/contracts';
import {
  applyRequirementPatch,
  PLANNED_QUESTION_TEXT,
  readRequirementsByGrammar,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  applyNotSure,
  emptyFlow,
  type FlowState,
  mergePending,
  nextStep,
  QUESTION_CAP,
  RequirementFlowDraft,
  withDefaults,
} from './requirement-flow';
import { linesFromText, linesToText, understandingLines } from './understanding';

/** BF-021 (D-BF-0210, D-BF-0212): the requirement flow, pure. */

function start(sentence: string): FlowState {
  const r = readRequirementsByGrammar(sentence);
  return {
    requirements: withDefaults(r.requirements),
    asked: [],
    notSure: [],
    pending: r.pending,
    questionsAsked: 0,
  };
}

/**
 * BF-121: after the essential questions the optional city question comes (asked once); `city`
 * here means that question is next, and the flow is otherwise ready.
 */
function afterEssentials(s: FlowState): string {
  const st = nextStep(s);
  if (st.kind === 'question' && st.question.field === 'city') {
    expect(st.question.optional).toBe(true);
    expect(nextStep({ ...s, asked: [...s.asked, 'city'] }).kind).toBe('ready');
    return 'city';
  }
  return st.kind;
}

/** Answers the question `nextStep` asks with the option whose label is `label`. */
function answer(s: FlowState, label: string): FlowState {
  const step = nextStep(s);
  if (step.kind !== 'question') throw new Error(`No question, got ${step.kind}`);
  const option = step.question.options.find((o) => o.label === label);
  if (!option) throw new Error(`No option ${label}`);
  const { requirements, dropped } = applyRequirementPatch(
    s.requirements,
    option.patch!,
    'answered',
  );
  expect(dropped).toEqual([]);
  return {
    ...s,
    requirements: withDefaults(requirements),
    asked: [...s.asked, step.question.field],
    pending: s.pending.filter((f) => f !== step.question.field),
    questionsAsked: s.questionsAsked + 1,
  };
}

const field = (s: FlowState): RequirementField | null => {
  const step = nextStep(s);
  return step.kind === 'question' ? step.question.field : null;
};

describe('order (04 section 1)', () => {
  it('asks plot, floors, bedrooms, parking when pending, then facing', () => {
    let s = start('A house with parking, as per vastu');
    expect(field(s)).toBe('plot');
    s = answer(s, '30 x 40 ft');
    expect(field(s)).toBe('floors');
    s = answer(s, 'One floor');
    expect(field(s)).toBe('bedrooms');
    s = answer(s, '3 bedrooms');
    expect(field(s)).toBe('parking_cars');
    s = answer(s, 'One car');
    // The cap is reached before facing in this sentence, which needs five answers.
    expect(s.questionsAsked).toBe(QUESTION_CAP);
    expect(nextStep(s).kind).toBe('cap_reached');
  });

  it('asks facing after the others when Vastu is wanted', () => {
    let s = start('3BHK house on a 30 by 40 feet plot as per vastu');
    expect(field(s)).toBe('floors');
    s = answer(s, 'Two floors (ground and first)');
    expect(field(s)).toBe('facing');
    s = answer(s, 'East');
    expect(s.requirements.facing).toBe('east');
    // BF-193: north comes after the facing, then the optional city question (BF-121).
    expect(field(s)).toBe('north');
    s = answer(s, 'Use my front direction');
    expect(s.requirements.north).toEqual({ bearing_deg: 270, source: 'same_as_facing_assumed' });
    expect(afterEssentials(s)).toBe('city');
  });

  it('a bare "parking" asks how many cars, never one car assumed', () => {
    let s = start('A 3BHK house on a 30 by 40 feet plot, one floor, with parking');
    expect(s.pending).toEqual(['parking_cars']);
    expect(s.requirements.parking_cars).toBeNull();
    const step = nextStep(s);
    expect(step.kind === 'question' && step.question.text).toBe(
      'How many cars should the parking fit?',
    );
    s = answer(s, 'Two cars');
    expect(s.requirements.parking_cars).toBe(2);
    expect(s.requirements.sources.parking_cars).toEqual({ kind: 'answered', quote: 'Two cars' });
  });

  it('script 1 (no plot in the words) asks the plot question first', () => {
    const s = start('I want a beautiful 3BHK house for my family');
    const step = nextStep(s);
    expect(step.kind).toBe('question');
    if (step.kind !== 'question') return;
    expect(step.question.field).toBe('plot');
    expect(step.question.text).toBe(PLANNED_QUESTION_TEXT.plot);
    expect(step.question.blocking).toBe(true);
  });

  it('a flat skips the floors question', () => {
    let s = start('A 2BHK flat with an open kitchen');
    expect(field(s)).toBe('plot');
    s = answer(s, '20 x 30 ft');
    // BF-193: the Vastu question is the one left.
    expect(field(s)).toBe('vastu_mode');
    s = answer(s, 'No, design based on my other preferences');
    expect(nextStep(s).kind).toBe('ready');
    expect(s.asked).not.toContain('floors');
    expect(s.requirements.floors).toEqual({ count: 1, layout: 'single' });
    expect(s.requirements.sources.floors).toEqual({ kind: 'assumed', quote: null });
  });

  it('asks facing only with Vastu or a light wish', () => {
    const plain = start('A 3BHK house on a 30 by 40 feet plot, one floor');
    expect(field(plain)).toBe('vastu_mode');
    const off = start('A 3BHK house on a 30 by 40 feet plot, one floor, no vastu');
    expect(afterEssentials(off)).toBe('city');
    const light = start(
      'A 3BHK house on a 30 by 40 feet plot, one floor. I want lots of morning sunlight',
    );
    expect(field(light)).toBe('vastu_mode');
    expect(field(answer(light, 'No, design based on my other preferences'))).toBe('facing');
    const practical = start(
      'A 3BHK house on a 30 by 40 feet plot, one floor, vastu where possible',
    );
    expect(practical.requirements.vastu_mode).toBe('practical');
    expect(field(practical)).toBe('facing');
  });
});

describe('cap, blocked and ready', () => {
  it('stops at four questions', () => {
    let s = start('A house with parking. I want lots of morning sunlight');
    for (const label of ['30 x 40 ft', 'One floor', '2 bedrooms', 'One car']) s = answer(s, label);
    expect(s.questionsAsked).toBe(4);
    expect(s.requirements.facing).toBeNull();
    expect(nextStep(s)).toEqual({ kind: 'cap_reached' });
  });

  it('is blocked on the plot after "I\'m not sure", whatever else is known', () => {
    const s = start('A 3BHK house');
    const blocked = {
      ...s,
      asked: ['plot' as const],
      notSure: ['plot' as const],
      questionsAsked: 1,
    };
    expect(nextStep(blocked)).toEqual({ kind: 'blocked', reason: 'plot' });
    // The plot given later in words unblocks it, and the next question follows.
    const said = readRequirementsByGrammar('30 by 40 feet', blocked.requirements).requirements;
    expect(field({ ...blocked, requirements: withDefaults(said) })).toBe('floors');
  });

  it('is blocked, not ready, when the plot is still unknown at the cap', () => {
    const s = start('A 3BHK house');
    expect(nextStep({ ...s, asked: ['plot'], questionsAsked: 4 })).toEqual({
      kind: 'blocked',
      reason: 'plot',
    });
  });

  it('is ready when nothing essential is missing', () => {
    const s = start('A 3BHK house on a 30 by 40 feet plot, G+1, no vastu');
    expect(afterEssentials(s)).toBe('city');
    // BF-121: a city in the words means the city question is not asked.
    const said = start('A 3BHK house in Pune on a 30 by 40 feet plot, G+1, no vastu');
    expect(said.requirements.city).toBe('Pune');
    expect(nextStep(said)).toEqual({ kind: 'ready' });
  });

  it('a new sentence filling an asked field does not ask it again', () => {
    let s = start('A 3BHK house');
    expect(field(s)).toBe('plot');
    s = { ...s, asked: ['plot'], questionsAsked: 1 };
    const next = readRequirementsByGrammar('30 by 40 feet, two floors, no vastu', s.requirements);
    s = { ...s, requirements: withDefaults(next.requirements) };
    expect(s.requirements.sources.plot?.kind).toBe('said');
    expect(afterEssentials(s)).toBe('city');
    expect(s.asked.filter((f) => f === 'plot')).toHaveLength(1);
  });
});

describe('BF-193 Vastu and north in the budget (D-BF-1930)', () => {
  it('counts the Vastu, facing and north questions against the four-question cap', () => {
    let s = start('A house');
    for (const label of ['30 x 40 ft', 'One floor', '2 bedrooms']) s = answer(s, label);
    expect(field(s)).toBe('vastu_mode');
    s = answer(s, 'Yes, follow my Vastu preferences');
    expect(s.questionsAsked).toBe(QUESTION_CAP);
    // Facing and north are not asked as cards: the chip line takes them.
    expect(nextStep(s)).toEqual({ kind: 'cap_reached' });
  });

  it('with the essentials given: Vastu, then facing, then north (three questions)', () => {
    let s = start('A 3BHK house on a 30 by 40 feet plot, G+1');
    expect(field(s)).toBe('vastu_mode');
    s = answer(s, 'Consider Vastu where practical');
    expect(field(s)).toBe('facing');
    s = answer(s, 'South');
    expect(field(s)).toBe('north');
    expect(s.questionsAsked).toBe(2);
  });
});

describe('defaults (D-BF-0212)', () => {
  const base = (s: string): HomeRequirements => readRequirementsByGrammar(s).requirements;

  it('assumes a closed kitchen, bathrooms as bedrooms and units; never budget or Vastu', () => {
    const r = withDefaults(base('A 3BHK house'));
    expect(r.kitchen).toBe('closed');
    expect(r.sources.kitchen).toEqual({ kind: 'assumed', quote: null });
    expect(r.bathrooms).toBe(3);
    expect(r.sources.bathrooms?.kind).toBe('assumed');
    expect(r.units).toBe('imperial');
    expect(r.sources.units?.kind).toBe('assumed');
    expect(r.budget).toBe('unknown');
    expect(r.sources.budget).toBeUndefined();
    expect(r.vastu_mode).toBe('unknown');
    expect(r.sources.vastu_mode).toBeUndefined();
    expect(r.plot).toBeNull();
    expect(r.facing).toBeNull();
  });

  it('never replaces what the person said, and follows the bedrooms when they change', () => {
    const r = withDefaults(base('A 4BHK house with 2 bathrooms and an open kitchen'));
    expect(r.kitchen).toBe('open');
    expect(r.sources.kitchen?.kind).toBe('said');
    expect(r.bathrooms).toBe(2);
    expect(r.sources.bathrooms?.kind).toBe('said');
    const two = withDefaults(base('A 2BHK house'));
    const four = withDefaults(
      applyRequirementPatch(
        two,
        { bedrooms: 4, quotes: [{ field: 'bedrooms', quote: '4 bedrooms' }] },
        'answered',
      ).requirements,
    );
    expect(four.bathrooms).toBe(4);
  });

  it('takes the units from the words', () => {
    const r = withDefaults(base('A 2BHK house on a 12 by 15 m plot'));
    expect(r.units).toBe('metric');
    expect(r.sources.units?.kind).toBe('said');
  });

  it('"I\'m not sure" to floors is one floor and to bedrooms two, both assumed; parking and facing stay unknown', () => {
    const r = withDefaults(base('A house on a 30 by 40 feet plot'));
    const floors = applyNotSure(r, 'floors');
    expect(floors.floors).toEqual({ count: 1, layout: 'single' });
    expect(floors.sources.floors).toEqual({ kind: 'assumed', quote: null });
    const beds = applyNotSure(r, 'bedrooms');
    expect(beds.bedrooms).toBe(2);
    expect(beds.bathrooms).toBe(2);
    expect(applyNotSure(r, 'parking_cars')).toBe(r);
    expect(applyNotSure(r, 'facing')).toBe(r);
    expect(applyNotSure(r, 'plot')).toBe(r);
  });

  it('keeps only pending fields that still have no value', () => {
    const r = withDefaults(base('A 3BHK house'));
    expect(mergePending(['parking_cars'], ['attached_baths'], r)).toEqual([
      'parking_cars',
      'attached_baths',
    ]);
    const parked = { ...r, parking_cars: 1 as const };
    expect(mergePending(['parking_cars'], [], parked)).toEqual([]);
  });
});

describe('the understanding card lines', () => {
  it("one line per field with its badge, sizes in the person's units", () => {
    const r = withDefaults(
      base2(
        'A two-floor house on a 30 by 40 feet plot, east facing, G+1, 3BHK, parking for one car',
      ),
    );
    const lines = understandingLines(r);
    const by = (f: RequirementField) => lines.find((l) => l.field === f)!;
    expect(by('plot')).toMatchObject({
      text: 'Plot: 30 ft x 40 ft',
      badge: 'said',
      quote: '30 by 40 feet',
    });
    expect(by('bedrooms')).toMatchObject({ text: 'Bedrooms: 3', badge: 'said' });
    expect(by('floors')).toMatchObject({ text: 'Floors: two (ground and first)', badge: 'said' });
    expect(by('parking_cars')).toMatchObject({ text: 'Parking: one car', badge: 'said' });
    expect(by('facing')).toMatchObject({ text: 'Front faces: east', badge: 'said' });
    expect(by('kitchen')).toMatchObject({ text: 'Kitchen: closed', badge: 'assumed', quote: null });
    expect(by('budget')).toMatchObject({ text: 'Budget', badge: 'unknown' });
    expect(by('vastu_mode')).toMatchObject({ text: 'Vastu', badge: 'unknown' });
  });

  it('round-trips through the turn text', () => {
    const lines = understandingLines(withDefaults(base2('A 3BHK house on a 9 by 12 m plot')));
    expect(lines.find((l) => l.field === 'plot')!.text).toBe('Plot: 9.0 m x 12.0 m');
    const back = linesFromText(linesToText(lines));
    expect(back).toEqual(lines.map(({ text, badge, quote }) => ({ text, badge, quote })));
    expect(linesFromText('3 bedrooms\nA house')).toBeNull();
  });
});

function base2(s: string): HomeRequirements {
  return readRequirementsByGrammar(s).requirements;
}

describe('the flow kept with the draft', () => {
  it('is parsed with the contracts', () => {
    expect(RequirementFlowDraft.safeParse(emptyFlow()).success).toBe(true);
    expect(RequirementFlowDraft.safeParse({ ...emptyFlow(), asked: ['not_a_field'] }).success).toBe(
      false,
    );
    expect(RequirementFlowDraft.safeParse({ ...emptyFlow(), questionsAsked: 5 }).success).toBe(
      false,
    );
    expect(RequirementFlowDraft.safeParse({ ...emptyFlow(), extra: 1 }).success).toBe(false);
  });
});
