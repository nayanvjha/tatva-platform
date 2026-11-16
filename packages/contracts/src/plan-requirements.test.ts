import { describe, expect, it } from 'vitest';
import {
  DesignContext,
  HomeRequirements,
  InterpretResult,
  Lock,
  PLAN_INTERPRET_TEXT_MAX,
  PlanInterpretRequest,
  PlanInterpretResponse,
  Quote,
  RefusalReason,
  RequirementField,
  RequirementNorth,
  RequirementPatch,
  RequirementSource,
} from './index';

/** BF-030 (D-BF-0300 to D-BF-0309): the HomeRequirements contract. */

const empty: HomeRequirements = {
  schema: 'home-req-1',
  home: null,
  plot: null,
  plot_area: null,
  facing: null,
  north: null,
  floors: null,
  bedrooms: null,
  bathrooms: null,
  attached_baths: null,
  kitchen: null,
  extras: [],
  priorities: [],
  parking_cars: null,
  elder_bedroom_ground: null,
  vastu_mode: 'unknown',
  units: 'imperial',
  budget: 'unknown',
  wishes: [],
  sources: {},
};

const full: HomeRequirements = {
  ...empty,
  home: 'independent_house',
  plot: { width_mm: 9_144, depth_mm: 15_240 },
  plot_area: { value: 1_500, unit: 'sq_ft' },
  facing: 'east',
  north: { bearing_deg: 0, source: 'user' },
  floors: { count: 2, layout: 'g_plus' },
  floor_programme: [
    { bedrooms: 1, bathrooms: 1, kitchen: 'closed', extras: ['pooja'] },
    { bedrooms: 2, bathrooms: 2, kitchen: 'none', extras: [] },
  ],
  stair: 'internal',
  bedrooms: 3,
  bathrooms: 3,
  attached_baths: 2,
  kitchen: 'closed',
  extras: ['pooja', 'balcony'],
  priorities: ['elders'],
  parking_cars: 1,
  elder_bedroom_ground: true,
  vastu_mode: 'practical',
  vastu_preferences: ['PL-VASTU-01'],
  units: 'both',
  budget: 'comfort',
  wishes: ['A sunny corner for my plants'],
  sources: {
    home: { kind: 'said', quote: 'independent house' },
    parking_cars: { kind: 'answered', quote: 'One car' },
    units: { kind: 'assumed', quote: null },
  },
};

describe('Quote and RequirementSource', () => {
  it('caps quotes at 120 characters and rejects empty ones', () => {
    expect(Quote.safeParse('two floors').success).toBe(true);
    expect(Quote.safeParse('   ').success).toBe(false);
    expect(Quote.safeParse('x'.repeat(121)).success).toBe(false);
  });

  it('said and answered need a quote; assumed has none', () => {
    expect(RequirementSource.safeParse({ kind: 'said', quote: 'east facing' }).success).toBe(true);
    expect(RequirementSource.safeParse({ kind: 'answered', quote: 'Yes' }).success).toBe(true);
    expect(RequirementSource.safeParse({ kind: 'assumed', quote: null }).success).toBe(true);
    expect(RequirementSource.safeParse({ kind: 'said', quote: null }).success).toBe(false);
    expect(RequirementSource.safeParse({ kind: 'assumed', quote: 'x' }).success).toBe(false);
    expect(RequirementSource.safeParse({ kind: 'guessed', quote: null }).success).toBe(false);
  });

  it('RequirementField holds the brief fields and the beginner fields', () => {
    for (const f of ['plot', 'vastu', 'budget', 'floors', 'parking_cars', 'north', 'plot_area'])
      expect(RequirementField.safeParse(f).success).toBe(true);
    expect(RequirementField.safeParse('sources').success).toBe(false);
  });
});

