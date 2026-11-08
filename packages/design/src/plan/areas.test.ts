import type { PlanScene, PlanWall } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { builtUpArea, NEEDS_CLOSED_OUTER_WALL, planFootprint, reraCarpetArea } from './areas';
import { applyPlanCommand } from './commands';
import { wallFaces } from './faces';
import { loop, planFrom, type RoomPin, type Seg } from './fixtures/angled-plans';
import { RERA_CARPET_SOURCE } from './india';
import { polygonOverlapArea, ringArea } from './offset';
import { planQuantities } from './outputs';

/**
 * True areas (DS-014 sub-tasks 5, 12 to 15). Expected values are hand-computed from the drawn
 * centre lines and thicknesses, and compared exactly where the geometry is square.
 */

function typed(
  segs: readonly Seg[],
  rooms: readonly RoomPin[],
  kinds: Record<string, [PlanWall['kind'], number]>,
): PlanScene {
  const p = planFrom(segs, rooms);
  return {
    ...p,
    walls: p.walls.map((w) =>
      kinds[w.id] ? { ...w, kind: kinds[w.id]![0], thickness_mm: kinds[w.id]![1] } : w,
    ),
  };
}

describe('room floor areas inside the wall faces (DS-014)', () => {
  it('a 3 m by 4 m interior box with 115 mm walls is exactly (3,000 - 115) x (4,000 - 115)', () => {
    const p = planFrom(
      loop([
        [0, 0],
        [3_000, 0],
        [3_000, 4_000],
        [0, 4_000],
      ]),
      [{ name: 'Room', at: [1_500, 2_000] }],
    );
    const r = analysePlan(p).rooms[0]!;
    expect(r.area_exact).toBe(true);
    expect(r.net_area_mm2).toBe((3_000 - 115) * (4_000 - 115));
    expect(r.least_width_mm).toBe(3_000 - 115);
    expect(r.inner_perimeter_mm).toBe(2 * (2_885 + 3_885));
  });

  it('an angled (3-4-5 triangle) room matches the hand-computed value', () => {
    // Equal walls offset every side by 57.5 mm, so the inside is the triangle scaled about its
    // incentre: inradius 1,000 mm (2 x area / perimeter), scale (1,000 - 57.5) / 1,000.
    const p = planFrom(
      loop([
        [0, 0],
        [4_000, 0],
        [0, 3_000],
      ]),
      [{ name: 'Room', at: [1_000, 1_000] }],
    );
    const r = analysePlan(p).rooms[0]!;
    expect(r.net_area_mm2).toBeCloseTo(6_000_000 * 0.9425 * 0.9425, 4);
  });

  it('a column inside the room takes its area out; one over a wall only its inside part', () => {
    const box = planFrom(
      loop([
        [0, 0],
        [4_000, 0],
        [4_000, 3_000],
        [0, 3_000],
      ]),
      [{ name: 'Room', at: [2_000, 1_500] }],
    );
    const inner = 3_885 * 2_885;
    let p = applyPlanCommand(box, {
      type: 'add_column',
      x_mm: 2_000,
      y_mm: 1_500,
      width_mm: 400,
      depth_mm: 400,
    });
    let r = analysePlan(p).rooms[0]!;
    expect(r.column_area_mm2).toBe(160_000);
    expect(r.net_area_mm2).toBe(inner - 160_000);
    // Centred on the left wall's centre line: 400 x 400, of which (200 - 57.5) x 400 is inside.
    p = applyPlanCommand(box, {
      type: 'add_column',
      x_mm: 0,
      y_mm: 1_500,
      width_mm: 400,
      depth_mm: 400,
    });
    r = analysePlan(p).rooms[0]!;
    expect(r.column_area_mm2).toBeCloseTo(142.5 * 400, 6);
    // Turned 45 degrees in the middle of the room: still 160,000 mm².
    p = applyPlanCommand(box, {
      type: 'add_column',
      x_mm: 2_000,
      y_mm: 1_500,
      width_mm: 400,
      depth_mm: 400,
      rotation_deg: 45,
    });
    expect(analysePlan(p).rooms[0]!.column_area_mm2).toBeCloseTo(160_000, 6);
  });

  it('a free wall stub in a room takes its area out', () => {
    const p = planFrom(
      [
        ...loop([
          [0, 0],
          [4_000, 0],
          [4_000, 3_000],
          [0, 3_000],
        ]),
        [2_000, 0, 2_000, 1_000],
      ],
      [{ name: 'Room', at: [1_000, 2_000] }],
    );
    const r = analysePlan(p).rooms[0]!;
    // The stub stops at the wall's inside face (57.5) and ends square at its node (1,000).
    expect(r.stub_area_mm2).toBeCloseTo(115 * (1_000 - 57.5), 6);
    expect(r.net_area_mm2).toBeCloseTo(3_885 * 2_885 - 115 * 942.5, 6);
  });

  it('room floor lines drop "approximate" for closed rooms of entered walls', () => {
    const p = planFrom(
      loop([
        [0, 0],
        [3_000, 0],
        [3_000, 4_000],
        [0, 4_000],
      ]),
      [{ name: 'Room', at: [1_500, 2_000] }],
    );
    const line = planQuantities(p).find((l) => l.id === 'floor_room1')!;
    expect(line.item).toBe('Room: floor');
    expect(line.quantity).toBe(11.21);
    const est = {
      ...p,
      walls: p.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'ai_estimate' as const },
      })),
    };
    expect(planQuantities(est).find((l) => l.id === 'floor_room1')!.item).toBe(
      'Room: floor (approximate)',
    );
  });
});

