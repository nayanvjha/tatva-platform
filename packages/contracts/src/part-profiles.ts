/**
 * AHS-P09.4: the closed profile library `profiles@1` for the profile ops of a part spec (`sweep`,
 * `loft`, `revolve` in `PartOp`). Profiles live in code only: a person or Tatva AI picks one by
 * id, never by coordinates, and no third-party profile library or catalogue is used (D-AHS-12).
 *
 * Every profile is a closed simple polygon in whole millimetres, counter-clockwise in its own
 * (u, v) plane. The shapes are drawn here from first principles (squares, quarter circles and
 * their mixes, arcs rounded to whole mm); every size is a Tatva estimate, not a maker's figure.
 *
 * Kinds:
 * - `edge` (for `sweep`): u runs across the path, away from the line it is swept along, v runs
 *   up. u and v both start at 0, so the profile's back and bottom sit on the path.
 * - `section` (for `loft`): a convex cross-section in plan (u is x, v is y), centred on 0, 0.
 * - `turning` (for `revolve`): a half-section, u the radius (0 or more), v the height from 0.
 */
export const PART_PROFILES_VERSION = 'profiles@1' as const;

export type PartProfileKind = 'edge' | 'section' | 'turning';

export interface PartProfileDef {
  id: string;
  kind: PartProfileKind;
  /** Counter-clockwise, whole mm, at most `PART_PROFILE_MAX_POINTS` points. */
  points: readonly (readonly [number, number])[];
  /** How the shape was made and that its sizes are estimates. */
  source: string;
}

/** Points in one profile (a cap for the executor, AHS-P10.4). */
export const PART_PROFILE_MAX_POINTS = 64;
/** Points in one sweep path (AHS-P09.4 prompt section 13). */
export const PART_SWEEP_MAX_POINTS = 64;
/** Sections in one loft. */
export const PART_LOFT_MAX_SECTIONS = 4;
/** Revolve segment counts allowed (all multiples of 4, so the widest point lands on x and y). */
export const PART_REVOLVE_SEGMENTS = [16, 32, 64] as const;

const EST = 'Tatva first-principles shape; sizes are estimates, arcs rounded to whole mm.';

export const PART_PROFILES = [
  {
    id: 'square_20',
    kind: 'edge',
    points: [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ],
    source: `A 20 mm square strip. ${EST}`,
  },
  {
    id: 'round_over_18',
    kind: 'edge',
    points: [
      [0, 0],
      [18, 0],
      [17, 5],
      [16, 9],
      [13, 13],
      [9, 16],
      [5, 17],
      [0, 18],
    ],
    source: `A quarter circle of radius 18 mm about the back-bottom corner. ${EST}`,
  },
  {
    id: 'cove_24',
    kind: 'edge',
    points: [
      [0, 0],
      [24, 0],
      [18, 1],
      [12, 3],
      [7, 7],
      [3, 12],
      [1, 18],
      [0, 24],
    ],
    source: `A 24 mm square less a quarter circle of radius 24 mm about its outer top corner. ${EST}`,
  },
  {
    id: 'bead_12',
    kind: 'edge',
    points: [
      [0, 0],
      [6, 0],
      [9, 1],
      [11, 3],
      [12, 6],
      [11, 9],
      [9, 11],
      [6, 12],
      [0, 12],
    ],
    source: `A 6 mm fillet with a half circle of radius 6 mm on its face. ${EST}`,
  },
  {
    id: 'ogee_30',
    kind: 'edge',
    points: [
      [0, 0],
      [30, 0],
      [30, 6],
      [30, 9],
      [28, 12],
      [26, 14],
      [24, 16],
      [21, 18],
      [18, 18],
      [15, 18],
      [12, 20],
      [10, 22],
      [8, 24],
      [6, 27],
      [6, 30],
      [0, 30],
    ],
    source: `A 30 mm S curve: a convex then a concave quarter circle of radius 12 mm on a 6 mm base. ${EST}`,
  },
  {
    id: 'sq_40',
    kind: 'section',
    points: [
      [-20, -20],
      [20, -20],
      [20, 20],
      [-20, 20],
    ],
    source: `A 40 mm square section. ${EST}`,
  },
  {
    id: 'sq_32',
    kind: 'section',
    points: [
      [-16, -16],
      [16, -16],
      [16, 16],
      [-16, 16],
    ],
    source: `A 32 mm square section. ${EST}`,
  },
  {
    id: 'sq_24',
    kind: 'section',
    points: [
      [-12, -12],
      [12, -12],
      [12, 12],
      [-12, 12],
    ],
    source: `A 24 mm square section. ${EST}`,
  },
  {
    id: 'oct_40',
    kind: 'section',
    points: [
      [-8, -20],
      [8, -20],
      [20, -8],
      [20, 8],
      [8, 20],
      [-8, 20],
      [-20, 8],
      [-20, -8],
    ],
    source: `An octagon 40 mm across the flats, its half side 8.28 mm rounded to 8. ${EST}`,
  },
  {
    id: 'knob_32',
    kind: 'turning',
    points: [
      [0, 0],
      [8, 0],
      [8, 8],
      [12, 11],
      [15, 14],
      [16, 18],
      [15, 22],
      [12, 25],
      [8, 26],
      [0, 26],
    ],
    source: `A knob 32 mm across and 26 mm tall on a 16 mm stem. ${EST}`,
  },
  {
    id: 'bun_foot_100',
    kind: 'turning',
    points: [
      [0, 0],
      [30, 0],
      [42, 8],
      [49, 20],
      [50, 34],
      [46, 48],
      [38, 58],
      [30, 64],
      [30, 80],
      [0, 80],
    ],
    source: `A bun foot 100 mm across and 80 mm tall with a 60 mm top spigot. ${EST}`,
  },
  {
    id: 'leg_turned_700',
    kind: 'turning',
    points: [
      [0, 0],
      [16, 0],
      [18, 40],
      [22, 80],
      [22, 100],
      [25, 110],
      [22, 120],
      [18, 500],
      [20, 560],
      [25, 580],
      [25, 700],
      [0, 700],
    ],
    source: `A turned leg 50 mm across at the top block and 700 mm tall, tapering to 32 mm at the foot. ${EST}`,
  },
] as const satisfies readonly PartProfileDef[];

