import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  generatePlans,
} from './index';
import {
  ceilingSlabs,
  CEILING_SLAB_MM,
  doorLeafSlabs,
  lowCeilingDoors,
  planCameras,
  runningDimensions,
  sunAt,
  withCamera,
  withoutCamera,
} from './view3d-extras';

/** G-22: ceilings, door leaves, sun, running dimensions and saved views, from the same plan as 2D. */
const home = () => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 1 });
  if (!res.ok) throw new Error('no plan');
  return res.variants[0]!.scene;
};
const box = () =>
  applyPlanCommand(createBlankPlan('Box'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4000,
    h_mm: 3000,
    name: 'Hall',
    room_type: 'living',
  });

describe('ceilings', () => {
  it('puts one slab per closed room at the clear height, or the room own height', () => {
    const p = box();
    const an = analysePlan(p);
    expect(ceilingSlabs(p, an)).toEqual([
      expect.objectContaining({
        z0: p.wall_height.value_mm,
        z1: p.wall_height.value_mm + CEILING_SLAB_MM,
      }),
    ]);
    const room = p.rooms[0]!;
    const low = { ...p, rooms: [{ ...room, ceiling_height_mm: 2400 }] };
    expect(ceilingSlabs(low, an)[0]!.z0).toBe(2400);
  });

  it('a ceiling below a door head is a check, and the optional fields keep plan-2 valid', () => {
    const p = home();
    const an = analysePlan(p);
    const door = an.openings.find((o) => o.opening.kind === 'door' && o.sides.some(Boolean))!;
    const roomId = door.sides.find(Boolean)!;
    // A 2,400 mm door under a 2,200 mm ceiling.
    const low = {
      ...p,
      rooms: p.rooms.map((r) => (r.id === roomId ? { ...r, ceiling_height_mm: 2200 } : r)),
      openings: p.openings.map((o) =>
        o.id === door.opening.id ? { ...o, height_mm: 2400, sill_mm: 0 } : o,
      ),
    };
    expect(lowCeilingDoors(low, analysePlan(low)).some((x) => x.room_id === roomId)).toBe(true);
    expect(lowCeilingDoors(p, an)).toEqual([]);
    expect(PlanScene.safeParse(low).success).toBe(true);
    expect(PlanScene.safeParse(p).success).toBe(true);
  });
});

describe('door leaves', () => {
  it('stands each hinged door open at 60 degrees, as wide as the door, never for sliding doors', () => {
    const p = home();
    const an = analysePlan(p);
    const hinged = an.openings.filter(
      (o) =>
        o.opening.kind === 'door' &&
        (o.opening.swing === 'left' || o.opening.swing === 'right') &&
        o.wall &&
        o.centre,
    );
    const leaves = doorLeafSlabs(an);
    expect(leaves).toHaveLength(hinged.length);
    for (const l of leaves) {
      const op = hinged.find((o) => `leaf:${o.opening.id}` === l.id)!.opening;
      const [a, b] = [l.polygon[0]!, l.polygon[1]!];
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(op.width_mm, 0);
      expect(l.z1).toBeLessThan(op.sill_mm + op.height_mm);
    }
  });
});

describe('sun', () => {
  const p = { north: null, facing: null } as Pick<PlanScene, 'north' | 'facing'>;
  it('is high at midday and down at midnight, in the east in the morning, for a named city', () => {
    const d = new Date(Date.UTC(2026, 2, 20));
    const noon = sunAt(p, 12.5, d, 'Bengaluru');
    expect(noon.altitude_deg).toBeGreaterThan(70);
    expect(sunAt(p, 0, d, 'Bengaluru').night).toBe(true);
    // Morning sun from the east: north is the sheet top, so east is +x.
    const morning = sunAt(p, 8, d, 'Bengaluru');
    expect(morning.dir.x).toBeGreaterThan(0.5);
    expect(morning.note).toBe(
      'Sun at 08:00 in Bengaluru. North is not set, so the top of the plan is taken as north.',
    );
  });

  it('turns with the plan north and says central India when the city is unknown', () => {
    const d = new Date(Date.UTC(2026, 5, 21));
    const turned = sunAt(
      { north: { bearing_deg: 90, source: 'user' } as never, facing: null },
      8,
      d,
      null,
    );
    expect(turned.note).toMatch(/central India/);
    // North points right on the sheet, so the morning sun (east) is towards the sheet bottom (+z).
    expect(turned.dir.z).toBeGreaterThan(0.5);
  });
});

describe('running dimensions and saved views', () => {
  it('measures every wall and the overall width and depth over the outer faces', () => {
    const p = box();
    const dims = runningDimensions(analysePlan(p));
    expect(dims.filter((d) => d.kind === 'wall')).toHaveLength(4);
    expect(
      dims
        .filter((d) => d.kind === 'overall')
        .map((d) => d.value_mm)
        .sort(),
    ).toEqual([3000 + p.walls[0]!.thickness_mm, 4000 + p.walls[0]!.thickness_mm]);
    // W1.04: the overall size is the outer faces (`outerExtents`), the wall runs the centre line.
    expect(
      dims
        .filter((d) => d.kind === 'wall')
        .map((d) => d.value_mm)
        .sort(),
    ).toEqual([3000, 3000, 4000, 4000]);
  });

  it('keeps saved views by name, newest last, and removes them', () => {
    const cam = (name: string) => ({
      name,
      level_id: null,
      kind: 'orbit' as const,
      target: { x_mm: 2000, y_mm: 1500, z_mm: 800 },
      yaw_deg: 45,
      pitch_deg: 40,
      distance_mm: 9000,
      eye: null,
    });
    let p = withCamera(box(), cam('Kitchen'));
    p = withCamera(p, cam('Entry'));
    p = withCamera(p, cam('Kitchen'));
    expect(planCameras(p).map((c) => c.name)).toEqual(['Entry', 'Kitchen']);
    expect(PlanScene.safeParse(p).success).toBe(true);
    expect(planCameras(withoutCamera(p, 'Entry')).map((c) => c.name)).toEqual(['Kitchen']);
  });
});
