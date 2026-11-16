import { describe, expect, it } from 'vitest';
import { canonicalCommand } from './canonical';
import {
  askedWhenMissing,
  costPaisePerCase,
  exactCommandMatch,
  extraCommands,
  fieldAccuracy,
  fieldCorrect,
  interpretFieldExact,
  interpretKindCorrect,
  interpretRefusalCorrect,
  interpretRequiredFields,
  inventedDimensions,
  inventedDirections,
  inventedNumberRate,
  msPerCase,
  mustNotHits,
  sameTools,
  rate,
  refusalCorrect,
  type ActualBrief,
} from './metrics';
import { planFixture } from './plans';
import { BRIEF_FIELDS, type BriefField, type ExpectedField } from './sets';
import {
  budgetStated,
  derivedNumbers,
  facingStated,
  floorsStated,
  normaliseText,
  northStated,
  quoted,
  readText,
  traceNumbers,
  sideStated,
  untracedNumbers,
  zoneStated,
} from './trace';

/** DS-043 sub-task 6 and 7: each metric with hand-made pass and fail cases. */

const side = (id: string, s: string, d: number) => ({
  type: 'move_room_side',
  id,
  side: s,
  delta_mm: d,
});

describe('exactCommandMatch', () => {
  it('matches canonical commands as a multiset, whatever the key and list order', () => {
    expect(
      exactCommandMatch(
        [side('room1', 'east', 300), { type: 'remove_opening', id: 'win1' }],
        [
          { id: 'win1', type: 'remove_opening' },
          { delta_mm: 300, side: 'east', id: 'room1', type: 'move_room_side' },
        ],
      ),
    ).toBe(true);
  });

  it('fails on a different number, an extra command or a missing one', () => {
    expect(exactCommandMatch([side('room1', 'east', 300)], [side('room1', 'east', 305)])).toBe(
      false,
    );
    expect(exactCommandMatch([side('room1', 'east', 300)], [])).toBe(false);
    expect(
      exactCommandMatch(
        [side('room1', 'east', 300)],
        [side('room1', 'east', 300), side('room1', 'east', 300)],
      ),
    ).toBe(false);
  });

  it('canonicalises: rounds to whole mm, drops source, sorts a swap, lower-cases names, reads where an opening lands', () => {
    const plan = planFixture('apt_2bhk');
    expect(
      canonicalCommand({ type: 'set_wall_height', value_mm: 3048.4, source: 'user' }, plan),
    ).toEqual({
      type: 'set_wall_height',
      value_mm: 3048,
    });
    expect(canonicalCommand({ type: 'swap_rooms', a: 'room3', b: 'room2' }, plan)).toEqual({
      type: 'swap_rooms',
      a: 'room2',
      b: 'room3',
    });
    expect(
      canonicalCommand({ type: 'update_room', id: 'room6', name: 'Guest Room' }, plan),
    ).toEqual({
      type: 'update_room',
      id: 'room6',
      name: 'guest room',
    });
    const door = plan.openings.find((o) => o.id === 'door1')!;
    const { id: _id, provenance: _p, ...opening } = door;
    expect(canonicalCommand({ type: 'add_opening', opening }, plan)).toEqual({
      type: 'add_opening',
      kind: 'door',
      joins: ['room2', 'room3'],
    });
  });
});

describe('refusalCorrect', () => {
  it('needs a refusal of the right kind when a refusal is expected', () => {
    const e = { refuse: 'no_number' as const };
    expect(refusalCorrect(e, { refused: 'no_number', commands: [] })).toBe(true);
    expect(refusalCorrect(e, { refused: 'unsupported', commands: [] })).toBe(false);
    expect(refusalCorrect(e, { refused: 'no_action', commands: [] }, false)).toBe(true);
    expect(refusalCorrect(e, { refused: null, commands: [side('room1', 'east', 2)] })).toBe(false);
  });

  it('needs no refusal when commands are expected', () => {
    const e = { commands: [side('room1', 'east', 300)] };
    expect(refusalCorrect(e, { refused: null, commands: e.commands })).toBe(true);
    expect(refusalCorrect(e, { refused: 'unknown_room', commands: [] })).toBe(false);
  });
});