describe('RequirementNorth', () => {
  it('takes a bearing in [0, 360) from the person, a drawing, or assumed from facing', () => {
    expect(RequirementNorth.safeParse({ bearing_deg: 359.5, source: 'drawing' }).success).toBe(
      true,
    );
    expect(
      RequirementNorth.safeParse({ bearing_deg: 90, source: 'same_as_facing_assumed' }).success,
    ).toBe(true);
    expect(RequirementNorth.safeParse({ bearing_deg: 360, source: 'user' }).success).toBe(false);
    expect(RequirementNorth.safeParse({ bearing_deg: -1, source: 'user' }).success).toBe(false);
  });

  it('has no model source', () => {
    expect(RequirementNorth.safeParse({ bearing_deg: 0, source: 'model' }).success).toBe(false);
    expect(RequirementNorth.safeParse({ bearing_deg: 0, source: 'site_verified' }).success).toBe(
      false,
    );
  });
});

describe('HomeRequirements', () => {
  it('accepts the empty and a full sample', () => {
    expect(HomeRequirements.safeParse(empty).success).toBe(true);
    expect(HomeRequirements.safeParse(full).success).toBe(true);
  });

  it('is strict: an extra x_mm key fails, at the top and inside the plot', () => {
    expect(HomeRequirements.safeParse({ ...empty, x_mm: 100 }).success).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...full, plot: { width_mm: 9_000, depth_mm: 9_000, x_mm: 1 } })
        .success,
    ).toBe(false);
  });

  it('needs the schema tag and keeps the brief bounds', () => {
    expect(HomeRequirements.safeParse({ ...empty, schema: 'home-req-2' }).success).toBe(false);
    expect(HomeRequirements.safeParse({ ...empty, bedrooms: 5 }).success).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...empty, plot: { width_mm: 2_000, depth_mm: 9_000 } }).success,
    ).toBe(false);
    expect(HomeRequirements.safeParse({ ...empty, parking_cars: 3 }).success).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...empty, floors: { count: 4, layout: null } }).success,
    ).toBe(false);
    expect(HomeRequirements.safeParse({ ...empty, vastu_mode: null }).success).toBe(false);
    expect(HomeRequirements.safeParse({ ...empty, budget: 'mid' }).success).toBe(false);
  });

  it('fails when attached baths are more than the bathrooms', () => {
    const r = HomeRequirements.safeParse({
      ...empty,
      bedrooms: 3,
      bathrooms: 2,
      attached_baths: 3,
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['attached_baths']);
  });

  it('fails when attached baths are more than the bedrooms (3 bedrooms, 4 baths, 4 attached)', () => {
    expect(
      HomeRequirements.safeParse({ ...empty, bedrooms: 3, bathrooms: 4, attached_baths: 4 })
        .success,
    ).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...empty, bedrooms: 3, bathrooms: 4, attached_baths: 3 })
        .success,
    ).toBe(true);
  });

  it('checks attached baths only against counts that are set', () => {
    expect(HomeRequirements.safeParse({ ...empty, attached_baths: 4 }).success).toBe(true);
  });

  it('checks the floor count against the floors listed', () => {
    expect(
      HomeRequirements.safeParse({ ...full, floors: { count: 3, layout: 'g_plus' } }).success,
    ).toBe(false);
  });

  it('a duplex has exactly two floors', () => {
    expect(
      HomeRequirements.safeParse({ ...empty, floors: { count: 3, layout: 'duplex' } }).success,
    ).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...empty, floors: { count: 2, layout: 'duplex' } }).success,
    ).toBe(true);
  });

  it('caps wishes at 10 of 1 to 200 characters', () => {
    expect(HomeRequirements.safeParse({ ...empty, wishes: ['x'.repeat(200)] }).success).toBe(true);
    expect(HomeRequirements.safeParse({ ...empty, wishes: ['x'.repeat(201)] }).success).toBe(false);
    expect(HomeRequirements.safeParse({ ...empty, wishes: [''] }).success).toBe(false);
    expect(
      HomeRequirements.safeParse({ ...empty, wishes: Array.from({ length: 11 }, () => 'a') })
        .success,
    ).toBe(false);
  });

  it('rejects a source for an unknown field', () => {
    expect(
      HomeRequirements.safeParse({
        ...empty,
        sources: { garden: { kind: 'assumed', quote: null } },
      }).success,
    ).toBe(false);
  });
});

