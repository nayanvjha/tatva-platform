import { len, type Units } from '../format';

/**
 * AHS-P05.5 (doc 23 section 4.3, Measure row): point to point on surfaces in the 3D view. The two
 * points are where the pointer's ray met a surface (scene metres); the length is in whole mm and
 * always says "measured in 3D", so it is never mistaken for a plan dimension (which comes from the
 * plan, not the mesh). Nothing in the plan changes.
 */

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** The straight distance between two scene points (metres), in whole millimetres. */
export function measuredMm(a: Point3, b: Point3): number {
  return Math.round(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 1000);
}

/** The words of the 3D measure tool. */
export const MEASURE3D_COPY = {
  tool: 'Measure',
  hint: 'Measure between two points on surfaces',
  on: 'Measure is on. Click a point on a surface, then a second point. Escape cancels.',
  off: 'Measure is off.',
  second: 'First point set. Click a second point.',
  cancelled: 'Measurement cancelled.',
  missed: 'Click on a surface: a floor, a wall or a piece.',
} as const;

/** "1,000 mm, measured in 3D" (or feet and inches), in the person's units. */
export function measureWords(mm: number, units: Units): string {
  return `${len(mm, units)}, measured in 3D`;
}
