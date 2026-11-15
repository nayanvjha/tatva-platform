import type { RoomType } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { overlaps } from '../../geometry';
import { applyPlanCommands } from '../commands';
import { createBlankPlan } from '../model';
import { buildRoomHouse } from '../__fixtures__/room-plans';
import { FURNISH_SETS, furnishRoom, placedFootprint } from './furnish';

function room(type: RoomType, w = 4_200, h = 3_900) {
  return applyPlanCommands(createBlankPlan('One room'), [
    { type: 'add_rect_room', x_mm: 0, y_mm: 0, w_mm: w, h_mm: h, name: 'Room A', room_type: type },
  ]);
}

describe('BF-091 furnishRoom', () => {
  it('is deterministic: the same plan gives the same commands and ids', () => {
    const p = buildRoomHouse();
    for (const r of p.rooms)
      expect(JSON.stringify(furnishRoom(p, r.id, 'standard'))).toBe(
        JSON.stringify(furnishRoom(p, r.id, 'standard')),
      );
  });

  it('places a set for every room type with one, without overlaps', () => {
    for (const type of Object.keys(FURNISH_SETS) as RoomType[]) {
      const p = room(type);
      const res = furnishRoom(p, p.rooms[0]!.id, 'standard');
      expect(res.no_set, type).toBeNull();
      expect(res.placed.length + res.unplaced.length + res.already.length, type).toBe(
        FURNISH_SETS[type]!.standard.length,
      );
      expect(res.placed.length, type).toBeGreaterThan(0);
      const polys = res.placed.map(placedFootprint);
      for (let i = 0; i < polys.length; i++)
        for (let j = i + 1; j < polys.length; j++)
          expect(overlaps(polys[i]!, polys[j]!), `${type} ${i} ${j}`).toBe(false);
      // The commands apply as one step.
      const after = applyPlanCommands(p, res.commands);
      expect(after.furniture).toHaveLength(res.placed.length);
    }
  });

  it('bedroom: bed, wardrobe, side table; minimal leaves the side table out', () => {
    const p = room('bedroom');
    const std = furnishRoom(p, p.rooms[0]!.id, 'standard');
    expect(std.placed.map((x) => x.item.category)).toEqual(['bed', 'wardrobe', 'side_table']);
    const min = furnishRoom(p, p.rooms[0]!.id, 'minimal');
    expect(min.placed.map((x) => x.item.category)).toEqual(['bed', 'wardrobe']);
  });

  it('lists every piece it could not place, with the reason, never skipping silently', () => {
    const p = room('master_bedroom', 2_000, 2_300);
    const res = furnishRoom(p, p.rooms[0]!.id, 'standard');
    expect(res.unplaced.length).toBeGreaterThan(0);
    for (const u of res.unplaced) expect(u.reason.length).toBeGreaterThan(10);
    expect(res.placed.length + res.unplaced.length).toBe(3);
  });

  it('leaves out a piece whose category is already there', () => {
    const p = room('living');
    const once = applyPlanCommands(p, furnishRoom(p, p.rooms[0]!.id, 'standard').commands);
    const twice = furnishRoom(once, once.rooms[0]!.id, 'standard');
    expect(twice.placed).toEqual([]);
    expect(twice.already.map((i) => i.category)).toEqual(['sofa', 'coffee_table', 'tv_unit']);
  });

  it('says so for a room type with no set', () => {
    const p = room('bathroom');
    expect(furnishRoom(p, p.rooms[0]!.id, 'standard').no_set).toBe(
      'Tatva has no basic set of furniture for Room A yet.',
    );
  });
});