describe('vastu_preferences ids (BF-191, 0.75.0)', () => {
  it('takes the old PL-VASTU ids and the VR ids, and refuses other strings', () => {
    const base = HomeRequirements.parse(full);
    for (const ids of [['PL-VASTU-01'], ['VR-ROOM-05', 'VR-ENT-01'], []])
      expect(HomeRequirements.safeParse({ ...base, vastu_preferences: ids }).success).toBe(true);
    for (const bad of ['kitchen', 'VR-ROOM', 'VR-FOO-01'])
      expect(HomeRequirements.safeParse({ ...base, vastu_preferences: [bad] }).success, bad).toBe(
        false,
      );
  });
});

describe('RequirementPatch', () => {
  it('takes any value field with its quotes', () => {
    expect(
      RequirementPatch.safeParse({
        parking_cars: 2,
        elder_bedroom_ground: true,
        quotes: [
          { field: 'parking_cars', quote: 'parking for two cars' },
          { field: 'elder_bedroom_ground', quote: 'room for my parents downstairs' },
        ],
      }).success,
    ).toBe(true);
    expect(RequirementPatch.safeParse({ quotes: [] }).success).toBe(true);
  });

  it('never carries sources or the schema tag, and is strict', () => {
    expect(RequirementPatch.safeParse({ quotes: [], sources: {} }).success).toBe(false);
    expect(RequirementPatch.safeParse({ quotes: [], schema: 'home-req-1' }).success).toBe(false);
    expect(RequirementPatch.safeParse({ quotes: [], x_mm: 1 }).success).toBe(false);
  });

  it('caps quotes at 20', () => {
    const quotes = Array.from({ length: 21 }, () => ({ field: 'home', quote: 'flat' }));
    expect(RequirementPatch.safeParse({ quotes }).success).toBe(false);
  });
});

describe('Lock and DesignContext (BF-070, 0.76.0)', () => {
  const at = '2026-11-14T10:00:00.000Z';
  const roomLock = {
    id: 'lock-1',
    kind: 'room',
    room_id: 'room3',
    room_type: 'pooja',
    zone: 'ne',
    level_id: 'l1',
    label: 'Keep the Pooja room',
    quote: 'keep the pooja room',
    created_at: at,
  };
  const wallsLock = {
    id: 'lock-2',
    kind: 'outer_walls',
    label: 'Keep the outside walls',
    quote: null,
    created_at: at,
  };

  it('accepts a room lock with id, type, zone and floor, and an outer walls lock', () => {
    expect(Lock.safeParse(roomLock).success).toBe(true);
    expect(Lock.safeParse({ ...roomLock, kind: 'room_size', zone: 'unknown' }).success).toBe(true);
    expect(Lock.safeParse(wallsLock).success).toBe(true);
    expect(Lock.safeParse({ ...wallsLock, kind: 'plot' }).success).toBe(true);
  });

  it('refuses a room lock without its type, zone or floor, and a plot lock naming a room', () => {
    for (const k of ['room_id', 'room_type', 'zone', 'level_id']) {
      const l: Record<string, unknown> = { ...roomLock };
      delete l[k];
      expect(Lock.safeParse(l).success, k).toBe(false);
    }
    expect(Lock.safeParse({ ...wallsLock, room_id: 'room3' }).success).toBe(false);
  });

  it('refuses coordinates, unknown keys, an unknown kind and the old shell shape', () => {
    expect(Lock.safeParse({ ...roomLock, x_mm: 1 }).success).toBe(false);
    expect(Lock.safeParse({ ...roomLock, kind: 'garden' }).success).toBe(false);
    expect(Lock.safeParse({ ...roomLock, zone: 'centre' }).success).toBe(false);
    expect(Lock.safeParse({ id: 'l', what: 'plot', created_from: null }).success).toBe(false);
  });

  const context = {
    project_id: 'abc123',
    requirements: full,
    locks: [roomLock],
    level_id: 'l1',
    selection: [{ id: 'room3', kind: 'room' }],
    summary: {
      facing: 'east',
      levels: [{ id: 'l1', name: 'Ground floor' }],
      rooms: [
        {
          id: 'room3',
          level_id: 'l1',
          type: 'pooja',
          name: 'Pooja',
          size: '5 ft x 6 ft',
          area: '30 sq ft',
          zone: 'ne',
          neighbours: ['room2'],
          outer_sides: ['north', 'east'],
        },
      ],
      truncated: false,
    },
    summary_error: null,
    turns: [{ from: 'person', text: 'keep the pooja room', result_kind: null }],
    units: 'imperial',
    vastu: { mode: 'practical', preferences: [] },
  };

  it('DesignContext holds every spec 07 section 3 field', () => {
    expect(DesignContext.safeParse(context).success).toBe(true);
    expect(
      DesignContext.safeParse({ ...context, summary: null, summary_error: 'No plan yet.' }).success,
    ).toBe(true);
  });

  it('DesignContext refuses raw geometry, more than six turns and unknown keys', () => {
    expect(DesignContext.safeParse({ ...context, plan: {} }).success).toBe(false);
    const room = { ...context.summary.rooms[0], x_mm: 10 };
    expect(
      DesignContext.safeParse({ ...context, summary: { ...context.summary, rooms: [room] } })
        .success,
    ).toBe(false);
    const turns = Array.from({ length: 7 }, () => context.turns[0]);
    expect(DesignContext.safeParse({ ...context, turns }).success).toBe(false);
    expect(DesignContext.safeParse({ ...context, selection: ['room3'] }).success).toBe(false);
  });
});

