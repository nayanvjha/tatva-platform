import { PlanScene, type PlanFurniture } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { furnitureFootprint, roomAt } from '../furniture';
import raw from './benchmark-home.json';

/**
 * W0.07 (WP-06): the fixed benchmark home every feature is tested on. W1.02 adds the brief, the
 * constraints and the expected outcomes beside it. Made by scripts/benchmark-home.mjs from the
 * engine's own commands; this test holds the six parts the plan names.
 */
const plan = PlanScene.parse(raw);
const an = analysePlan(plan);
const roomOf = (f: PlanFurniture) => roomAt(an, { x: f.x_mm, y: f.y_mm })?.room;
const pieces = (category: string) => plan.furniture.filter((f) => f.category === category);

describe('benchmark home fixture (W0.07)', () => {
  it('is a valid saved plan on a 30 by 40 ft plot', () => {
    expect(plan.plot?.width.value_mm).toBe(9_144);
    expect(plan.plot?.depth.value_mm).toBe(12_192);
    expect(plan.levels).toHaveLength(1);
  });

  it('is a 2BHK: one living room, one kitchen, two bedrooms and two bathrooms', () => {
    const types = plan.rooms.map((r) => r.type).sort();
    expect(types).toEqual(
      ['bathroom', 'bathroom', 'bedroom', 'kitchen', 'living', 'master_bedroom', 'other'].sort(),
    );
    // Every room is closed by walls, so the engine can measure and furnish it.
    expect(an.rooms.every((g) => g.inner_polygon.length >= 4)).toBe(true);
  });

  it('has a TV wall in the living room and a wardrobe wall in the main bedroom', () => {
    const [tv] = pieces('tv_unit');
    const [wardrobe] = pieces('wardrobe');
    expect(roomOf(tv!)?.type).toBe('living');
    expect(roomOf(wardrobe!)?.type).toBe('master_bedroom');
  });

  it('has an L-shaped kitchen: two base runs at right angles in the kitchen', () => {
    const runs = pieces('kitchen_base');
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => roomOf(r)?.type === 'kitchen')).toBe(true);
    expect(Math.abs(runs[0]!.rotation_deg - runs[1]!.rotation_deg) % 180).toBe(90);
  });

  it('has exactly one custom piece, at a size the person typed', () => {
    const own = plan.furniture.filter((f) => f.item.kind === 'own');
    expect(own).toHaveLength(1);
    expect(own[0]!.size.source).toBe('user');
  });

  it('keeps every piece wholly inside one room', () => {
    for (const f of plan.furniture) {
      const home = roomOf(f);
      expect(home, f.id).toBeTruthy();
      for (const p of furnitureFootprint(f)) {
        // A corner on the wall face counts as inside: step 1 mm towards the piece's centre.
        const q = { x: p.x + Math.sign(f.x_mm - p.x), y: p.y + Math.sign(f.y_mm - p.y) };
        expect(roomAt(an, q)?.room.id, f.id).toBe(home!.id);
      }
    }
  });
});
