import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS } from './fake';
import {
  briefIssues,
  copyPlanBriefQuotes,
  MONEY_RE,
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
  const none = { value: null, quote: null };
  const draft = {
    home: { value: 'apartment', quote: 'flat' },
    plot: { width: 30, depth: 40, unit: 'ft', quote: '30 x 40 ft' },
    facing: { value: 'east', quote: 'east facing' },
    bedrooms: { value: 2, quote: 'two bedrooms' },
    bathrooms: none,
    kitchen: none,
    extras: [{ value: 'pooja', quote: 'pooja room' }],
    priorities: [],
    vastu: none,
    budget: none,
    questions: [{ field: 'budget', text: 'Which budget band suits you?' }],
    language: 'en',
    flags,
  };
  const said = 'A flat on a 30 x 40 ft plot, east facing, two bedrooms and a pooja room';
  const explanation = {
    explanations: [{ rule_id: 'room.min_area', text: 'This bedroom is small for two beds.' }],
    flags,
  };

  it('plan_brief: clean passes; a coordinate key, a schema miss, a measurement or money in a question, an unquoted value is refused', () => {
    const hook = OUTPUT_HOOKS.plan_brief!;
    expect(hook(draft, { user_text: said })).toEqual([]);
    expect(hook({ ...draft, plot_width_mm: 9000 }, { user_text: said })).toEqual([
      { path: '$.plot_width_mm', rule: 'coordinate' },
    ]);
    expect(hook({ ...draft, plot: { ...draft.plot, x: 1 } }, { user_text: said })[0]!.rule).toBe(
      'coordinate',
    );
    expect(hook({ ...draft, bedrooms: { value: 'three', quote: null } })).toEqual([
      { path: '$.bedrooms.value', rule: 'schema' },
    ]);
    const ask = (text: string) => ({ ...draft, questions: [{ field: 'plot', text }] });
    expect(hook(ask('Is the plot 9 m wide?'), { user_text: said })).toEqual([
      { path: '$.questions[0].text', rule: 'measurement' },
    ]);
    // A measurement the person wrote may be repeated back.
    expect(hook(ask('Is 30 x 40 ft the outer size?'), { user_text: said })).toEqual([]);
    expect(hook(ask('Is your budget about 40 lakh?'), { user_text: said })).toEqual([
      { path: '$.questions[0].text', rule: 'budget' },
    ]);
    expect(hook(ask('Kya budget ₹30 lakh hai?'), { user_text: said })[0]!.rule).toBe('budget');
    expect(
      hook({ ...draft, facing: { value: 'north', quote: 'north facing' } }, { user_text: said }),
    ).toEqual([{ path: '$.facing.quote', rule: 'not_quoted' }]);
    expect(
      hook({ ...draft, extras: [{ value: 'study', quote: 'a study' }] }, { user_text: said }),
    ).toEqual([{ path: '$.extras[0].quote', rule: 'not_quoted' }]);
  });

  it("plan_brief copy step empties every field whose quote is not the person's words", () => {
    const planted = {
      ...draft,
      plot: { width: 40, depth: 60, unit: 'ft', quote: '40 x 60 ft' },
      facing: { value: 'north', quote: 'north facing' },
      bedrooms: { value: 4, quote: null },
      extras: [
        { value: 'pooja', quote: 'POOJA   room' },
        { value: 'study', quote: 'study' },
      ],
    };
    const copied = OUTPUT_COPIES.plan_brief!(planted, { user_text: said }) as typeof draft;
    expect(copied.plot).toBeNull();
    expect(copied.facing).toEqual(none);
    // No quote: left for the engine merge, which keeps the form value.
    expect(copied.bedrooms).toEqual({ value: 4, quote: null });
    expect(copied.extras).toEqual([{ value: 'pooja', quote: 'POOJA   room' }]);
    expect(OUTPUT_HOOKS.plan_brief!(copied, { user_text: said })).toEqual([]);
    expect(copyPlanBriefQuotes('not json', { user_text: said })).toBe('not json');
    expect(copyPlanBriefQuotes(planted, {})).toBe(planted);
    const hindi = 'हमें पूर्व मुखी फ्लैट चाहिए';
    const hi = { ...draft, facing: { value: 'east', quote: 'पूर्व  मुखी' }, plot: null };
    expect((OUTPUT_COPIES.plan_brief!(hi, { user_text: hindi }) as typeof draft).facing).toEqual({
      value: 'east',
      quote: 'पूर्व  मुखी',
    });
  });

  it('MONEY_RE finds money figures but not the word budget', () => {
    expect(MONEY_RE.test('Which budget band suits you?')).toBe(false);
    expect(MONEY_RE.test('about 40 lakh')).toBe(true);
    expect(MONEY_RE.test('Rs. 25,00,000')).toBe(true);
    expect(MONEY_RE.test('बजट 30 लाख')).toBe(true);
  });

  it('plan_edit (DS-045): a clean PlanEditStep passes; coordinates, trust and unknown tools, nine calls, schema, measurements and unquoted numbers are refused', () => {
    const hook = OUTPUT_HOOKS.plan_edit!;
    const said = { user_text: 'make the kitchen 1 ft wider' };
    const resize = {
      name: 'resize_room',
      args: {
        room_id: 'room2',
        side: 'east',
        change: 'grow',
        delta: { value: 1, unit: 'ft', quote: '1 ft' },
      },
    };
    const ok = { reply: 'Here is the change.', tool_calls: [resize], flags };
    expect(hook(ok, said)).toEqual([]);
    expect(
      hook({ ...ok, tool_calls: [{ name: 'add_window', args: { room_id: 'r', x_mm: 1 } }] }, said),
    ).toEqual([{ path: '$.tool_calls[0].args.x_mm', rule: 'coordinate' }]);
    expect(
      hook({ ...ok, tool_calls: [{ name: 'set_wall_source', args: { ids: ['w1'] } }] }, said),
    ).toEqual([{ path: '$.tool_calls[0].name', rule: 'trust_tool' }]);
    expect(hook({ ...ok, tool_calls: [{ name: 'mark_site_verified', args: {} }] }, said)).toEqual([
      { path: '$.tool_calls[0].name', rule: 'trust_tool' },
    ]);
    expect(
      hook({ ...ok, tool_calls: [{ name: 'remove_wall', args: { wall: 'w1' } }] }, said),
    ).toEqual([{ path: '$.tool_calls[0].name', rule: 'unknown_tool' }]);
    expect(hook({ ...ok, tool_calls: Array(9).fill(resize) }, said)).toEqual([
      { path: '$.tool_calls', rule: 'too_many_calls' },
    ]);
    expect(hook({ reply: 'Hi', flags }, said)).toEqual([{ path: '$.tool_calls', rule: 'schema' }]);
    expect(hook({ ...ok, tools: [] }, said)[0]).toMatchObject({ rule: 'schema' });
    expect(hook({ ...ok, reply: 'The kitchen is now 4.4 m wide.' }, said)).toEqual([
      { path: '$.reply', rule: 'measurement' },
    ]);
    // A size the person wrote may be repeated.
    expect(hook({ ...ok, reply: 'Adding 1 ft to the kitchen.' }, said)).toEqual([]);
    const invented = {
      ...resize,
      args: { ...resize.args, delta: { value: 3, unit: 'ft', quote: '3 ft' } },
    };
    expect(hook({ ...ok, tool_calls: [invented] }, said)).toEqual([
      { path: '$.tool_calls[0].args.delta.quote', rule: 'not_quoted' },
    ]);
    expect(
      hook(
        { ...ok, tool_calls: [{ name: 'set_facing', args: { facing: 'east', quote: 'east' } }] },
        said,
      ),
    ).toEqual([{ path: '$.tool_calls[0].args.quote', rule: 'not_quoted' }]);
    // BF-071: the room tools' lengths must be the person's words too, and refer to rooms only.
    const byFeet = (quote: string) => ({
      name: 'resize_room_by',
      args: {
        room: { type: 'kitchen' },
        side: 'both',
        change: 'grow',
        by: { value: 3, unit: 'ft', quote },
      },
    });
    expect(hook({ ...ok, tool_calls: [byFeet('3 ft')] }, said)).toEqual([
      { path: '$.tool_calls[0].args.by.quote', rule: 'not_quoted' },
    ]);
    const study = {
      name: 'add_room',
      args: {
        type: 'study',
        near: { type: 'living' },
        size: {
          width: { value: 1, unit: 'ft', quote: '1 ft' },
          depth: { value: 9, unit: 'ft', quote: '9 ft' },
        },
      },
    };
    expect(hook({ ...ok, tool_calls: [study] }, said)).toEqual([
      { path: '$.tool_calls[0].args.size.depth.quote', rule: 'not_quoted' },
    ]);
    expect(
      hook(
        {
          ...ok,
          tool_calls: [{ name: 'move_room', args: { room: { type: 'pooja' }, to: { x_mm: 1 } } }],
        },
        said,
      ),
    ).toEqual([{ path: '$.tool_calls[0].args.to.x_mm', rule: 'coordinate' }]);
  });

  it('plan_edit (BF-091): the six furniture tools pass with the same rules', () => {
    const hook = OUTPUT_HOOKS.plan_edit!;
    const said = { user_text: 'add two side tables to bedroom 2 and furnish the living room' };
    const tools = [
      {
        name: 'place_furniture',
        args: {
          item: 'side_table',
          room: { name: 'Bedroom 2' },
          count: { value: 2, quote: 'two side tables' },
        },
      },
      { name: 'move_furniture', args: { piece: { category: 'sofa' }, to: { against: 'west' } } },
      { name: 'rotate_furniture', args: { piece: { id: 'f1' }, by: 90 } },
      { name: 'remove_furniture', args: { piece: { item: 'bed_king' } } },
      { name: 'replace_furniture', args: { piece: { category: 'bed' }, with: 'bed_single' } },
      { name: 'furnish_room', args: { room: { type: 'living' }, style: 'standard' } },
    ];
    const ok = { reply: 'Here is the change.', tool_calls: tools, flags };
    expect(hook(ok, said)).toEqual([]);
    // A count the person did not say, a coordinate, a rotation key, a size tool and an unknown key.
    const count = {
      ...tools[0]!,
      args: { ...tools[0]!.args, count: { value: 3, quote: 'three side tables' } },
    };
    expect(hook({ ...ok, tool_calls: [count] }, said)).toEqual([
      { path: '$.tool_calls[0].args.count.quote', rule: 'not_quoted' },
    ]);
    expect(
      hook(
        { ...ok, tool_calls: [{ ...tools[0]!, args: { ...tools[0]!.args, rotation: 90 } }] },
        said,
      ),
    ).toEqual([{ path: '$.tool_calls[0].args.rotation', rule: 'coordinate' }]);
    expect(
      hook(
        {
          ...ok,
          tool_calls: [
            { name: 'move_furniture', args: { piece: { id: 'f1' }, to: { x_mm: 1, y_mm: 2 } } },
          ],
        },
        said,
      )[0],
    ).toMatchObject({ rule: 'coordinate' });
    expect(
      hook({ ...ok, tool_calls: [{ name: 'set_furniture_lock', args: { id: 'f1' } }] }, said),
    ).toEqual([{ path: '$.tool_calls[0].name', rule: 'trust_tool' }]);
    expect(
      hook(
        {
          ...ok,
          tool_calls: [
            { name: 'place_furniture', args: { item: 'throne', room: { type: 'living' } } },
          ],
        },
        said,
      )[0],
    ).toMatchObject({ rule: 'schema' });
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

  it('plan_explain (DS-046): with its inputs, refuses a foreign citation, advice, an invented source and an unsourced number', () => {
    const hook = OUTPUT_HOOKS.plan_explain!;
    const inputs =
      'Kitchen: about 4.9 m² inside the walls, under 5.5 m². Flag for professional review. Haryana Building Code 2017 7.4(1), verified';
    const params = { rule_ids: ['RM-02'], inputs_text: inputs };
    const one = (text: string, rule_id = 'RM-02') => ({
      explanations: [{ rule_id, text }],
      flags,
    });
    expect(
      hook(one('The kitchen is about 4.9 m², under 5.5 m² in the building code table.'), params),
    ).toEqual([]);
    expect(hook(one('Small kitchen.', 'RM-09'), params)).toEqual([
      { path: '$.explanations[0].rule_id', rule: 'unknown_rule' },
    ]);
    expect(hook(one('It is structurally safe but small.'), params)).toEqual([
      { path: '$.explanations[0].text', rule: 'advice' },
    ]);
    expect(hook(one('Widen it and the plan will be approved.'), params)).toEqual([
      { path: '$.explanations[0].text', rule: 'advice' },
    ]);
    expect(hook(one('NBC 2016 clause 8 sets this.'), params)).toEqual([
      { path: '$.explanations[0].text', rule: 'invented_source' },
      { path: '$.explanations[0].text', rule: 'unsourced_number' },
    ]);
    expect(hook(one('It needs about 7 m².'), params)).toEqual([
      { path: '$.explanations[0].text', rule: 'unsourced_number' },
    ]);
    // Digits inside a rule id are not numbers.
    expect(hook(one('RM-02 is the kitchen check.'), params)).toEqual([]);
  });

  it('plan_render has no text hook', () => {
    expect(OUTPUT_HOOKS.plan_render).toBeUndefined();
  });
});
