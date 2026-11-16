import { describe, expect, it } from 'vitest';
import { DEMO_MATERIALS, libraryMaterial } from '../library';
import { applyPlanCommands } from './commands';
import { bedroomPlan } from './__fixtures__/furniture-plans';
import {
  CODE_FINISHES,
  finishById,
  roomFinishHex,
  setAllRoomsFinishCommands,
  setRoomFinishCommands,
  simpleFinishes,
} from './finishes';
import { PLAN_MATERIALS, planMaterial } from './india';

const plan = () => bedroomPlan();

describe('one finish lookup (DS-033, BF-092)', () => {
  it('resolves every room designer and plan id; the old lookups are unchanged', () => {
    for (const m of DEMO_MATERIALS) {
      expect(finishById(m.id)?.id).toBe(m.id);
      expect(libraryMaterial(m.id)).toBe(m);
    }
    for (const p of PLAN_MATERIALS) {
      expect(finishById(p.id)).toMatchObject({ id: p.id, label: p.label, hex: p.hex });
      expect(planMaterial(p.id)).toBe(p);
    }
    expect(finishById('no-such-finish')).toBeUndefined();
    expect(new Set(CODE_FINISHES.map((f) => f.id)).size).toBe(CODE_FINISHES.length);
  });

  it('Simple mode offers at most eight named swatches per surface', () => {
    for (const s of ['floor', 'wall'] as const) {
      const list = simpleFinishes(s);
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(8);
      expect(list.every((f) => f.surfaces.includes(s) && f.label.length > 0)).toBe(true);
    }
  });
});

describe('per-room finishes keep geometry (DS-033 task 8)', () => {
  it('one room and all rooms change finishes only, each as one batch', () => {
    const p = plan();
    const room = p.rooms[0]!;
    const one = applyPlanCommands(p, setRoomFinishCommands(room.id, 'floor', 'kota-stone'));
    expect(one.rooms[0]!.finishes?.floor).toBe('kota-stone');
    expect(one.nodes).toEqual(p.nodes);
    expect(one.walls).toEqual(p.walls);
    expect(one.rooms.map((r) => r.anchor)).toEqual(p.rooms.map((r) => r.anchor));
    const all = applyPlanCommands(p, setAllRoomsFinishCommands(p, 'wall', 'paint-olive'));
    expect(all.rooms.every((r) => r.finishes?.wall === 'paint-olive')).toBe(true);
    expect(all.nodes).toEqual(p.nodes);
    expect(all.openings).toEqual(p.openings);
    expect(roomFinishHex(one, room.id, 'floor', '#000000')).toBe(planMaterial('kota-stone')!.hex);
    expect(roomFinishHex(p, room.id, 'floor', '#000000')).toBe(planMaterial(p.style.floor)!.hex);
  });
});
