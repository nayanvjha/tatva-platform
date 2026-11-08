import { describe, expect, it } from 'vitest';
import { canonicalCommand } from './canonical';
import {
  askedWhenMissing,
  costPaisePerCase,
  exactCommandMatch,
  extraCommands,
  fieldAccuracy,
  fieldCorrect,
  inventedNumberRate,
  msPerCase,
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
  normaliseText,
  quoted,
  readText,
  traceNumbers,
  untracedNumbers,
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
