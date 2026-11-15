import type { Lock, PlanScene, PlanToolCall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { roomId } from './__fixtures__/lock-plans';
import {
  APART_DOORS,
  APART_HOUSE,
  buildRoomHouse,
  TWIN_DOORS,
  TWIN_HOUSE,
} from './__fixtures__/room-plans';
import { analysePlan } from './analyse';
import { regressionCases } from './benchmark/regression';
import { applyPlanCommands } from './commands';
import { runDesign, startDesignHistory, undoDesign } from './design-history';
import { generateHome } from './generate-home';
import { lockFromRef } from './locks';
import { roomNeighbours } from './room-ops';
import { checkToolStep, type CheckToolStepOptions, type CheckToolStepResult } from './tool-step';
import { PLAN_TOOL_COMMANDS, PLAN_TRUST_COMMANDS } from './tools';

/**
 * BF-071 section 15: every room tool through the validation order (`checkToolStep`): a passing
 * case, a case per failure reason, and an undo round trip that restores the exact plan JSON.
 */

const AT = '2026-11-15T10:00:00.000Z';
const house = buildRoomHouse();
const len = (value: number, quote: string) => ({ value, unit: 'ft' as const, quote });

function run(
  plan: PlanScene,
  call: unknown,
  said: string,
  opts: CheckToolStepOptions = {},
): CheckToolStepResult {
  return checkToolStep(call, plan, said, opts);
}

function ok(r: CheckToolStepResult) {
  if (!r.ok) throw new Error(`expected ok, got ${r.stage}: ${r.detail}`);
  return r;
}

function fail(r: CheckToolStepResult) {
  if (r.ok) throw new Error(`expected a refusal, got: ${r.summary}`);
  return r;
}

/** The commands are the tool's listed engine commands, never a trust command; applying and
 * undoing them as one step restores the exact plan. */
function roundTrip(
  plan: PlanScene,
  call: PlanToolCall,
  r: ReturnType<typeof ok>,
  locks: Lock[] = [],
) {
  for (const c of r.commands) {
    expect(PLAN_TOOL_COMMANDS[call.name], `${call.name} ${c.type}`).toContain(c.type);
    expect(PLAN_TRUST_COMMANDS).not.toContain(c.type);
  }
  const h0 = startDesignHistory(plan, locks);
  const done = runDesign(h0, { commands: r.commands, lock_changes: r.lock_changes });
  expect(done.ok).toBe(true);
  if (!done.ok) return;
  expect(done.history.past).toHaveLength(1);
  expect(JSON.stringify(done.history.present.plan)).toBe(JSON.stringify(r.after));
  const back = undoDesign(done.history);
  expect(JSON.stringify(back.present.plan)).toBe(JSON.stringify(plan));
  expect(back.present.locks).toEqual(locks);
}

function lockOn(plan: PlanScene, name: string, id = 'lock-1'): Lock {
  const made = lockFromRef(plan, { name }, `keep ${name.toLowerCase()}`, {
    id,
    created_at: AT,
  });
  if (!made.ok) throw new Error('no lock');
  return made.lock;
}

const area = (plan: PlanScene, name: string) =>
  analysePlan(plan).rooms.find((g) => g.room.name === name)?.net_area_mm2 ?? 0;

// ---------------------------------------------------------------------------------------------

describe('BF-071 add_room', () => {
  it('adds a study next to the living room at the target size, marked as a guess', () => {
    const call = { name: 'add_room', args: { type: 'study', near: { type: 'living' } } } as const;
    const r = ok(run(house, call, 'add a study next to the living room'));
    expect(r.summary).toMatch(
      /^Added a study next to the living, \d+ ft( \d+ in)? x \d+ ft( \d+ in)? \(Tatva's guess, please check\)\.$/,
    );
    expect(r.numbers.every((n) => n.provenance === 'ai_estimate')).toBe(true);
    const study = r.after.rooms.find((x) => x.type === 'study')!;
    const an = analysePlan(r.after);
    expect(roomNeighbours(an, study.id).map((n) => n.id)).toContain(roomId(house, 'Living'));
    // What else moves: the living room gives the space.
    expect(
      r.proposal!.tradeoffs!.some((t) => /^Living becomes about \d+ sq ft smaller\.$/.test(t)),
    ).toBe(true);
    expect(r.proposal!.apply_blocked).toBeUndefined();
    roundTrip(house, call, r);
  });

  it('uses the size the person stated, in their units', () => {
    const call = {
      name: 'add_room',
      args: {
        type: 'study',
        size: { width: len(12, '12 ft'), depth: len(10, '10 ft') },
        near: { type: 'living' },
      },
    } as const;
    const r = ok(run(house, call, 'add a 12 ft by 10 ft study next to the living room'));
    expect(r.summary).toBe('Added a study next to the living, 12 ft x 10 ft.');
    expect(r.numbers.filter((n) => n.provenance === 'user').map((n) => n.value)).toEqual([
      3_658, 3_048,
    ]);
    roundTrip(house, call, r);
  });

  it('says when there is no space without making another room too small', () => {
    const r = fail(
      run(
        house,
        { name: 'add_room', args: { type: 'study', near: { name: 'Bathroom 2' } } },
        'add a study next to bathroom 2',
      ),
    );
    expect(r.reason_kind).toBe('no_space');
    expect(r.stage).toBe('geometry');
    expect(r.detail).toBe(
      'There is no space for a study next to Bathroom 2 without making another room too small.',
    );
  });

  it('refuses a stated size under the minimum, and an unquoted size', () => {
    const small = fail(
      run(
        house,
        {
          name: 'add_room',
          args: {
            type: 'study',
            size: { width: len(10, '10 ft'), depth: len(9, '9 ft') },
            near: { type: 'living' },
          },
        },
        'add a 10 ft by 9 ft study next to the living room',
      ),
    );
    expect(small.detail).toBe(
      'A study of 10 ft x 9 ft is smaller than the minimum size the checks use.',
    );
    const invented = fail(
      run(
        house,
        {
          name: 'add_room',
          args: {
            type: 'study',
            size: { width: len(12, '12 ft'), depth: len(10, '10 ft') },
            near: { type: 'living' },
          },
        },
        'add a study next to the living room',
      ),
    );
    expect(invented.reason_kind).toBe('invented_number');
  });

  it('asks which room for an ambiguous reference, through refs.ts, and names an unknown room', () => {
    const amb = fail(
      run(
        house,
        { name: 'add_room', args: { type: 'study', near: { type: 'bedroom' } } },
        'add a study near the bedroom',
      ),
    );
    expect(amb.reason_kind).toBe('ambiguous');
    expect(amb.stage).toBe('reference');
    expect(amb.question?.text).toBe('Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?');
    const none = fail(
      run(
        house,
        { name: 'add_room', args: { type: 'pooja', near: { name: 'Study' } } },
        'add a pooja near the study',
      ),
    );
    expect(none.reason_kind).toBe('unknown_room');
    expect(none.detail).toBe('I could not find a room called Study.');
  });

  it('never cuts a kept room, and a zone needs the facing', () => {
    const lock = lockOn(house, 'Living');
    const r = run(
      house,
      { name: 'add_room', args: { type: 'study', near: { type: 'living' } } },
      'add a study next to the living room',
      { locks: [lock] },
    );
    if (r.ok) expect(area(r.after, 'Living')).toBe(area(house, 'Living'));
    else expect(r.reason_kind).toBe('no_space');
    const noFacing = { ...house, facing: null };
    const q = fail(
      run(
        noFacing,
        { name: 'add_room', args: { type: 'pooja', near: 'ne' } },
        'add a pooja in the north east',
      ),
    );
    expect(q.question?.text).toBe('Which way does the front of the house face?');
  });
});

describe('BF-071 remove_room', () => {
  it('joins the store to the kitchen when asked', () => {
    const call = {
      name: 'remove_room',
      args: { room: { name: 'Store' }, merge_into: { type: 'kitchen' } },
    } as const;
    const r = ok(run(house, call, 'remove the store and join it to the kitchen'));
    expect(r.summary).toBe('Removed the store and joined its space to the kitchen.');
    expect(r.after.rooms.some((x) => x.name === 'Store')).toBe(false);
    expect(area(r.after, 'Kitchen')).toBeGreaterThan(area(house, 'Kitchen'));
    expect(r.proposal!.tradeoffs).toContain('Kitchen becomes 4 ft 11 in deeper.');
    roundTrip(house, call, r);
  });

  it('joins a room to the neighbour sharing the longest wall', () => {
    const call = { name: 'remove_room', args: { room: { type: 'dining' } } } as const;
    const r = ok(run(house, call, 'remove the dining'));
    expect(r.summary).toBe('Removed the dining and joined its space to the living.');
    roundTrip(house, call, r);
  });

  it('asks when two neighbours share walls of the same length', () => {
    const r = fail(
      run(house, { name: 'remove_room', args: { room: { name: 'Store' } } }, 'remove the store'),
    );
    expect(r.reason_kind).toBe('ambiguous');
    expect(r.question?.text).toBe(
      'Join the space of the store to which room: Kitchen or Bedroom 2?',
    );
    expect(r.question?.options.map((o) => o.label)).toEqual(['Kitchen', 'Bedroom 2']);
  });

  it('refuses a room that does not share a wall, an unknown room and a kept room', () => {
    const apart = fail(
      run(
        house,
        { name: 'remove_room', args: { room: { name: 'Store' }, merge_into: { type: 'living' } } },
        'join the store to the living',
      ),
    );
    expect(apart.detail).toBe('The store and the living do not share a wall.');
    const none = fail(
      run(house, { name: 'remove_room', args: { room: { name: 'Study' } } }, 'remove the study'),
    );
    expect(none.reason_kind).toBe('unknown_room');
    const kept = fail(
      run(
        house,
        { name: 'remove_room', args: { room: { name: 'Store' }, merge_into: { type: 'kitchen' } } },
        'remove the store',
        { locks: [lockOn(house, 'Store')] },
      ),
    );
    expect(kept.stage).toBe('lock');
    expect(kept.detail).toBe('This would remove the Store, which you asked to keep.');
    expect(kept.proposal?.blocked_reason).toBe('lock');
  });

  it('leaves an open area when no room can take the space', () => {
    const one = buildRoomHouse([TWIN_HOUSE[0]!], []);
    const call = { name: 'remove_room', args: { room: { type: 'living' } } } as const;
    const r = ok(run(one, call, 'remove the living room'));
    expect(r.summary).toBe('Removed the living and left its space as an open area.');
    roundTrip(one, call, r);
  });
});

describe('BF-071 move_room', () => {
  const twin = buildRoomHouse(TWIN_HOUSE, TWIN_DOORS);

  it('swaps with a room of similar size in the target zone', () => {
    const call = { name: 'move_room', args: { room: { name: 'Bedroom 1' }, to: 'se' } } as const;
    const r = ok(run(twin, call, 'move bedroom 1 to the south east'));
    expect(r.summary).toBe('Moved Bedroom 1 to the south-east, swapping places with Bedroom 2.');
    expect(r.commands.map((c) => c.type)).toEqual(['swap_rooms']);
    roundTrip(twin, call, r);
  });

  it('re-slices the target area when no room there is a similar size, keeping the area', () => {
    const call = { name: 'move_room', args: { room: { type: 'pooja' }, to: 'nw' } } as const;
    const r = ok(run(house, call, 'move the pooja to the north west'));
    expect(r.summary).toMatch(/^Moved the pooja to the north-west; its old space joins /);
    const before = area(house, 'Pooja');
    const after = area(r.after, 'Pooja');
    expect(Math.abs(after - before)).toBeLessThanOrEqual(before * 0.1);
    expect(r.after.rooms.filter((x) => x.type === 'pooja')).toHaveLength(1);
    roundTrip(house, call, r);
  });

  it('says when the room is already there, or when it cannot move', () => {
    const there = fail(
      run(
        house,
        { name: 'move_room', args: { room: { type: 'pooja' }, to: 'ne' } },
        'move the pooja to the north east',
      ),
    );
    expect(there.detail).toBe('The pooja is already in the north-east.');
    const big = fail(
      run(
        house,
        { name: 'move_room', args: { room: { type: 'living' }, to: 'se' } },
        'move the living room to the south east',
      ),
    );
    expect(big.reason_kind).toBe('no_space');
    expect(big.detail).toBe(
      'There is no room of a similar size in the south-east to swap with, and no space to move the living without making another room too small.',
    );
  });

  it('refuses to move a kept room, and asks for the facing for a compass zone', () => {
    const kept = fail(
      run(
        twin,
        { name: 'move_room', args: { room: { name: 'Bedroom 1' }, to: 'se' } },
        'move bedroom 1 to the south east',
        {
          locks: [lockOn(twin, 'Bedroom 1')],
        },
      ),
    );
    expect(kept.reason_kind).toBe('lock');
    expect(kept.detail).toBe('This would move Bedroom 1, which you asked to keep.');
    const q = fail(
      run(
        { ...twin, facing: null },
        { name: 'move_room', args: { room: { name: 'Bedroom 1' }, to: { towards: 'east' } } },
        'move bedroom 1 east',
      ),
    );
    expect(q.question?.text).toBe('Which way does the front of the house face?');
  });
});

describe('BF-071 resize_room_by', () => {
  it('moves one side by the stated length; the neighbour across it gives the space', () => {
    const call = {
      name: 'resize_room_by',
      args: { room: { name: 'Bedroom 2' }, side: 'west', change: 'grow', by: len(1, '1 ft') },
    } as const;
    const r = ok(run(house, call, 'make bedroom 2 1 ft bigger on the west'));
    expect(r.summary).toBe('Bedroom 2 grows by 1 ft on its west side.');
    expect(r.proposal!.tradeoffs).toEqual(['Passage becomes 1 ft narrower.']);
    roundTrip(house, call, r);
  });

  it('blocks moving a length the person gave until they confirm it', () => {
    const call = {
      name: 'resize_room_by',
      args: { room: { name: 'Bedroom 2' }, side: 'both', change: 'grow', by: len(2, '2 ft') },
    } as const;
    const blocked = fail(run(house, call, 'make bedroom 2 2 ft wider'));
    expect(blocked.stage).toBe('measured_length');
    expect(blocked.proposal?.blocked_reason).toBe('measured_length');
    expect(blocked.proposal?.apply_blocked).toMatch(
      /^This would change the \d+ ft( \d+ in)? wall length you gave\. Confirm to go ahead\.$/,
    );
    expect(blocked.proposal?.measured_lengths?.length).toBeGreaterThan(0);
    expect(blocked.proposal?.measured_lengths?.[0]?.source).toBe('user');
    const confirmed = ok(run(house, call, 'make bedroom 2 2 ft wider', { confirm_measured: true }));
    expect(confirmed.commands).toHaveLength(2);
    expect(confirmed.summary).toBe(
      'Bedroom 2 grows by 2 ft in width, half on its east side and half on its west side.',
    );
    roundTrip(house, call, confirmed);
  });

  it('refuses to make a room smaller than its minimum', () => {
    const r = fail(
      run(
        house,
        {
          name: 'resize_room_by',
          args: {
            room: { name: 'Bedroom 3' },
            side: 'north',
            change: 'shrink',
            by: len(1, '1 ft'),
          },
        },
        'make bedroom 3 1 ft smaller',
      ),
    );
    expect(r.stage).toBe('geometry');
    expect(r.detail).toBe(
      'This would make Bedroom 3 smaller than the minimum size the checks use.',
    );
  });

  it('is blocked by a lock, lists the locks checked, and refuses an unquoted length', () => {
    const lock = lockOn(house, 'Passage');
    const r = fail(
      run(
        house,
        {
          name: 'resize_room_by',
          args: { room: { name: 'Bedroom 2' }, side: 'west', change: 'grow', by: len(1, '1 ft') },
        },
        'make bedroom 2 1 ft bigger on the west',
        { locks: [lock] },
      ),
    );
    expect(r.stage).toBe('lock');
    expect(r.reason_kind).toBe('lock');
    expect(r.proposal?.blocked_reason).toBe('lock');
    expect(r.proposal?.locks_checked).toEqual(['Keep the Passage']);
    const invented = fail(
      run(
        house,
        {
          name: 'resize_room_by',
          args: { room: { name: 'Bedroom 2' }, side: 'west', change: 'grow', by: len(3, '3 ft') },
        },
        'make bedroom 2 bigger',
      ),
    );
    expect(invented.reason_kind).toBe('invented_number');
  });
});

describe('BF-071 add_bathroom_to', () => {
  it('carves an attached bathroom with a door to the room', () => {
    const call = { name: 'add_bathroom_to', args: { room: { name: 'Bedroom 1' } } } as const;
    const r = ok(run(house, call, 'add a bathroom to bedroom 1'));
    expect(r.summary).toMatch(
      /^Added an attached bathroom to Bedroom 1, 6 ft 11 in x 6 ft 11 in \(Tatva's guess, please check\)/,
    );
    const bath = r.after.rooms.find((x) => !house.rooms.some((y) => y.id === x.id))!;
    expect(bath.type).toBe('bathroom');
    expect(bath.name).toBe('Bathroom 3');
    const an = analysePlan(r.after);
    const door = an.openings.find(
      (o) =>
        o.opening.kind === 'door' &&
        o.sides.includes(bath.id) &&
        o.sides.includes(roomId(house, 'Bedroom 1')),
    );
    expect(door).toBeDefined();
    roundTrip(house, call, r);
  });

  it('says when neither the room nor a neighbour can give the space', () => {
    const r = fail(
      run(
        house,
        { name: 'add_bathroom_to', args: { room: { name: 'Bedroom 3' } } },
        'add a bathroom to bedroom 3',
      ),
    );
    expect(r.reason_kind).toBe('no_space');
    expect(r.detail).toBe(
      'There is no space for an attached bathroom to Bedroom 3 without making a room smaller than the minimum size the checks use.',
    );
    const none = fail(
      run(
        house,
        { name: 'add_bathroom_to', args: { room: { name: 'Bedroom 9' } } },
        'add a bathroom to bedroom 9',
      ),
    );
    expect(none.reason_kind).toBe('unknown_room');
  });
});

describe('BF-071 set_kitchen_open', () => {
  const said = 'open the kitchen to the dining';
  it('opens the shared wall, and closes it again with a door', () => {
    const call = {
      name: 'set_kitchen_open',
      args: { open: true, quote: 'open the kitchen' },
    } as const;
    const r = ok(run(house, call, said));
    expect(r.summary).toBe('Kitchen is now open to the dining.');
    const an = analysePlan(r.after);
    const wide = an.openings.find((o) => o.opening.kind === 'opening');
    expect(wide?.opening.width_mm).toBe(1_300);
    roundTrip(house, call, r);
    const close = {
      name: 'set_kitchen_open',
      args: { open: false, quote: 'close the kitchen' },
    } as const;
    const c = ok(run(r.after, close, 'close the kitchen off'));
    expect(c.summary).toBe('Kitchen is now closed off from the dining, with a door between them.');
    roundTrip(r.after, close, c);
  });

  it('refuses when they share no wall, when already open, and without the words', () => {
    const apart = buildRoomHouse(APART_HOUSE, APART_DOORS);
    const r = fail(
      run(
        apart,
        { name: 'set_kitchen_open', args: { open: true, quote: 'open the kitchen' } },
        said,
      ),
    );
    expect(r.detail).toBe('The kitchen and dining do not share a wall.');
    const opened = ok(
      run(
        house,
        { name: 'set_kitchen_open', args: { open: true, quote: 'open the kitchen' } },
        said,
      ),
    );
    const again = fail(
      run(
        opened.after,
        { name: 'set_kitchen_open', args: { open: true, quote: 'open the kitchen' } },
        said,
      ),
    );
    expect(again.detail).toBe('The kitchen is already open to the dining.');
    const words = fail(
      run(
        house,
        { name: 'set_kitchen_open', args: { open: true, quote: 'knock it through' } },
        said,
      ),
    );
    expect(words.reason_kind).toBe('ungrounded');
  });
});

describe('BF-071 add_parking', () => {
  const c = regressionCases().find((x) => x.id === 'large-40x60-north')!;
  const g = generateHome(c.brief, c.site, { strict: true });
  if (!g.ok) throw new Error('expected options');
  const plan = g.options[0]!.scene;
  const top = Math.min(...plan.site!.plot.map((p) => p.y_mm));
  // A plot 6 m deeper at the road: the house is unchanged.
  const deeper: PlanScene = {
    ...plan,
    site: {
      ...plan.site!,
      plot: plan.site!.plot.map((p) => (p.y_mm === top ? { ...p, y_mm: p.y_mm - 6_000 } : p)),
    },
  };

  it('adds a car porch at the road edge when parkingFit says it fits', () => {
    const call = { name: 'add_parking', args: { cars: 1, quote: 'a car' } } as const;
    const r = ok(run(deeper, call, 'add parking for a car'));
    expect(r.summary).toBe(
      'Added a car porch for one car at the road side, about 9 ft by 18 ft inside.',
    );
    const porch = r.after.rooms.find((x) => x.name === 'Car porch')!;
    const gp = analysePlan(r.after).rooms.find((x) => x.room.id === porch.id)!;
    expect(gp.least_width_mm).toBeGreaterThanOrEqual(2_750);
    expect(r.commands.map((x) => x.type)).toEqual(['add_rect_room', 'add_opening']);
    roundTrip(deeper, call, r);
  });

  it("refuses with parkingFit's reason and numbers when it does not fit", () => {
    const r = fail(
      run(
        plan,
        { name: 'add_parking', args: { cars: 1, quote: 'a car' } },
        'add parking for a car',
      ),
    );
    expect(r.reason_kind).toBe('no_space');
    expect(r.detail).toBe(
      'A car needs an open space about 18 ft deep from the road; the deepest open space in front of this house is about 10 ft.',
    );
  });

  it('blocks a porch that adds an Important issue, and refuses an unstated car count', () => {
    const two = fail(
      run(
        deeper,
        { name: 'add_parking', args: { cars: 2, quote: '2 cars' } },
        'parking for 2 cars',
      ),
    );
    expect(two.stage).toBe('hard_check');
    expect(two.proposal?.blocked_reason).toBe('new_important_issue');
    expect(two.detail).toMatch(/^This would add an Important issue: Ground coverage/);
    const invented = fail(
      run(deeper, { name: 'add_parking', args: { cars: 2, quote: 'a car' } }, 'parking for a car'),
    );
    expect(invented.reason_kind).toBe('invented_number');
  });
});

describe('BF-071 set_room_finish', () => {
  it("changes one room's floor only; the plan style and other rooms stay", () => {
    const call = {
      name: 'set_room_finish',
      args: { room: { selected: true }, surface: 'floor', material_id: 'kota-stone' },
    } as const;
    const id = roomId(house, 'Bedroom 2');
    const r = ok(run(house, call, '', { selection: [id] }));
    expect(r.summary).toBe('Bedroom 2 floor: Kota stone. Other rooms and sizes do not change.');
    const room = r.after.rooms.find((x) => x.id === id)!;
    expect(room.finishes).toEqual({ floor: 'kota-stone', wall: null, ceiling: null });
    expect(r.after.style).toEqual(house.style);
    expect(JSON.stringify(r.after.rooms.filter((x) => x.id !== id))).toBe(
      JSON.stringify(house.rooms.filter((x) => x.id !== id)),
    );
    roundTrip(house, call, r);
    // A second surface keeps the first.
    const wall = ok(
      run(
        r.after,
        {
          name: 'set_room_finish',
          args: { room: { name: 'Bedroom 2' }, surface: 'wall', material_id: 'paint-olive' },
        },
        '',
      ),
    );
    expect(wall.after.rooms.find((x) => x.id === id)!.finishes).toEqual({
      floor: 'kota-stone',
      wall: 'paint-olive',
      ceiling: null,
    });
  });

  it("refuses a finish not in Tatva's list for that surface", () => {
    const r = fail(
      run(
        house,
        {
          name: 'set_room_finish',
          args: { room: { name: 'Bedroom 2' }, surface: 'floor', material_id: 'paint-olive' },
        },
        '',
      ),
    );
    expect(r.detail).toBe("That finish is not in Tatva's list.");
    const amb = fail(
      run(
        house,
        {
          name: 'set_room_finish',
          args: { room: { type: 'bathroom' }, surface: 'floor', material_id: 'kota-stone' },
        },
        '',
      ),
    );
    expect(amb.question?.text).toBe('Which bathroom: Bathroom 1 or Bathroom 2?');
  });
});

describe('BF-071 validation order', () => {
  it('refuses a call outside the closed list at the schema step', () => {
    const r = fail(
      run(house, { name: 'add_room', args: { type: 'study', near: { x_mm: 1, y_mm: 2 } } }, 'x'),
    );
    expect(r.stage).toBe('schema');
    expect(r.reason_kind).toBe('schema');
  });

  it('every failure leaves the plan unchanged', () => {
    const json = JSON.stringify(house);
    run(house, { name: 'remove_room', args: { room: { name: 'Store' } } }, 'remove the store');
    run(
      house,
      { name: 'add_room', args: { type: 'study', near: { name: 'Bathroom 2' } } },
      'add a study',
    );
    expect(JSON.stringify(house)).toBe(json);
    expect(applyPlanCommands(house, [])).toBe(house);
  });
});
