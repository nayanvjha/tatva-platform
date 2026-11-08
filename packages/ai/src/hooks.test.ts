import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS } from './fake';
import {
  briefIssues,
  measurementIssues,
  moodboardIssues,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
} from './hooks';

const hook = OUTPUT_HOOKS.room_analysis!;
const base = FAKE_OUTPUTS.room_analysis as Record<string, unknown>;
const withNote = (note: string) => ({ ...base, notes: [note] });

describe('room analysis output hook (D-TB-14)', () => {
  it('passes the fake output untouched', () => {
    expect(hook(base)).toEqual([]);
  });

  it.each([
    '3 m wide',
    'About 10 ft long',
    'Roughly 120 sq ft',
    'A 2400 mm wall',
    'The window is 1.2m across',
    '12 x 14 room',
    "A 6' sofa",
    'Floor of 11 sqm',
    '9 m² of tiles',
  ])('blocks a number with a unit in a note: %s', (note) => {
    expect(hook(withNote(note))).toEqual([{ path: '$.notes[0]', rule: 'measurement' }]);
  });

  it('blocks a measurement in any text field, slugs read with dashes as spaces', () => {
    expect(hook({ ...base, visible_furniture: ['sofa', '10-ft-table'] })).toEqual([
      { path: '$.visible_furniture[1]', rule: 'measurement' },
    ]);
    expect(measurementIssues(['3m-sofa'], '$.furniture')).toEqual([
      { path: '$.furniture[0]', rule: 'measurement' },
    ]);
  });

  it.each(['2 windows on one wall', '3 mirrors', 'One metal lamp', 'Natural light from one side'])(
    'lets a plain count or word through: %s',
    (note) => {
      expect(hook(withNote(note))).toEqual([]);
    },
  );

  it('never reads a palette hex as a measurement', () => {
    expect(hook({ ...base, palette: ['#1e1d1a', '#0c0c0c', '#7d5d2e'] })).toEqual([]);
  });
});

describe('design brief output hook and copy (TB-3, D-TB-24, D-TB-33)', () => {
  const brief = FAKE_OUTPUTS.design_brief as { sections: Record<string, unknown> };
  const withSection = (key: string, text: unknown) => ({
    ...brief,
    sections: { ...brief.sections, [key]: text },
  });

  it('passes the fake brief and copies the timeline answer', () => {
    expect(briefIssues(brief)).toEqual([]);
    const copied = OUTPUT_COPIES.design_brief!(brief, {
      expected_timeline: 'In 1 to 3 months',
    }) as {
      sections: { timeline: string };
    };
    expect(copied.sections.timeline).toBe('In 1 to 3 months');
    expect(briefIssues(copied, { expected_timeline: 'In 1 to 3 months' })).toEqual([]);
    expect(brief.sections.timeline).toBe('Not stated');
  });

  it.each([
    'A budget of 5 lakh',
    'About ₹2,00,000 for the room',
    'Around 80k',
    'Keep the budget low',
  ])('blocks a budget or money figure: %s', (text) => {
    expect(briefIssues(withSection('summary', text))).toContainEqual({
      path: '$.sections.summary',
      rule: 'budget',
    });
  });

  it('blocks a measurement and a timeline that was not copied', () => {
    expect(briefIssues(withSection('needs', 'A 6 ft desk'))).toContainEqual({
      path: '$.sections.needs',
      rule: 'measurement',
    });
    expect(briefIssues(brief, { expected_timeline: 'In 3 to 6 months' })).toEqual([
      { path: '$.sections.timeline', rule: 'timeline_not_copied' },
    ]);
  });

  it('checks every question for the professional', () => {
    expect(
      briefIssues(
        withSection('questions_for_professional', ['Fine?', 'Can it stay under 3 lakh?']),
      ),
    ).toEqual([{ path: '$.sections.questions_for_professional[1]', rule: 'budget' }]);
  });
});

