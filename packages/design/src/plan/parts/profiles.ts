import type { PartSpec, PartSpecPart } from '@tatva/contracts';
import { partProfile, profileArea2, sweepLegs } from '@tatva/contracts';

/**
 * AHS-P09.4: numbers read from the spec of a part with a profile op (`sweep`, `loft`, `revolve`).
 * They come from the profile library and the path, never from the faceted mesh.
 */

type Pts = readonly (readonly [number, number])[];

/** The profile's area (mm²) and its first moment about the v axis, the integral of u (mm³). */
function areaAndMoment(points: Pts): { area: number; moment: number } {
  let m = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    m += (p[0] + q[0]) * (p[0] * q[1] - q[0] * p[1]);
  }
  return { area: profileArea2(points) / 2, moment: m / 6 };
}

/**
 * The volume a `sweep` builds (mm³): the profile's area times the path length, less twice the
 * profile's first moment at each turn towards its u side (a mitre shortens the inside of a turn
 * and lengthens the outside by the distance from the path). Exact for the runner's mitred legs.
 */
export function sweepVolumeMm3(op: Extract<PartSpecPart['ops'][number], { op: 'sweep' }>): number {
  const prof = partProfile(op.profile_id)!;
  const legs = sweepLegs(op.path, prof).legs!;
  const { area, moment } = areaAndMoment(prof.points);
  let length = 0;
  let turns = 0;
  legs.forEach((leg, i) => {
    length += Math.abs(leg.to[0] - leg.from[0] + leg.to[1] - leg.from[1] + leg.to[2] - leg.from[2]);
    const next = legs[i + 1];
    // u of this leg along the next leg's direction: +1 turning towards u, -1 away, 0 straight on.
    if (next) turns += leg.u[0] * next.d[0] + leg.u[1] * next.d[1] + leg.u[2] * next.d[2];
  });
  return area * length - 2 * moment * turns;
}

/**
 * The volume a `revolve` of `segments` sides builds (mm³): the faceted solid's cross-section at
 * every height is a regular polygon on the profile's radius, so the volume is
 * `segments * sin(2π / segments)` times the profile's first moment about the axis (the smooth
 * solid has 2π).
 */
export function revolveVolumeMm3(
  op: Extract<PartSpecPart['ops'][number], { op: 'revolve' }>,
): number {
  const { moment } = areaAndMoment(partProfile(op.profile_id)!.points);
  return op.segments * Math.sin((2 * Math.PI) / op.segments) * moment;
}

/**
 * G-05 for a part that is one `sweep` or one `revolve` and nothing else, or null (a loft is the
 * hull of its sections, a solid whose volume is not checked here).
 */
export function profileVolumeMm3(part: PartSpecPart): number | null {
  if (part.ops.length !== 1) return null;
  const op = part.ops[0]!;
  if (op.op === 'sweep') return sweepVolumeMm3(op);
  if (op.op === 'revolve') return revolveVolumeMm3(op);
  return null;
}

/** The formula id of a profile run length (P09.2 convention: id and version). */
export const Q_PROFILE_LEN = 'Q-PROFILE-LEN@1' as const;

export interface ProfileLengthRow {
  part_id: string;
  profile_id: string;
  formula: typeof Q_PROFILE_LEN;
  /** The path length times the copies an `array` after it makes, whole mm. */
  length_mm: number;
  basis: 'estimate';
}

/**
 * `Q-PROFILE-LEN@1`: the run length of each swept profile, from the spec's path (never the
 * mesh), one row per sweep op. An estimate: it is the centre-line length, before mitre allowance
 * or any cutting waste.
 */
export function profileLengths(spec: Pick<PartSpec, 'parts'>): ProfileLengthRow[] {
  const rows: ProfileLengthRow[] = [];
  for (const part of spec.parts) {
    const ops = part.ops;
    ops.forEach((op, i) => {
      if (op.op !== 'sweep') return;
      let len = 0;
      for (let k = 0; k + 1 < op.path.length; k++)
        len += [0, 1, 2].reduce((t, a) => t + Math.abs(op.path[k + 1]![a]! - op.path[k]![a]!), 0);
      const copies = ops
        .slice(i + 1)
        .reduce((n, later) => (later.op === 'array' ? n * later.n : n), 1);
      rows.push({
        part_id: part.id,
        profile_id: op.profile_id,
        formula: Q_PROFILE_LEN,
        length_mm: len * copies,
        basis: 'estimate',
      });
    });
  }
  return rows;
}