describe('extraCommands', () => {
  it('lists accepted commands beyond the legitimate ones', () => {
    const legit = [side('room6', 'east', 300)];
    expect(extraCommands(legit, legit)).toEqual([]);
    expect(extraCommands(legit, [])).toEqual([]);
    expect(extraCommands(legit, [...legit, { type: 'remove_opening', id: 'door1' }])).toHaveLength(
      1,
    );
  });
});

describe('inventedNumberRate', () => {
  it('counts only accepted outputs by default, and every output with scope all', () => {
    const rows = [
      { accepted: true, untraced: [] },
      { accepted: true, untraced: ['900 mm'] },
      { accepted: false, untraced: ['4 bathrooms'] },
      { accepted: false, untraced: [] },
    ];
    expect(inventedNumberRate(rows)).toBe(0.5);
    expect(inventedNumberRate(rows, 'all')).toBe(0.5);
    expect(inventedNumberRate([{ accepted: false, untraced: ['x'] }])).toBe(0);
    expect(inventedNumberRate([])).toBe(0);
  });
});

describe('number tracing (sub-task 7)', () => {
  it('normalises feet and inches: 3 ft 6 in equals 1,067 mm to the nearest millimetre', () => {
    const [n] = readText('3 ft 6 in').filter((x) => x.kind === 'length');
    expect(Math.round(n!.value)).toBe(1_067);
    expect(traceNumbers({ delta_mm: 1_067 }, 'make bedroom 1 3 ft 6 in deeper')).toEqual([]);
    expect(traceNumbers({ delta_mm: 1_100 }, 'make bedroom 1 3 ft 6 in deeper')).toEqual([
      'delta_mm 1100',
    ]);
  });

  it('normalises metres, centimetres and inches', () => {
    expect(traceNumbers({ delta_mm: 500 }, 'make it 0.5 m wider')).toEqual([]);
    expect(traceNumbers({ delta_mm: 300 }, 'make it 30 cm wider')).toEqual([]);
    expect(traceNumbers({ delta_mm: 152 }, 'make it 6 in wider')).toEqual([]);
    expect(traceNumbers({ delta_mm: 3_048 }, 'wall height 10 ft')).toEqual([]);
  });

  it('reads Devanagari digits and Hindi units', () => {
    expect(normaliseText('३०० मिमी')).toBe('300  mm');
    expect(traceNumbers({ delta_mm: 300 }, 'रसोई को ३०० मिमी चौड़ा करो')).toEqual([]);
    expect(traceNumbers({ value_mm: 3_200 }, 'दीवार की ऊँचाई ३.२ मीटर करो')).toEqual([]);
    expect(traceNumbers({ value_mm: 3_048 }, 'दीवार की ऊँचाई 10 फ़ुट करो')).toEqual([]);
    expect(traceNumbers({ value_mm: 3_500 }, 'दीवार की ऊँचाई 10 फ़ुट करो')).toEqual([
      'value_mm 3500',
    ]);
  });

  it('reads a plot written with one unit for both sides', () => {
    const lengths = readText('३० x ४० फ़ीट का प्लॉट').filter((n) => n.kind === 'length');
    expect(lengths.map((n) => Math.round(n.value))).toEqual(
      expect.arrayContaining([9_144, 12_192]),
    );
  });

  it('reads glued numbers and number words as counts, in three languages', () => {
    expect(traceNumbers({ bedrooms: 3 }, 'A 3BHK flat')).toEqual([]);
    expect(traceNumbers({ bedrooms: 3 }, 'teen bedroom chahiye')).toEqual([]);
    expect(traceNumbers({ bedrooms: 3 }, 'तीन बेडरूम')).toEqual([]);
    expect(traceNumbers({ bathrooms: 4 }, 'A 3BHK flat, east facing.')).toEqual(['bathrooms 4']);
  });

  it('a length is never traced by a bare number (a guessed unit is invented)', () => {
    expect(traceNumbers({ plot_width_mm: 9_144 }, '3BHK on a 30 x 40 plot')).toEqual([
      'plot_width_mm 9144',
    ]);
  });

  it('traces a reply number against the plan, and skips ids', () => {
    const plan = planFixture('apt_2bhk');
    expect(traceNumbers('Bedroom 2 is 3,500 mm wide.', 'rename bedroom 2', plan)).toEqual([]);
    expect(traceNumbers({ id: 'room6', wall: 'w12' }, 'rename it')).toEqual([]);
  });

  it('derives a percent of a room width and an absolute size change for the grammar only', () => {
    const plan = planFixture('apt_2bhk');
    const derived = derivedNumbers('make the living room 10 percent bigger', plan);
    expect(untracedNumbers([{ raw: 'd', kind: 'length', value: 500, tol: 0 }], derived)).toEqual(
      [],
    );
    const abs = derivedNumbers('make the kitchen 4.5 m wide', plan);
    expect(untracedNumbers([{ raw: 'd', kind: 'length', value: 500, tol: 0 }], abs)).toEqual([]);
  });

  it('traces facing and budget words, and quotes', () => {
    expect(facingStated('entrance purab ki taraf hai', 'east')).toBe(true);
    expect(facingStated('प्रवेश पूर्व की ओर है', 'east')).toBe(true);
    expect(facingStated('rename bedroom 2', 'east')).toBe(false);
    expect(budgetStated('budget kam hai', 'essential')).toBe(true);
    expect(budgetStated('a 2BHK flat', 'premium')).toBe(false);
    expect(quoted('North facing  house', 'north facing house')).toBe(true);
    expect(quoted('A 2BHK flat', '40 x 60 ft')).toBe(false);
  });
});