describe('InterpretResult', () => {
  const ok = (v: unknown) => InterpretResult.safeParse(v).success;

  it('accepts each branch', () => {
    expect(
      ok({
        kind: 'requirements',
        reader: 'rule',
        patch: { parking_cars: 1, quotes: [{ field: 'parking_cars', quote: 'one car' }] },
        quotes: ['one car'],
      }),
    ).toBe(true);
    expect(
      ok({
        kind: 'commands',
        reader: 'model',
        commands: [{ name: 'set_facing', args: { facing: 'east', quote: 'east facing' } }],
        summary: 'Set the facing to east',
      }),
    ).toBe(true);
    expect(
      ok({
        kind: 'question',
        reader: 'rule',
        question: 'How many cars should the parking fit?',
        slot: 'parking_cars',
        options: [
          { id: 'one', label: 'One', patch: { parking_cars: 1, quotes: [] } },
          { id: 'two', label: 'Two' },
        ],
      }),
    ).toBe(true);
    expect(
      ok({
        kind: 'answer',
        reader: 'rule',
        text: 'A pooja room faces east.',
        sources: ['PL-VASTU-01'],
      }),
    ).toBe(true);
    expect(
      ok({
        kind: 'refusal',
        reader: 'rule',
        reason: 'structural',
        message: 'A structural engineer decides beam sizes.',
      }),
    ).toBe(true);
    expect(ok({ kind: 'not_understood', reader: 'rule', suggestions: [] })).toBe(true);
  });

  it('rejects a branch without reader', () => {
    expect(ok({ kind: 'not_understood', suggestions: ['Add a pooja room'] })).toBe(false);
    expect(ok({ kind: 'answer', text: 'Yes', sources: [] })).toBe(false);
  });

  it('caps question options at 6 and suggestions at 3', () => {
    const options = Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, label: `Option ${i}` }));
    expect(ok({ kind: 'question', reader: 'rule', question: 'Which?', options })).toBe(false);
    expect(
      ok({ kind: 'question', reader: 'rule', question: 'Which?', options: options.slice(0, 6) }),
    ).toBe(true);
    expect(ok({ kind: 'not_understood', reader: 'rule', suggestions: ['a', 'b', 'c', 'd'] })).toBe(
      false,
    );
  });

  it('caps answer text at 2,000 characters and sources at 10', () => {
    expect(ok({ kind: 'answer', reader: 'rule', text: 'x'.repeat(2_001), sources: [] })).toBe(
      false,
    );
    expect(
      ok({
        kind: 'answer',
        reader: 'rule',
        text: 'Yes',
        sources: Array.from({ length: 11 }, (_, i) => `r${i}`),
      }),
    ).toBe(false);
  });

  it('rejects a command list that is empty or over the limit, and an unknown tool', () => {
    const call = { name: 'set_facing', args: { facing: 'east', quote: 'east' } };
    expect(ok({ kind: 'commands', reader: 'rule', commands: [], summary: 's' })).toBe(false);
    expect(
      ok({ kind: 'commands', reader: 'rule', commands: Array(9).fill(call), summary: 's' }),
    ).toBe(false);
    expect(
      ok({
        kind: 'commands',
        reader: 'rule',
        commands: [{ name: 'draw_wall', args: { x_mm: 1 } }],
        summary: 's',
      }),
    ).toBe(false);
  });

  it('rejects an unknown refusal reason and an unknown reader', () => {
    expect(RefusalReason.options).toHaveLength(6);
    expect(ok({ kind: 'refusal', reader: 'rule', reason: 'price', message: 'No' })).toBe(false);
    expect(ok({ kind: 'not_understood', reader: 'ai', suggestions: [] })).toBe(false);
  });
});