export type PartProfileId = (typeof PART_PROFILES)[number]['id'];

export const PART_PROFILE_IDS = PART_PROFILES.map((p) => p.id) as unknown as readonly [
  PartProfileId,
  ...PartProfileId[],
];

const BY_ID: ReadonlyMap<string, PartProfileDef> = new Map(PART_PROFILES.map((p) => [p.id, p]));

/** The profile with this id, or null. */
export function partProfile(id: string): PartProfileDef | null {
  return BY_ID.get(id) ?? null;
}

/** The profile's extent: [u min, v min, u max, v max]. */
export function profileExtent(p: PartProfileDef): [number, number, number, number] {
  const us = p.points.map((q) => q[0]);
  const vs = p.points.map((q) => q[1]);
  return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
}

/** Twice the signed area (positive when counter-clockwise). */
export function profileArea2(points: readonly (readonly [number, number])[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

type V3 = [number, number, number];

/** One straight leg of a sweep in its op frame, with the profile's axes (unit axis vectors). */
export interface SweepLeg {
  from: V3;
  to: V3;
  /** Unit axis vector along the leg. */
  d: V3;
  /** The profile's u axis: left of travel seen from above; +x on a vertical leg. */
  u: V3;
  /** The profile's v axis: up; +y on a vertical leg. */
  v: V3;
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/**
 * The legs of a sweep path, or the reason the path is refused (rule PS-17): every leg runs along
 * x, y or z and is longer than twice the profile's reach (so a mitre never crosses the next
 * one), a path with more than one leg lies in one horizontal plane, a leg never turns back on the
 * one before, and the path never closes on itself.
 */
export function sweepLegs(
  path: readonly (readonly [number, number, number])[],
  profile: PartProfileDef,
): { legs: SweepLeg[]; reason: null } | { legs: null; reason: string } {
  const [u0, v0, u1, v1] = profileExtent(profile);
  const reach = Math.max(Math.abs(u0), Math.abs(u1), Math.abs(v0), Math.abs(v1));
  const legs: SweepLeg[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const delta = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const moving = delta.filter((x) => x !== 0).length;
    if (moving !== 1) return { legs: null, reason: `leg ${i + 1} does not run along x, y or z` };
    const len = Math.abs(delta[0]! + delta[1]! + delta[2]!);
    if (len <= 2 * reach)
      return {
        legs: null,
        reason: `leg ${i + 1} is ${len} mm, not longer than twice the profile's ${reach} mm reach`,
      };
    const d = delta.map(sign) as V3;
    const vertical = d[2] !== 0;
    if (vertical && path.length > 2)
      return {
        legs: null,
        reason: 'a path with more than one leg must lie in one horizontal plane',
      };
    const prev = legs.at(-1);
    if (prev && prev.d.every((x, k) => x === -d[k]!))
      return { legs: null, reason: `leg ${i + 1} turns back on the leg before it` };
    legs.push({
      from: [...a] as V3,
      to: [...b] as V3,
      d,
      u: vertical ? [1, 0, 0] : [0 - d[1] || 0, d[0], 0],
      v: vertical ? [0, 1, 0] : [0, 0, 1],
    });
  }
  const first = path[0]!;
  const last = path.at(-1)!;
  if (path.length > 2 && first.every((x, k) => x === last[k]))
    return { legs: null, reason: 'a closed path is not offered' };
  // A path that runs back through itself would be built as one solid (the overlap counted
  // once), so its volume and run length would not be the spec's: the swept boxes of two legs
  // that do not meet at a corner may not overlap.
  const boxes = legs.map((l) => sweepLegBox(l, profile));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 2; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if ([0, 1, 2].every((k) => a.min[k]! < b.max[k]! && b.min[k]! < a.max[k]!))
        return { legs: null, reason: `leg ${j + 1} runs through leg ${i + 1}` };
    }
  return { legs, reason: null };
}

/** The box of one leg's swept profile (before mitres, which never grow it), whole mm. */
export function sweepLegBox(leg: SweepLeg, profile: PartProfileDef): { min: V3; max: V3 } {
  const [u0, v0, u1, v1] = profileExtent(profile);
  const min: V3 = [0, 1, 2].map((k) => Math.min(leg.from[k]!, leg.to[k]!)) as V3;
  const max: V3 = [0, 1, 2].map((k) => Math.max(leg.from[k]!, leg.to[k]!)) as V3;
  for (const [axis, lo, hi] of [
    [leg.u, u0, u1],
    [leg.v, v0, v1],
  ] as const) {
    const k = axis.findIndex((x) => x !== 0);
    const s = axis[k]!;
    const base = leg.from[k]!;
    min[k] = Math.min(base + s * lo, base + s * hi);
    max[k] = Math.max(base + s * lo, base + s * hi);
  }
  return { min, max };
}

/** Whether the polygon is convex (no reflex corner; collinear points allowed). */
export function profileIsConvex(points: readonly (readonly [number, number])[]): boolean {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const c = points[(i + 2) % points.length]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross === 0) continue;
    if (s === 0) s = sign(cross);
    else if (sign(cross) !== s) return false;
  }
  return true;
}
