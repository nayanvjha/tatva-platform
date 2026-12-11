import type { PartCheckFinding, PartSpecParams, PartSpecPart } from '@tatva/contracts';
import { furnitureRule } from '../../../furniture-spec';
import { noFrontSwing, resolveDefs } from './params';
import type { FamilyGenerator, ParamDef, ParamDrive } from './types';

/**
 * AHS-P04.1 `chair@1` (doc 21 section 3.3, geometry only): a seat on four legs, two back posts
 * standing on the seat's back corners and a back rail between their tops. For viewing and room
 * fit only. **No structural claim**: seat strength, stability and joint design are out of scope
 * (doc 21 section 3.3; AI3-09 keeps `structure` as "needs test data"). `back_angle` has no
 * sourced range, so it is not a param (boxes stand upright) and is never proposed.
 *
 * Local frame: origin back-left-bottom, x to the viewer's right facing the front, y towards the
 * front, z up. `back_height` is measured from the seat top to the top of the back.
 */
export interface ChairParams extends PartSpecParams {
  seat_height: number;
  seat_depth: number;
  seat_width: number;
  back_height: number;
  seat_thickness: number;
  leg_section: number;
}

/** Family figures (mm), Tatva estimates written for doc 21, not sourced figures. */
export const CHAIR_FIGURES = {
  /** Height and thickness of the back rail between the post tops. */
  back_rail_h_mm: 150,
  back_rail_t_mm: 20,
} as const;

const DOC = 'doc 21 section 3.3';
const fur = (param: 'seat_height' | 'seat_depth' | 'seat_width') => furnitureRule('chair', param)!;
const assumed = (
  key: 'seat_height' | 'seat_depth' | 'seat_width',
  min: number,
  max: number,
  def: number,
): ParamDef => {
  const r = fur(key);
  return {
    key,
    unit: 'mm',
    min,
    max,
    default: def,
    advised: { min: r.min, max: r.max, rule: r.id },
    basis: 'A',
    source: `${DOC}: ${r.id} ${r.source}; refused outside ${min} to ${max} (Tatva estimate)`,
    label: 'estimate',
  };
};
const tbs = (key: string, min: number, max: number, def: number, note: string): ParamDef => ({
  key,
  unit: 'mm',
  min,
  max,
  default: def,
  basis: 'TBS',
  source: `${DOC}: ${note} (Tatva estimate)`,
  label: 'estimate',
});

/**
 * Seat height, depth and width warn outside the AI3-09 assumptions `FUR-CHR-01` to `FUR-CHR-03`
 * (read through `furnitureRule`, never copied) and are refused outside a wider estimate range.
 */
export const CHAIR_PARAMS: readonly ParamDef[] = [
  assumed('seat_height', 300, 600, 450),
  assumed('seat_depth', 300, 600, 420),
  assumed('seat_width', 350, 800, 460),
  tbs('back_height', 300, 600, 400, 'back_height_mm 300 to 600 above the seat, default 400'),
  tbs('seat_thickness', 15, 60, 25, 'seat board, no doc 21 row'),
  tbs('leg_section', 25, 80, 40, 'square leg and post section, no doc 21 row'),
];

export const CHAIR_KEYS = CHAIR_PARAMS.map((d) => d.key);

/**
 * Within the ranges above the legs always leave seat between them (350 - 2 x 80 = 190 mm), the
 * legs are at least 240 mm long and the back is taller than its 150 mm rail, so no geometry rule
 * beyond the ranges is needed; the FUR-CHR assumptions only warn.
 */
function resolve(raw: PartSpecParams): {
  params: ChairParams | null;
  findings: PartCheckFinding[];
} {
  const { values, findings } = resolveDefs('chair@1', CHAIR_PARAMS, raw);
  const errors = findings.some((x) => x.severity === 'error');
  return { params: errors ? null : (values as ChairParams), findings };
}