describe('PlanInterpretRequest and PlanInterpretResponse (BF-110, 0.96.0)', () => {
  const context = {
    project_id: null,
    requirements: empty,
    locks: [],
    level_id: null,
    selection: [],
    summary: null,
    summary_error: null,
    turns: [],
    units: 'imperial',
    vastu: { mode: 'off', preferences: [] },
  };

  it('accepts the words, a purpose and a design context, and caps the text', () => {
    expect(DesignContext.safeParse(context).success).toBe(true);
    for (const purpose of ['brief', 'edit', 'explain'])
      expect(PlanInterpretRequest.safeParse({ text: '3 BHK', purpose, context }).success).toBe(
        true,
      );
    const long = 'x'.repeat(PLAN_INTERPRET_TEXT_MAX + 1);
    expect(PlanInterpretRequest.safeParse({ text: long, purpose: 'brief', context }).success).toBe(
      false,
    );
    expect(PlanInterpretRequest.safeParse({ text: '  ', purpose: 'brief', context }).success).toBe(
      false,
    );
    expect(PlanInterpretRequest.safeParse({ text: 'hi', purpose: 'render', context }).success).toBe(
      false,
    );
    // No raw geometry and no extra keys: a plan is never accepted.
    expect(
      PlanInterpretRequest.safeParse({ text: 'hi', purpose: 'edit', context, walls: [] }).success,
    ).toBe(false);
    expect(
      PlanInterpretRequest.safeParse({
        text: 'why',
        purpose: 'explain',
        context,
        rule_ids: ['RM-02'],
      }).success,
    ).toBe(true);
  });

  it('the rule-based and model answers share one shape, told apart only by reader', () => {
    const shapes: InterpretResult[] = [
      { kind: 'not_understood', reader: 'rule', suggestions: [] },
      { kind: 'answer', reader: 'model', text: 'Because.', sources: ['RM-02'] },
      { kind: 'refusal', reader: 'rule', reason: 'injection', message: 'No.' },
    ];
    for (const result of shapes) {
      const fallback = result.reader === 'rule' ? { fallback: 'switch_off' } : {};
      expect(
        PlanInterpretResponse.safeParse({ result, reader: result.reader, ...fallback }).success,
      ).toBe(true);
      const other = result.reader === 'rule' ? 'model' : 'rule';
      expect(PlanInterpretResponse.safeParse({ result, reader: other }).success).toBe(false);
    }
    expect(
      PlanInterpretResponse.safeParse({
        result: shapes[1],
        reader: 'model',
        fallback: 'error',
      }).success,
    ).toBe(false);
  });
});
