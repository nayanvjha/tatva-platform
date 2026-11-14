import type { Lock, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { buildHouse, HOUSE, OX, OY, type RectRoom, roomId } from './__fixtures__/lock-plans';
import { analysePlan } from './analyse';
import { applyPlanCommand, applyPlanCommands, type PlanCommand } from './commands';
import {
  checkLocks,
  checkLocksAcrossRegenerate,
  describeLock,
  lockFromRef,
  lockLabel,
  lockNotices,
  plotLockBreaches,
  removeLockQuestion,
  wholeLock,
} from './locks';

/** BF-070 (D-BF-0701, D-BF-0708): lock meanings, making locks, and locks across regenerate. */

const AT = '2026-11-14T10:00:00.000Z';
const house = buildHouse();
const id = (name: string, plan: PlanScene = house) => roomId(plan, name);

function roomLock(name: string, sizeOnly = false, plan: PlanScene = house): Lock {
  const r = lockFromRef(plan, { name }, `keep ${name.toLowerCase()}`, {
    id: sizeOnly ? 'lock-s' : 'lock-r',
    created_at: AT,
    size_only: sizeOnly,
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.lock;
}

const after = (...cs: PlanCommand[]) => applyPlanCommands(house, cs);
/** A wall on the outside of the house (an edge with the outside on one side). */
const outerWallId = analysePlan(house).edges.find((e) => e.faces.includes(-1))!.wall_id;

describe('lock labels and words (spec 06 section 6)', () => {
  it('reads as the spec says', () => {
    const pooja = roomLock('Pooja');
    expect(pooja.label).toBe('Keep the Pooja room');
    expect(roomLock('Bedroom 2', true).label).toBe('Keep the size of Bedroom 2');
    expect(lockLabel('outer_walls')).toBe('Keep the outside walls');
    expect(lockLabel('plot')).toBe('Keep the plot as it is');
    expect(removeLockQuestion(pooja, house)).toBe('Stop keeping the Pooja room?');
    expect(describeLock(pooja, house)).toBe('Keep the Pooja room');
  });
});

describe('room lock', () => {
  const lock = roomLock('Pooja');

  it('stores id, type, zone and floor', () => {
    expect(lock).toMatchObject({
      kind: 'room',
      room_id: id('Pooja'),
      room_type: 'pooja',
      zone: 'ne',
      level_id: house.levels[0]!.id,
      quote: 'keep pooja',
    });
  });

  it('holds when other rooms change, the room is renamed or a window is added', () => {
    expect(
      checkLocks(
        house,
        after({ type: 'move_room_side', id: id('Bedroom 3'), side: 'south', delta_mm: 300 }),
        [lock],
      ),
    ).toEqual([]);
    expect(
      checkLocks(house, after({ type: 'update_room', id: id('Pooja'), name: 'Mandir' }), [lock]),
    ).toEqual([]);
  });

  it('breaks when the room moves, changes type or is removed', () => {
    expect(
      checkLocks(
        house,
        after({ type: 'move_room_side', id: id('Pooja'), side: 'south', delta_mm: 200 }),
        [lock],
      ),
    ).toEqual([
      {
        lock_id: lock.id,
        kind: 'moved',
        message: 'This would move the Pooja room, which you asked to keep.',
      },
    ]);
    expect(
      checkLocks(house, after({ type: 'swap_rooms', a: id('Pooja'), b: id('Dining') }), [lock])[0]
        ?.kind,
    ).toBe('changed');
    expect(
      checkLocks(house, after({ type: 'remove_room', id: id('Pooja') }), [lock])[0],
    ).toMatchObject({
      kind: 'removed',
      message: 'This would remove the Pooja room, which you asked to keep.',
    });
  });

  it('a room built inside the kept room changes it', () => {
    const living = roomLock('Living');
    const inside = after({
      type: 'add_rect_room',
      x_mm: OX + 1_000,
      y_mm: OY + 1_000,
      w_mm: 1_200,
      h_mm: 1_200,
      name: 'Store 2',
      room_type: 'other',
    });
    expect(checkLocks(house, inside, [living])).toEqual([
      {
        lock_id: living.id,
        kind: 'changed',
        message: 'This would change the Living, which you asked to keep.',
      },
    ]);
  });

  it('a neighbour pushing the shared wall moves the room too', () => {
    const b = checkLocks(
      house,
      after({ type: 'move_room_side', id: id('Kitchen'), side: 'west', delta_mm: 300 }),
      [lock],
    );
    expect(b.map((x) => x.kind)).toEqual(['moved']);
  });

  it('a room no longer in the plan is reported, not blocked', () => {
    const gone = after({ type: 'remove_room', id: id('Pooja') });
    expect(lockNotices(gone, [lock])).toEqual([
      {
        lock_id: lock.id,
        kind: 'not_found',
        message: 'The Pooja room you asked to keep is no longer in the plan.',
      },
    ]);
    const next = applyPlanCommand(gone, { type: 'update_room', id: id('Kitchen'), name: 'Cook' });
    expect(checkLocks(gone, next, [lock])).toEqual([]);
  });
});

describe('room_size lock', () => {
  const lock = roomLock('Bedroom 2', true);

  it('holds when the room moves but keeps its size', () => {
    // A room standing on its own, moved as a whole.
    const yard = applyPlanCommand(house, {
      type: 'add_rect_room',
      x_mm: OX + 14_000,
      y_mm: OY,
      w_mm: 3_000,
      h_mm: 2_500,
      name: 'Garage',
      room_type: 'other',
    });
    const xs = new Set([OX + 14_000, OX + 17_000]);
    const nodes = yard.nodes.filter((n) => xs.has(n.x_mm)).map((n) => n.id);
    const moved = applyPlanCommand(yard, {
      type: 'move_elements',
      node_ids: nodes,
      dx_mm: 1_000,
      dy_mm: 500,
    });
    const size = roomLock('Garage', true, yard);
    expect(checkLocks(yard, moved, [size])).toEqual([]);
    expect(checkLocks(yard, moved, [roomLock('Garage', false, yard)])[0]?.kind).toBe('moved');
  });

  it('breaks when width or depth changes by more than 10 mm', () => {
    expect(
      checkLocks(
        house,
        after({ type: 'move_room_side', id: id('Bedroom 2'), side: 'west', delta_mm: 300 }),
        [lock],
      ),
    ).toEqual([
      {
        lock_id: lock.id,
        kind: 'resized',
        message: 'This would change the size of Bedroom 2, which you asked to keep.',
      },
    ]);
  });
});

describe('outer_walls lock', () => {
  const lock = wholeLock('outer_walls', 'keep the outside walls', { id: 'lock-w', created_at: AT });

  it('holds when inside walls move and a window is added to an outer wall', () => {
    const inside = after({ type: 'move_room_side', id: id('Pooja'), side: 'south', delta_mm: 200 });
    expect(checkLocks(house, inside, [lock])).toEqual([]);
    const win = applyPlanCommand(house, {
      type: 'add_opening',
      opening: {
        wall_id: outerWallId,
        kind: 'window',
        offset_mm: 500,
        width_mm: 600,
        height_mm: 1_200,
        sill_mm: 900,
        swing: 'none',
        side: 1,
      },
    });
    expect(checkLocks(house, win, [lock])).toEqual([]);
  });

  it('breaks when an outer wall moves, is removed, or a room grows past it', () => {
    const msg = 'This would change the outside walls, which you asked to keep.';
    expect(
      checkLocks(
        house,
        after({ type: 'move_room_side', id: id('Living'), side: 'west', delta_mm: 500 }),
        [lock],
      ),
    ).toEqual([{ lock_id: lock.id, kind: 'outer_walls', message: msg }]);
    expect(checkLocks(house, after({ type: 'remove_wall', id: outerWallId }), [lock])).toHaveLength(
      1,
    );
    const grown = after({
      type: 'add_rect_room',
      x_mm: house.nodes[0]!.x_mm - 3_000,
      y_mm: house.nodes[0]!.y_mm,
      w_mm: 3_000,
      h_mm: 3_000,
      name: 'Porch',
      room_type: 'other',
    });
    expect(checkLocks(house, grown, [lock])).toHaveLength(1);
  });
});

describe('plot lock', () => {
  const lock = wholeLock('plot', 'keep the plot', { id: 'lock-p', created_at: AT });

  it('breaks on a plot change, and refuses plot commands; north may still be set', () => {
    const set: PlanCommand = {
      type: 'set_plot',
      width_mm: 12_000,
      depth_mm: 15_000,
      source: 'user',
    };
    expect(checkLocks(house, after(set), [lock])).toEqual([
      {
        lock_id: lock.id,
        kind: 'plot',
        message: 'This would change the plot, which you asked to keep.',
      },
    ]);
    expect(plotLockBreaches([set], [lock])).toHaveLength(1);
    expect(plotLockBreaches([{ type: 'clear_plot' }], [lock])).toHaveLength(1);
    expect(plotLockBreaches([{ type: 'clear_site' }], [lock])).toHaveLength(1);
    expect(
      plotLockBreaches(
        [{ type: 'set_north', north: { bearing_deg: 30, source: 'user', note: null } }],
        [lock],
      ),
    ).toEqual([]);
    expect(checkLocks(house, after({ type: 'set_name', name: 'Home' }), [lock])).toEqual([]);
  });
});

describe('lockFromRef', () => {
  const opts = { id: 'lock-1', created_at: AT };

  it('locks the selected room, a type and a name', () => {
    const sel = lockFromRef(house, { selected: true }, 'keep this', {
      ...opts,
      selection: [id('Kitchen')],
    });
    expect(sel.ok && sel.lock.room_id).toBe(id('Kitchen'));
    const byType = lockFromRef(house, { type: 'pooja' }, 'keep the pooja room', opts);
    expect(byType.ok && byType.lock.label).toBe('Keep the Pooja room');
    const byName = lockFromRef(house, { name: 'Bedroom 2' }, 'keep bedroom 2', opts);
    expect(byName.ok && byName.lock.room_id).toBe(id('Bedroom 2'));
  });

  it('an ambiguous type returns a question, not a lock', () => {
    const r = lockFromRef(house, { type: 'bedroom' }, 'keep the bedroom', opts);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({
      kind: 'question',
      question: 'Which bedroom: Bedroom 1, Bedroom 2 or Bedroom 3?',
    });
    expect('lock' in r).toBe(false);
  });

  it('a missing room says so', () => {
    expect(lockFromRef(house, { name: 'Study' }, 'keep the study', opts)).toMatchObject({
      kind: 'not_found',
      message: 'I could not find a room called Study.',
    });
  });
});

describe('checkLocksAcrossRegenerate (D-BF-0708)', () => {
  const pooja = roomLock('Pooja');
  /** The same layout built in another order, so every room id differs. */
  const reordered = (rooms: readonly RectRoom[]) =>
    buildHouse([...rooms].reverse(), 'north', 'Option');

  it('"keep the pooja room" holds on an option with new room ids and the pooja room in the same zone', () => {
    const option = reordered(HOUSE);
    expect(id('Pooja', option)).not.toBe(id('Pooja'));
    const r = checkLocksAcrossRegenerate([pooja], house, option);
    expect(r.breaches).toEqual([]);
    expect(r.rebound[0]).toMatchObject({ id: pooja.id, room_id: id('Pooja', option), zone: 'ne' });
  });

  it('breaks when the option moves the pooja room to another zone, or drops it', () => {
    const swapped = HOUSE.map((r) =>
      r.name === 'Pooja'
        ? { ...r, name: 'Bathroom 1', type: 'bathroom' as const }
        : r.name === 'Bathroom 1'
          ? { ...r, name: 'Pooja', type: 'pooja' as const }
          : r,
    );
    expect(checkLocksAcrossRegenerate([pooja], house, reordered(swapped)).breaches).toEqual([
      {
        lock_id: pooja.id,
        kind: 'removed',
        message: 'This layout has no Pooja room in the north-east, which you asked to keep.',
      },
    ]);
    const dropped = HOUSE.filter((r) => r.name !== 'Pooja');
    expect(checkLocksAcrossRegenerate([pooja], house, reordered(dropped)).breaches).toHaveLength(1);
  });

  it('is ambiguous when two pooja rooms share the zone', () => {
    const two = HOUSE.map((r) =>
      r.name === 'Kitchen' ? { ...r, name: 'Pooja 2', type: 'pooja' as const } : r,
    );
    expect(checkLocksAcrossRegenerate([pooja], house, reordered(two)).breaches).toEqual([
      {
        lock_id: pooja.id,
        kind: 'ambiguous',
        message:
          'This layout has more than one Pooja room in the north-east, so Tatva cannot tell which one to keep.',
      },
    ]);
  });

  it('with no facing, matches the only room of the type on the floor', () => {
    const flat = buildHouse(HOUSE, null);
    const lock = roomLock('Pooja', false, flat);
    expect(lock.zone).toBe('unknown');
    const option = buildHouse([...HOUSE].reverse(), null);
    expect(checkLocksAcrossRegenerate([lock], flat, option).breaches).toEqual([]);
  });

  it('a size lock checks width and depth on the new room', () => {
    const size = roomLock('Pooja', true);
    const bigger = HOUSE.map((r) =>
      r.name === 'Pooja'
        ? { ...r, h: 1_200 }
        : r.name === 'Dining'
          ? { ...r, y: 1_200, h: 3_300 }
          : r,
    );
    expect(checkLocksAcrossRegenerate([size], house, reordered(HOUSE)).breaches).toEqual([]);
    expect(checkLocksAcrossRegenerate([size], house, reordered(bigger)).breaches[0]?.kind).toBe(
      'resized',
    );
  });
});