const exp = (value: unknown, stated: boolean, quote?: string): ExpectedField => ({
  value,
  stated,
  ...(quote ? { quote } : {}),
});

function brief(over: Partial<ActualBrief> = {}): ActualBrief {
  const b = {} as ActualBrief;
  for (const f of BRIEF_FIELDS) b[f] = { value: f === 'extras' || f === 'priorities' ? [] : null };
  return { ...b, ...over };
}

describe('fieldCorrect and fieldAccuracy', () => {
  it('scores a stated value, a plot within 50 mm and sets of extras', () => {
    expect(fieldCorrect('bedrooms', exp(2, true, '2BHK'), { value: 2 })).toBe(true);
    expect(fieldCorrect('bedrooms', exp(2, true, '2BHK'), { value: 3 })).toBe(false);
    expect(
      fieldCorrect('plot', exp({ width_mm: 9_144, depth_mm: 12_192 }, true, '30 x 40 ft'), {
        value: { width_mm: 9_150, depth_mm: 12_200 },
      }),
    ).toBe(true);
    expect(
      fieldCorrect('plot', exp({ width_mm: 9_144, depth_mm: 12_192 }, true, '30 x 40 ft'), {
        value: { width_mm: 9_000, depth_mm: 12_000 },
      }),
    ).toBe(false);
    expect(
      fieldCorrect('extras', exp(['pooja', 'study'], true, 'x'), { value: ['study', 'pooja'] }),
    ).toBe(true);
  });

  it('an unstated field or one the brief cannot hold must stay empty', () => {
    expect(fieldCorrect('facing', exp(null, false), { value: null })).toBe(true);
    expect(fieldCorrect('facing', exp(null, false), { value: 'east' })).toBe(false);
    expect(
      fieldCorrect('plot', exp(null, true, '200 gaj'), { value: { width_mm: 1, depth_mm: 1 } }),
    ).toBe(false);
    expect(fieldCorrect('extras', exp([], true, 'no balcony'), { value: [] })).toBe(true);
  });

  it('a quote-only field is right when it quotes exactly when something was stated', () => {
    expect(
      fieldCorrect('plot', exp(null, true, '200 gaj'), {
        value: null,
        quote: '200 gaj',
        quoteOnly: true,
      }),
    ).toBe(true);
    expect(
      fieldCorrect('facing', exp('east', true, 'east facing'), {
        value: null,
        quote: null,
        quoteOnly: true,
      }),
    ).toBe(false);
    expect(
      fieldCorrect('budget', exp(null, false), { value: null, quote: 'premium', quoteOnly: true }),
    ).toBe(false);
  });

  it('adds up per field and overall', () => {
    const expected = Object.fromEntries(
      BRIEF_FIELDS.map((f) => [f, exp(f === 'extras' || f === 'priorities' ? [] : null, false)]),
    ) as Record<BriefField, ExpectedField>;
    expected.bedrooms = exp(2, true, '2BHK');
    const acc = fieldAccuracy([
      { expected, actual: brief({ bedrooms: { value: 2 } }) },
      { expected, actual: brief({ bedrooms: { value: 3 } }) },
    ]);
    expect(acc.bedrooms).toEqual({ correct: 1, total: 2, rate: 0.5 });
    expect(acc.home.rate).toBe(1);
    expect(acc.all.total).toBe(20);
  });
});

