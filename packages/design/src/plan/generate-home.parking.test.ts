import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { planFootprint, reraCarpetArea } from './areas';
import { regressionCases } from './benchmark/regression';
import { generateHome } from './generate-home';
import { ELDERS_BATH_PATH_MM, PARKING_BAY } from './india';
import { EXTERIOR_WALL_MM } from './model';
import { parkingFit } from './parking-fit';
import { validatePlan } from './validate';

/** BF-044: generateHome with parking and elders at home (the regression set's plots). */
const cases = regressionCases();
const byId = (id: string) => cases.find((c) => c.id === id)!;

describe('BF-044 generateHome with a car porch', () => {
  it.each([
    ['parking-1car-40x60-north', 1],
    ['parking-2car-40x60-north', 2],
  ] as const)('%s: every option has a porch on the road side open for its cars', (id, cars) => {
    const c = byId(id);
    const r = generateHome(c.brief, c.site, { strict: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const o of r.options) {
      const porch = o.scene.rooms.find((x) => x.id === 'parking')!;
      expect(porch.name).toBe(cars === 2 ? 'Car porch (2 cars)' : 'Car porch');
      const an = analysePlan(o.scene);
      const road = an.openings.filter(
        (x) =>
          x.opening.kind === 'opening' &&
          x.sides.includes('parking') &&
          x.sides.includes(null) &&
          x.opening.swing === 'none',
      );
      expect(road.length).toBe(1);
      expect(road[0]!.opening.width_mm).toBeGreaterThanOrEqual(PARKING_BAY.width_mm * cars);
      // The porch's clear size inside the walls is at least the bay.
      const g = an.rooms.find((x) => x.room.id === 'parking')!;
      expect(g.net_area_mm2).toBeGreaterThanOrEqual(
        PARKING_BAY.width_mm * cars * PARKING_BAY.depth_mm,
      );
      expect(validatePlan(o.scene).filter((f) => f.severity === 'error')).toEqual([]);
      // Not carpet area (it is not inside the home), but part of the footprint (D-BF-0441).
      const carpet = reraCarpetArea(o.scene);
      expect(carpet.excluded_rooms).toContain(porch.name);
      const footprint = planFootprint(o.scene).value_mm2!;
      expect(footprint).toBeGreaterThan(carpet.value_mm2! + g.net_area_mm2);
      // Open space on the road side of the drawn plan is measured, never assumed.
      const fit = parkingFit(o.scene, cars);
      expect(fit.numbers.bay_width_mm).toBe(PARKING_BAY.width_mm * cars);
    }
  });

  it('refuses a 15 ft frontage as too narrow with the numbers worked out', () => {
    const c = byId('impossible-parking-15ft');
    const r = generateHome(c.brief, c.site, { strict: true });
    expect(r.ok).toBe(false);
    if (r.ok || !('cannot_fit' in r)) throw new Error('expected a CannotFit');
    expect(r.cannot_fit.cause).toBe('too_narrow');
    const n = r.cannot_fit.numbers;
    // Recomputed: the buildable width (15 ft, no side setbacks) less one outer wall is the frame's
    // road edge; the need is the bay, the living room's least width and one outer wall.
    const plotW = Math.max(...c.site.plot.map((p) => p.x_mm));
    expect(n.frontage_mm).toBe(plotW - EXTERIOR_WALL_MM);
    expect(n.bay_width_mm).toBe(2_750);
    expect(n.needed_mm).toBe(2_750 + 2_400 + EXTERIOR_WALL_MM);
    expect(r.reason).toMatch(/^A car needs about 9 ft of width at the road side/);
    expect(r.reason).toMatch(/Your plot has about 14 ft there after the open space at the sides/);
    expect(r.cannot_fit.relax_suggestions.map((s) => s.kind)).toContain('wider_plot');
    const wider = r.cannot_fit.relax_suggestions.find((s) => s.kind === 'wider_plot')!;
    expect(wider.min_frontage_mm).toBe(
      Math.ceil((plotW + n.needed_mm! - n.frontage_mm!) / 50) * 50,
    );
  });

  it('never returns an option without the porch: a plot that cannot take it says why', () => {
    const c = byId('parking-2car-30x50-north');
    const r = generateHome(c.brief, c.site, { strict: true });
    expect(r.ok).toBe(false);
    if (!r.ok && 'cannot_fit' in r) {
      expect(r.cannot_fit.cause).toBe('rule_cap');
      expect(r.cannot_fit.relax_suggestions.some((s) => s.kind === 'fewer_cars')).toBe(true);
    }
  });

  it('routes a brief with parking to the new engine even when v1 is asked for', () => {
    const c = byId('parking-1car-40x60-north');
    const r = generateHome(c.brief, c.site, { strict: true, engine: 'v1' });
    expect(r.ok && r.engine).toBe('v2');
  });
});

describe('BF-044 generateHome with elders at home', () => {
  it.each(['elders-single-40x60', 'elders-g1-30x50', 'rooms-2bhk-elders'])(
    "%s: the elders' bedroom is on the ground floor with a bathroom attached or beside it",
    (id) => {
      const c = byId(id);
      const r = generateHome(c.brief, c.site, { strict: true });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      for (const o of r.options) {
        const bed = o.scene.rooms.find((x) => x.name === "Elders' bedroom")!;
        expect(bed).toBeDefined();
        // The ground floor is the lowest level.
        expect(bed.level_id).toBe([...o.scene.levels].sort((x, y) => x.order - y.order)[0]!.id);
        const an = analysePlan(o.scene);
        const doors = an.openings.filter((x) => x.opening.kind !== 'window');
        const bedDoors = doors.filter((x) => x.sides.includes(bed.id));
        const attached = bedDoors.some((x) => {
          const other = x.sides.find((s) => s !== bed.id);
          return o.scene.rooms.find((rr) => rr.id === other)?.type === 'bathroom';
        });
        if (attached) continue;
        const near = doors.some(
          (x) =>
            x.sides.some((s) => o.scene.rooms.find((rr) => rr.id === s)?.type === 'bathroom') &&
            bedDoors.some(
              (y) =>
                y.centre &&
                x.centre &&
                Math.hypot(x.centre.x - y.centre.x, x.centre.y - y.centre.y) <= ELDERS_BATH_PATH_MM,
            ),
        );
        expect(near, `${id} ${o.key}`).toBe(true);
      }
    },
  );
});