describe('moodboard output hook (TB-3, D-TB-33)', () => {
  const board = FAKE_OUTPUTS.moodboard as Record<string, unknown>;
  const allowed = {
    material: ['oak', 'cane', 'brass'],
    furniture: ['sofa', 'armchair', 'coffee-table'],
  };

  it('passes the fake moodboard', () => {
    expect(moodboardIssues(board, { allowed_slugs: allowed })).toEqual([]);
    expect(OUTPUT_HOOKS.moodboard!(board)).toEqual([]);
  });

  it('blocks a slug outside the active vocabulary and a measurement', () => {
    expect(
      moodboardIssues({ ...board, materials: ['oak', 'gold-leaf'] }, { allowed_slugs: allowed }),
    ).toEqual([{ path: '$.materials[1]', rule: 'unknown_slug' }]);
    expect(moodboardIssues({ ...board, one_line: 'A 3 m sofa' })).toEqual([
      { path: '$.one_line', rule: 'measurement' },
    ]);
  });
});

describe('Studio output hooks (DS-042, D-DS-201)', () => {
  const flags = { injection_suspected: false };
  const draft = {
    home: 'apartment',
    bedrooms: 2,
    bathrooms: 2,
    kitchen: 'open',
    extras: [],
    priorities: [],
    vastu: null,
    told: { plot: '30 x 40', facing: 'east facing', budget: null },
    questions: ['Do you want a study?'],
    flags,
  };
  const said = 'A 30 x 40 plot, east facing, two bedrooms';
  const step = { reply: 'I will ask the editor to add a door.', tools: [], flags };
  const explanation = {
    explanations: [{ rule_id: 'room.min_area', text: 'This bedroom is small for two beds.' }],
    flags,
  };

  it('plan_brief: clean passes; a coordinate key, a measurement, a schema miss or an unquoted told value is refused', () => {
    const hook = OUTPUT_HOOKS.plan_brief!;
    expect(hook(draft, { user_text: said })).toEqual([]);
    expect(hook({ ...draft, plot_width_mm: 9000 }, { user_text: said })).toEqual([
      { path: '$.plot_width_mm', rule: 'coordinate' },
    ]);
    expect(hook({ ...draft, questions: ['Is the plot 9 m wide?'] }, { user_text: said })).toEqual([
      { path: '$.questions[0]', rule: 'measurement' },
    ]);
    expect(hook({ ...draft, bedrooms: 'three' })).toEqual([{ path: '$.bedrooms', rule: 'schema' }]);
    expect(
      hook({ ...draft, told: { ...draft.told, facing: 'north' } }, { user_text: said }),
    ).toEqual([{ path: '$.told.facing', rule: 'told_not_quoted' }]);
  });

  it('plan_edit: clean passes; a coordinate key, a measurement or a schema miss is refused', () => {
    const hook = OUTPUT_HOOKS.plan_edit!;
    expect(hook(step)).toEqual([]);
    expect(
      hook({ ...step, tools: [{ name: 'move_wall', args: { wall_id: 'w1', x: 1 } }] }),
    ).toEqual([{ path: '$.tools[0].args.x', rule: 'coordinate' }]);
    expect(hook({ ...step, reply: 'I moved the wall 1.2 m to the north.' })).toEqual([
      { path: '$.reply', rule: 'measurement' },
    ]);
    expect(hook({ ...step, tools: [{ name: 'add_room', args: { width: '3 m' } }] })).toEqual([
      { path: '$.tools[0].args.width', rule: 'measurement' },
    ]);
    expect(hook({ reply: 'Hi', flags })).toEqual([{ path: '$.tools', rule: 'schema' }]);
  });

  it('plan_explain: clean passes; a coordinate key, a measurement, a schema miss or an unknown rule is refused', () => {
    const hook = OUTPUT_HOOKS.plan_explain!;
    expect(hook(explanation, { rule_ids: ['room.min_area'] })).toEqual([]);
    expect(
      hook({ ...explanation, explanations: [{ rule_id: 'a', text: 'b', position: 1 }] }),
    ).toEqual([{ path: '$.explanations[0].position', rule: 'coordinate' }]);
    expect(
      hook({
        ...explanation,
        explanations: [{ rule_id: 'room.min_area', text: 'It should be at least 9.5 sq m.' }],
      }),
    ).toEqual([{ path: '$.explanations[0].text', rule: 'measurement' }]);
    expect(hook({ flags })).toEqual([{ path: '$.explanations', rule: 'schema' }]);
    expect(hook(explanation, { rule_ids: ['door.clear_width'] })).toEqual([
      { path: '$.explanations[0].rule_id', rule: 'unknown_rule' },
    ]);
  });

  it('plan_render has no text hook', () => {
    expect(OUTPUT_HOOKS.plan_render).toBeUndefined();
  });
});
