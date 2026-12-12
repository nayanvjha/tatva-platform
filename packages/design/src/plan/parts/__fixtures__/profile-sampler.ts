import { partSpecUnionMm, type PartOp, type PartSpec, type PartSpecPart } from '@tatva/contracts';

/**
 * AHS-P09.4: a sample board of every profile op (sweep, loft, revolve), one part each, used by
 * the compiler golden (`profile_sampler.solid-ops.json`) and by the worker's engine runs. Its
 * family is `shelf_unit`, whose profiles are decorative (`profileFallback: 'bbox'`).
 */
export const profilePart = (
  id: string,
  at: [number, number, number],
  ops: PartOp[],
): PartSpecPart => ({
  id,
  role: 'other',
  frame: { at, rot_z_deg: 0 },
  ops,
  finish_id: null,
  board_mm: null,
  grain: 'none',
});

type SweepOp = Extract<PartOp, { op: 'sweep' }>;
type LoftOp = Extract<PartOp, { op: 'loft' }>;
type RevolveOp = Extract<PartOp, { op: 'revolve' }>;

/** A spec whose envelope is computed from its parts (PS-04), for the given family. */
export function profileSpecOf(
  parts: PartSpecPart[],
  family: 'shelf_unit' | 'table' = 'shelf_unit',
): PartSpec {
  // A refused op has no box; keep the parts where they are so the refusal is what parses.
  const u = partSpecUnionMm(parts) ?? { min: [0, 0, 0], max: [1, 1, 1] };
  // Shift every part so the union starts at 0 (the contract wants the envelope from the origin).
  const moved = parts.map((p) => ({
    ...p,
    frame: {
      ...p.frame,
      at: p.frame.at.map((v, i) => v - u.min[i]!) as [number, number, number],
    },
  }));
  return {
    schema: 'part-spec-1',
    family,
    family_version: `${family}@1`,
    params: {},
    parts: moved,
    envelope: [u.max[0] - u.min[0], u.max[1] - u.min[1], u.max[2] - u.min[2]],
  };
}

export const CORNICE: SweepOp = {
  op: 'sweep',
  profile_id: 'ogee_30',
  path: [
    [600, 400, 0],
    [600, 0, 0],
    [0, 0, 0],
    [0, 400, 0],
  ],
};
export const EDGE: SweepOp = {
  op: 'sweep',
  profile_id: 'round_over_18',
  path: [
    [0, 0, 0],
    [300, 0, 0],
    [300, 200, 0],
  ],
};
export const RAIL: SweepOp = {
  op: 'sweep',
  profile_id: 'cove_24',
  path: [
    [0, 0, 0],
    [500, 0, 0],
  ],
};
export const PILASTER: SweepOp = {
  op: 'sweep',
  profile_id: 'bead_12',
  path: [
    [0, 0, 0],
    [0, 0, 600],
  ],
};
export const LEG: RevolveOp = {
  op: 'revolve',
  profile_id: 'leg_turned_700',
  axis: 'z',
  segments: 32,
};
export const FOOT: RevolveOp = {
  op: 'revolve',
  profile_id: 'bun_foot_100',
  axis: 'z',
  segments: 16,
};
export const KNOB: RevolveOp = { op: 'revolve', profile_id: 'knob_32', axis: 'z', segments: 64 };
export const TAPER: LoftOp = { op: 'loft', profile_ids: ['sq_40', 'sq_24'], stations_mm: [0, 700] };
export const POST: LoftOp = {
  op: 'loft',
  profile_ids: ['sq_40', 'oct_40', 'sq_24'],
  stations_mm: [0, 100, 400],
};

/** One part per op, spread along x so the sampler reads like a sample board. */
export const PROFILE_SAMPLER_PARTS: PartSpecPart[] = [
  profilePart('cornice', [0, 0, 1000], [CORNICE]),
  profilePart('edge', [700, 0, 1000], [EDGE]),
  profilePart('rail', [0, 500, 1000], [RAIL]),
  profilePart('pilaster', [1100, 0, 0], [PILASTER]),
  profilePart('leg', [0, 0, 0], [LEG]),
  profilePart('foot', [100, 0, 0], [FOOT]),
  profilePart('knob', [250, 0, 0], [KNOB]),
  profilePart('taper', [350, 0, 0], [TAPER]),
  profilePart('post', [450, 0, 0], [POST]),
  {
    ...profilePart('leg_turned', [550, 0, 0], [LEG]),
    frame: { at: [550, 0, 0], rot_z_deg: 90 },
  },
  {
    ...profilePart('edge_turned', [700, 300, 1000], [EDGE]),
    frame: { at: [700, 300, 1000], rot_z_deg: 270 },
  },
];
export const PROFILE_SAMPLER = profileSpecOf(PROFILE_SAMPLER_PARTS);