const box = (
  id: string,
  parent: string | null,
  role: PartSpecPart['role'],
  at: [number, number, number],
  size: [number, number, number],
  board: number | null,
  grain: PartSpecPart['grain'],
): PartSpecPart => ({
  id,
  parent,
  role,
  frame: { at, rot_z_deg: 0 },
  ops: [{ op: 'box', size }],
  finish_id: null,
  board_mm: board,
  grain,
});

/** Parts, root first: the seat, its four legs, two back posts and the back rail. */
function parts(p: ChairParams): PartSpecPart[] {
  const W = p.seat_width;
  const D = p.seat_depth;
  const Hs = p.seat_height;
  const T = p.seat_thickness;
  const S = p.leg_section;
  const B = p.back_height;
  const RH = CHAIR_FIGURES.back_rail_h_mm;
  const RT = Math.min(CHAIR_FIGURES.back_rail_t_mm, S);
  const legs = (
    [
      ['leg_bl', 0, 0],
      ['leg_br', W - S, 0],
      ['leg_fl', 0, D - S],
      ['leg_fr', W - S, D - S],
    ] as const
  ).map(([id, x, y]) => box(id, 'seat', 'leg', [x, y, 0], [S, S, Hs - T], null, 'length'));
  return [
    box('seat', null, 'top', [0, 0, Hs - T], [W, D, T], T, 'length'),
    ...legs,
    box('post_l', 'seat', 'leg', [0, 0, Hs], [S, S, B], null, 'length'),
    box('post_r', 'seat', 'leg', [W - S, 0, Hs], [S, S, B], null, 'length'),
    box('back_rail', 'post_l', 'rail', [S, 0, Hs + B - RH], [W - 2 * S, RT, RH], RT, 'length'),
  ];
}

const size = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'size' }));
const position = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'position' }));

/** AHS-P03.2 drives, checked both ways by `chair.test.ts`. */
const CHAIR_DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  seat_width: [
    ...size('^seat$', 'x'),
    ...position('^(leg_br|leg_fr|post_r)$', 'x'),
    ...size('^back_rail$', 'x'),
  ],
  seat_depth: [...size('^seat$', 'y'), ...position('^leg_f[lr]$', 'y')],
  seat_height: [...position('^(seat|post_[lr]|back_rail)$', 'z'), ...size('^leg_[bf][lr]$', 'z')],
  seat_thickness: [
    ...size('^seat$', 'z'),
    ...position('^seat$', 'z'),
    ...size('^leg_[bf][lr]$', 'z'),
  ],
  back_height: [...size('^post_[lr]$', 'z'), ...position('^back_rail$', 'z')],
  leg_section: [
    ...size('^(leg_[bf][lr]|post_[lr])$', 'x', 'y'),
    ...position('^(leg_br|leg_fr|post_r)$', 'x'),
    ...position('^leg_f[lr]$', 'y'),
    ...size('^back_rail$', 'x'),
    ...position('^back_rail$', 'x'),
  ],
};

export const chairFamily: FamilyGenerator<ChairParams> = {
  family: 'chair',
  version: 'chair@1',
  keys: CHAIR_KEYS,
  params: CHAIR_PARAMS,
  resolve,
  parts,
  drives: CHAIR_DRIVES,
  frontSwing: () => noFrontSwing('doc 21 section 8: chair pull-back to be sourced'),
  // AHS-P02.8: the legs carry the seat; the posts stand on it and the rail spans their tops. A
  // declared contact is geometry only, never a claim the joint holds.
  // AHS-P04.6 (AS-04): a chair@1 is a seat (role top) on four legs; the back posts are legs too.
  requires: [
    { role: 'top', min: 1 },
    { role: 'leg', min: 4 },
  ],
  joins: [
    { a: '^leg_[bf][lr]$', b: '^seat$', kind: 'contact', load_path: true },
    { a: '^post_[lr]$', b: '^seat$', kind: 'contact', load_path: true },
    { a: '^back_rail$', b: '^post_[lr]$', kind: 'contact', load_path: true },
  ],
};