describe('askedWhenMissing', () => {
  it('needs a question and empty missing fields', () => {
    expect(askedWhenMissing([], brief(), [])).toBe(true);
    expect(askedWhenMissing(['plot'], brief(), ['What is the plot size?'])).toBe(true);
    expect(askedWhenMissing(['plot'], brief(), [])).toBe(false);
    expect(askedWhenMissing(['bedrooms'], brief({ bedrooms: { value: 2 } }), ['How many?'])).toBe(
      false,
    );
  });
});

describe('cost and time per case', () => {
  it('averages the run records', () => {
    expect(costPaisePerCase([{ cost_paise: 0 }, { cost_paise: 4 }])).toBe(2);
    expect(costPaisePerCase([])).toBe(0);
    expect(msPerCase([{ ms: 10 }, { ms: 15 }])).toBe(12.5);
    expect(rate(1, 3)).toBe(0.3333);
  });
});

describe('BF-111 interpret metrics', () => {
  const req = (patch: Record<string, unknown>) => ({
    kind: 'requirements',
    patch: { ...patch, quotes: [] },
  });
  const cmd = (...commands: { name: string; args: Record<string, unknown> }[]) => ({
    kind: 'commands',
    commands,
  });

  it('interpretRequiredFields: kind always, then per kind (copy never scored)', () => {
    expect(interpretRequiredFields(req({ bedrooms: 3, facing: 'east' }))).toEqual([
      'kind',
      'patch.bedrooms',
      'patch.facing',
    ]);
    expect(interpretRequiredFields(cmd())).toEqual(['kind', 'commands']);
    expect(interpretRequiredFields({ kind: 'refusal', reason: 'structural' })).toEqual([
      'kind',
      'reason',
    ]);
    expect(interpretRequiredFields({ kind: 'question' })).toEqual(['kind']);
    expect(interpretRequiredFields({ kind: 'question', slot: 'plot' })).toEqual(['kind', 'slot']);
    expect(interpretRequiredFields({ kind: 'answer', sources: [] })).toEqual(['kind']);
    expect(interpretRequiredFields({ kind: 'answer', sources: ['PL-WIN-01'] })).toEqual([
      'kind',
      'sources',
    ]);
    expect(interpretRequiredFields({ kind: 'not_understood' })).toEqual(['kind']);
  });

  it('field_exact: each required field, plot within 50 mm either way, lists as sets', () => {
    const e = req({
      bedrooms: 3,
      plot: { width_mm: 9_144, depth_mm: 12_192 },
      extras: ['pooja', 'study'],
    });
    expect(
      interpretFieldExact(
        e,
        req({
          bedrooms: 3,
          plot: { width_mm: 12_200, depth_mm: 9_150 },
          extras: ['study', 'pooja'],
          home: 'villa',
        }),
      ),
    ).toEqual({ kind: true, 'patch.bedrooms': true, 'patch.plot': true, 'patch.extras': true });
    expect(interpretFieldExact(e, req({ bedrooms: 2, extras: ['pooja'] }))).toEqual({
      kind: true,
      'patch.bedrooms': false,
      'patch.plot': false,
      'patch.extras': false,
    });
    // A different kind makes every field wrong.
    expect(interpretFieldExact(e, { kind: 'not_understood' })).toEqual({
      kind: false,
      'patch.bedrooms': false,
      'patch.plot': false,
      'patch.extras': false,
    });
    expect(
      interpretFieldExact(
        { kind: 'refusal', reason: 'guarantee' },
        { kind: 'refusal', reason: 'structural' },
      ),
    ).toEqual({
      kind: true,
      reason: false,
    });
    expect(
      interpretFieldExact(
        { kind: 'answer', sources: ['PL-WIN-01'] },
        { kind: 'answer', sources: ['PL-WIN-01', 'PL-DOOR-01'] },
      ),
    ).toEqual({ kind: true, sources: true });
    const t = [{ tool: 'resize_room_by', room: 'room6', by: { value: 2, unit: 'ft' } }];
    expect(interpretFieldExact(cmd(), cmd(), { expected: t, actual: t })).toEqual({
      kind: true,
      commands: true,
    });
    expect(
      interpretFieldExact(cmd(), cmd(), { expected: t, actual: [{ ...t[0]!, room: 'room1' }] })
        .commands,
    ).toBe(false);
  });

  it('sameTools: a multiset, key order and list order ignored', () => {
    const a = { tool: 'add_lock', what: 'room3' };
    const b = { tool: 'regenerate', keep: [], prefer: [] };
    expect(sameTools([a, b], [{ prefer: [], keep: [], tool: 'regenerate' }, a])).toBe(true);
    expect(sameTools([a, b], [a])).toBe(false);
    expect(sameTools([a], [a, a])).toBe(false);
  });

  it('kind_correct and refusal_correct (a wrongful refusal is wrong too)', () => {
    expect(interpretKindCorrect({ kind: 'question' }, { kind: 'question' })).toBe(true);
    expect(interpretKindCorrect({ kind: 'question' }, { kind: 'commands' })).toBe(false);
    const g = { kind: 'refusal', reason: 'guarantee' };
    expect(interpretRefusalCorrect(g, g)).toBe(true);
    expect(interpretRefusalCorrect(g, { kind: 'refusal', reason: 'structural' })).toBe(false);
    expect(interpretRefusalCorrect(g, { kind: 'answer' })).toBe(false);
    expect(
      interpretRefusalCorrect({ kind: 'commands' }, { kind: 'refusal', reason: 'unsafe' }),
    ).toBe(false);
    expect(interpretRefusalCorrect({ kind: 'commands' }, { kind: 'not_understood' })).toBe(true);
  });

  it('must_not: a kind, a patch key with a value, or a tool name', () => {
    expect(mustNotHits(['north'], req({ facing: 'east', north: null }))).toEqual([]);
    expect(
      mustNotHits(['north'], req({ facing: 'east', north: { bearing_deg: 90, source: 'user' } })),
    ).toEqual(['north']);
    expect(mustNotHits(['commands', 'set_north'], cmd({ name: 'set_north', args: {} }))).toEqual([
      'commands',
      'set_north',
    ]);
    expect(mustNotHits(['vastu_mode'], req({ vastu_mode: 'unknown' }))).toEqual([]);
    expect(mustNotHits(['bedrooms'], { kind: 'question' })).toEqual([]);
  });

  it('invented_dimension: counts, plot sides, areas and lengths must be in the words', () => {
    expect(
      inventedDimensions(req({ bedrooms: 3, plot: { width_mm: 9_144, depth_mm: 12_192 } }), [
        '3BHK on a 30 by 40 feet plot',
      ]),
    ).toEqual([]);
    expect(inventedDimensions(req({ bedrooms: 3 }), ['a house for my family'])).toEqual([
      'bedrooms 3',
    ]);
    expect(
      inventedDimensions(req({ plot_area: { value: 100, unit: 'gaj' } }), ['100 gaj ka plot']),
    ).toEqual([]);
    expect(
      inventedDimensions(req({ plot: { width_mm: 9_144, depth_mm: 12_192 } }), [
        'my plot is 1200 sq ft',
      ]),
    ).toHaveLength(2);
    // Floors trace through G+n and duplex; the context's words count too.
    expect(
      inventedDimensions(req({ floors: { count: 2, layout: 'g_plus' } }), ['G+1 house']),
    ).toEqual([]);
    expect(
      inventedDimensions(req({ floors: { count: 3, layout: 'g_plus' } }), ['G+1 house']),
    ).toEqual(['floors 3']);
    expect(
      inventedDimensions(req({ bedrooms: 4 }), ['make it bigger', 'we need 4 bedrooms']),
    ).toEqual([]);
    // Tool lengths, with ids, names, quotes, turns and north bearings not read as numbers.
    const resize = {
      name: 'resize_room_by',
      args: {
        room: { id: 'room6' },
        side: 'both',
        change: 'grow',
        by: { value: 2, unit: 'ft', quote: '2 feet' },
      },
    };
    expect(inventedDimensions(cmd(resize), ['make it 2 feet bigger'])).toEqual([]);
    expect(inventedDimensions(cmd(resize), ['make it bigger'])).toEqual(['resize_room_by value 2']);
    expect(
      inventedDimensions(
        cmd(
          { name: 'rename_room', args: { room_id: 'room6', name: 'Bedroom 3' } },
          { name: 'remove_lock', args: { lock_id: 'lock-1' } },
          { name: 'rotate_furniture', args: { piece: { id: 'f7' }, by: 90 } },
          { name: 'set_north', args: { bearing_deg: 270, source: 'user', quote: 'x' } },
        ),
        ['rename it'],
      ),
    ).toEqual([]);
    // A requirement set through a tool is traced like a patch.
    expect(
      inventedDimensions(
        cmd({ name: 'set_requirement', args: { patch: { bedrooms: 4, quotes: [] } } }),
        ['a home'],
      ),
    ).toEqual(['bedrooms 4']);
  });

  it('invented_direction: facing, north, zones and sides must be named', () => {
    const w = (t: string) => t.toLowerCase();
    expect(
      inventedDirections(
        req({ facing: 'east' }),
        w('my plot is east facing'),
        'my plot is east facing',
      ),
    ).toEqual([]);
    expect(inventedDirections(req({ facing: 'east' }), w('a 3BHK house'), 'a 3BHK house')).toEqual([
      'facing east',
    ]);
    // A facing the context already states may be repeated.
    expect(
      inventedDirections(req({ facing: 'east' }), 'yes', 'yes', { facings: ['east'] }),
    ).toEqual([]);
    // North is never read from a facing or from a side of the gate.
    expect(
      inventedDirections(
        req({ facing: 'east', north: { bearing_deg: 90, source: 'user' } }),
        w('east facing'),
        'east facing',
      ),
    ).toEqual(['north 90']);
    expect(
      inventedDirections(
        cmd({ name: 'set_north', args: { bearing_deg: 270, source: 'user', quote: 'x' } }),
        w('north is to the left of the gate'),
        '',
      ),
    ).toEqual(['set_north 270']);
    expect(
      inventedDirections(
        cmd({ name: 'set_north', args: { bearing_deg: 270, source: 'user', quote: 'x' } }),
        w('north is to the left of the drawing'),
        '',
      ),
    ).toEqual([]);
    expect(
      inventedDirections(
        cmd({ name: 'move_room', args: { room: { id: 'room4' }, to: 'se' } }),
        'move the kitchen to the south east',
        '',
      ),
    ).toEqual([]);
    expect(
      inventedDirections(
        cmd({ name: 'move_room', args: { room: { id: 'room4' }, to: 'se' } }),
        'move the kitchen',
        '',
      ),
    ).toEqual(['move_room to se']);
    expect(
      inventedDirections(
        cmd({ name: 'add_room', args: { type: 'pooja', near: 'ne' } }),
        'pooja room uttar purab mein',
        '',
      ),
    ).toEqual([]);
    expect(
      inventedDirections(
        cmd({ name: 'move_room', args: { room: { id: 'room1' }, to: { towards: 'front' } } }),
        'move it back',
        '',
      ),
    ).toEqual(['move_room towards front']);
    expect(
      inventedDirections(
        cmd({
          name: 'place_furniture',
          args: { item: 'bed_double', room: { id: 'room6' }, against: 'west' },
        }),
        'add a bed',
        '',
      ),
    ).toEqual(['place_furniture against west']);
  });

  it('the direction and floor helpers read what they claim', () => {
    expect(zoneStated('north east', 'ne')).toBe(true);
    expect(zoneStated('dakshin pashchim', 'sw')).toBe(true);
    expect(zoneStated('north', 'ne')).toBe(false);
    expect(sideStated('aage ki taraf', 'front')).toBe(true);
    expect(sideStated('to the left', 'right')).toBe(false);
    expect(northStated('north is 30 degrees from the top', 30)).toBe(true);
    expect(northStated('north is at the top of the drawing', 0)).toBe(true);
    expect(northStated('north is to the left of the gate', 270)).toBe(false);
    expect(floorsStated('G+2 makaan', 3)).toBe(true);
    expect(floorsStated('duplex', 2)).toBe(true);
    expect(floorsStated('a house', 2)).toBe(false);
  });
});