/** Two rooms side by side in 230 mm external walls with a 115 mm wall between them, and a
 * balcony below room A in 115 mm walls (its top wall is room A's external wall). */
function twoRoomsAndBalcony(): PlanScene {
  const segs: Seg[] = [
    ...loop([
      [0, 0],
      [8_000, 0],
      [8_000, 4_000],
      [0, 4_000],
    ]),
    [4_000, 0, 4_000, 4_000],
    [500, 4_000, 500, 5_500],
    [500, 5_500, 3_500, 5_500],
    [3_500, 5_500, 3_500, 4_000],
  ];
  return typed(
    segs,
    [
      { name: 'Bedroom', at: [2_000, 2_000], type: 'bedroom' },
      { name: 'Living', at: [6_000, 2_000], type: 'living' },
      { name: 'Balcony', at: [2_000, 4_700], type: 'balcony' },
    ],
    {
      w1: ['exterior', 230],
      w2: ['exterior', 230],
      w3: ['exterior', 230],
      w4: ['exterior', 230],
      w5: ['interior', 115],
    },
  );
}

describe('carpet area, RERA Act 2016 section 2(k) method (DS-014)', () => {
  it('includes internal walls and excludes external walls and the balcony', () => {
    const p = twoRoomsAndBalcony();
    const c = reraCarpetArea(p);
    const room = (4_000 - 115 - 57.5) * (4_000 - 230);
    const wall = 115 * (4_000 - 230);
    expect(c.rooms_mm2).toBeCloseTo(2 * room, 6);
    expect(c.internal_walls_mm2).toBeCloseTo(wall, 6);
    expect(c.value_mm2).toBeCloseTo(2 * room + wall, 6);
    expect(c.excluded_rooms).toEqual(['Balcony']);
    expect(c.exact).toBe(true);
    // The balcony's own floor is not in the carpet area.
    const balcony = analysePlan(p).rooms.find((r) => r.room.type === 'balcony')!;
    expect(balcony.net_area_mm2).toBeCloseTo((3_000 - 115) * (1_500 - 115 - 57.5), 6);
  });

  it('cites the Act, clause, URL and date read', () => {
    expect(RERA_CARPET_SOURCE.act).toMatch(/Real Estate \(Regulation and Development\) Act, 2016/);
    expect(RERA_CARPET_SOURCE.clause).toMatch(/2\(k\)/);
    expect(RERA_CARPET_SOURCE.url).toMatch(/^https:\/\//);
    expect(RERA_CARPET_SOURCE.read_on).toBe('8 November 2026');
    const line = planQuantities(twoRoomsAndBalcony()).find((l) => l.id === 'carpet')!;
    expect(line.definition).toContain('section 2(k)');
    expect(line.definition).toContain(RERA_CARPET_SOURCE.url);
    expect(line.formula).toContain('No service shafts');
  });

  it('gives no number without a closed outer wall', () => {
    const p = planFrom([[0, 0, 3_000, 0]]);
    expect(reraCarpetArea(p).value_mm2).toBeNull();
    expect(reraCarpetArea(p).reason).toBe(NEEDS_CLOSED_OUTER_WALL);
    expect(builtUpArea(p).value_mm2).toBeNull();
    expect(planFootprint(p).value_mm2).toBeNull();
    const line = planQuantities(p).find((l) => l.id === 'carpet')!;
    expect(line.unavailable).toBe(NEEDS_CLOSED_OUTER_WALL);
    expect(line.quantity).toBe(0);
  });
});

describe('built-up area and footprint (DS-014)', () => {
  const L: [number, number][] = [
    [0, 0],
    [6_000, 0],
    [6_000, 3_000],
    [3_000, 3_000],
    [3_000, 6_000],
    [0, 6_000],
  ];
  const lPlan = () => {
    const segs = loop(L);
    const kinds = Object.fromEntries(
      segs.map((_, i) => [`w${i + 1}`, ['exterior', 230] as [PlanWall['kind'], number]]),
    );
    return typed(segs, [{ name: 'Living', at: [1_000, 1_000], type: 'living' }], kinds);
  };

  it('the footprint of an L-shaped plan is the L grown to the outer faces', () => {
    const f = planFootprint(lPlan());
    // [-115, 6,115] x [-115, 3,115] plus [-115, 3,115] x [3,115, 6,115].
    expect(f.value_mm2).toBeCloseTo(6_230 * 3_230 + 3_230 * 3_000, 6);
    expect(f.polygons).toHaveLength(1);
  });

  it('built-up equals the footprint when every closed area is a room', () => {
    const p = lPlan();
    const b = builtUpArea(p);
    expect(b.definition).toMatch(/^Tatva definition, not a statutory term/);
    expect(b.value_mm2).toBeCloseTo(planFootprint(p).value_mm2!, 3);
    const p2 = twoRoomsAndBalcony();
    expect(builtUpArea(p2).value_mm2).toBeCloseTo(planFootprint(p2).value_mm2!, 3);
  });

  it('room floors and wall faces never overlap (the areas add up)', () => {
    const p = twoRoomsAndBalcony();
    const an = analysePlan(p);
    for (const f of wallFaces(p, an).faces)
      for (const r of an.rooms)
        expect(polygonOverlapArea(r.inner_polygon, f.polygon)).toBeLessThan(1);
    expect(an.rooms.every((r) => Math.abs(ringArea(r.inner_polygon)) > 0)).toBe(true);
  });

  it('quantities carry the new lines after the PS-1 ones, ids stable', () => {
    const ids = planQuantities(twoRoomsAndBalcony()).map((l) => l.id);
    expect(ids.slice(0, 7)).toEqual([
      'carpet',
      'outline',
      'ext_wall',
      'int_wall',
      'masonry',
      'doors',
      'windows',
    ]);
    expect(ids.slice(7, 12)).toEqual([
      'built_up',
      'partition_wall',
      'glass_wall',
      'masonry_both',
      'glass_area',
    ]);
    const outline = planQuantities(lPlan()).find((l) => l.id === 'outline')!;
    expect(outline.item).toBe('Plan footprint');
    expect(outline.quantity).toBe(29.81);
  });
});
