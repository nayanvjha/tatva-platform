import type {
  PartCheckFinding,
  PartSpecParams,
  PartSpecPart,
  PlanCabinetRun,
} from '@tatva/contracts';
import { CABINET_FIGURES, MODULE_LIBRARY } from '../../../modules/library';
import { moduleSolidParts } from '../cabinet';
import { CABINET_JOINS } from '../cabinet-geometry';
import { finding } from '../errors';
import type { FamilyGenerator, FrontSwing, ParamDrive } from './types';

/**
 * AHS-P04.4: `free_cabinet@1`, a free-standing cabinet (doc 21 section 3.4: "free-standing
 * cabinets reuse the same construction rules with typed width, depth and height"). Its parts are
 * exactly a run cabinet's `base` module: `moduleSolidParts` places the cut list that
 * `moduleParts` writes (board, 6 mm back, 3 mm shutter gap, one shelf, rails, shutters from
 * `CABINET_FIGURES`), with the typed height and carcass depth in place of the library size. No
 * second copy of the cabinet geometry exists here.
 *
 * `overall_*` is the envelope, as in the other families: the carcass depth is `overall_depth`
 * less the back and the shutter. A base module has front and back rails, not a top, because a
 * counter or top goes on it; a top slab is later work (doc 21 section 3.4).
 *
 * Ranges are Tatva estimates (doc 21 basis TBS), all labelled `estimate`; the defaults are the base module the library
 * already assumes (600 wide, 720 high, 560 carcass depth) and the run board (18 mm, 12 to 25).
 */
export interface FreeCabinetParams extends PartSpecParams {
  overall_width: number;
  overall_depth: number;
  overall_height: number;
  board_thickness: number;
}

const BACK = CABINET_FIGURES.back_mm.value;
const SHUTTER = CABINET_FIGURES.shutter_mm.value;
const SPAN = CABINET_FIGURES.shelf_span_review_mm;
const BASE = MODULE_LIBRARY.base;

type FreeCabinetKey = 'overall_width' | 'overall_depth' | 'overall_height' | 'board_thickness';

export const FREE_CABINET_RANGES: Readonly<
  Record<FreeCabinetKey, { min: number; max: number; default: number; basis: 'estimate' }>
> = {
  overall_width: { min: 300, max: 2400, default: 600, basis: 'estimate' },
  overall_depth: {
    // 250: the two 100 mm top rails must not meet (carcass depth over 200 mm) with room to spare.
    min: 250,
    max: 600,
    default: BASE.depth_mm + BACK + SHUTTER,
    basis: 'estimate',
  },
  overall_height: { min: 150, max: 2400, default: BASE.height_mm, basis: 'estimate' },
  // The run board range and default (a Tatva assumption in code), labelled an estimate here too.
  board_thickness: { min: 12, max: 25, default: 18, basis: 'estimate' },
};
const KEYS = Object.keys(FREE_CABINET_RANGES) as FreeCabinetKey[];

function resolve(raw: PartSpecParams): {
  params: FreeCabinetParams | null;
  findings: PartCheckFinding[];
} {
  const f: PartCheckFinding[] = [];
  const p: Record<string, number> = {};
  for (const k of KEYS) p[k] = FREE_CABINET_RANGES[k].default;
  for (const [k, v] of Object.entries(raw)) {
    if (!(KEYS as string[]).includes(k)) {
      f.push(finding('PS-01', `${k} is not a free_cabinet@1 parameter`));
      continue;
    }
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      f.push(finding('PS-01', `${k} must be a whole number of millimetres`));
      continue;
    }
    const r = FREE_CABINET_RANGES[k as FreeCabinetKey];
    if (v < r.min || v > r.max)
      f.push(finding('PS-03', `${k} ${v} mm is outside ${r.min} to ${r.max} mm`));
    p[k] = v;
  }
  if (f.length) return { params: null, findings: f };
  const c = p as FreeCabinetParams;
  const span = c.overall_width - 2 * c.board_thickness;
  if (span > SPAN.value)
    f.push(
      finding(
        'PS-03',
        `Needs professional review: a ${span} mm clear shelf span in ${c.board_thickness} mm board is over the ${SPAN.value} mm review figure (shelf_span_review_mm, a Tatva assumption) and may sag.`,
        'warning',
      ),
    );
  return { params: c, findings: f };
}

/** The one-module run `moduleSolidParts` reads: only the board and the module width matter. */
export function freeCabinetRun(c: FreeCabinetParams): PlanCabinetRun {
  return {
    id: 'free_cabinet',
    level_id: 'free_cabinet',
    wall_id: 'free_cabinet',
    side: 'left',
    tier: 'base',
    start_mm: 0,
    length_mm: c.overall_width,
    modules: [{ id: 'module', kind: 'base', width_mm: c.overall_width }],
    carcass: 'bwp_ply',
    board_mm: c.board_thickness,
    shutter_finish: null,
    hardware: 'standard',
  };
}

/** The typed carcass size handed to `moduleParts` in place of the library one. */
export const freeCabinetSize = (c: FreeCabinetParams) => ({
  height_mm: c.overall_height,
  depth_mm: c.overall_depth - BACK - SHUTTER,
});

/** The base module's parts, the bottom first as the root and every other part under it. */
function parts(c: FreeCabinetParams): PartSpecPart[] {
  const placed = moduleSolidParts(freeCabinetRun(c), 'module', freeCabinetSize(c));
  if (!placed.parts) throw new Error(placed.reason);
  const bottom = placed.parts.find((p) => p.id === 'bottom')!;
  return [
    { ...bottom, parent: null },
    ...placed.parts.filter((p) => p.id !== 'bottom').map((p) => ({ ...p, parent: 'bottom' })),
  ];
}

const size = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'size' }));
const position = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'position' }));

const INNER = '^(bottom|rail_front|rail_back|shelf_1)$';

/** AHS-P03.2 drives, checked both ways by `free-cabinet.test.ts`. */
const DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  overall_width: [
    ...size(INNER, 'x'),
    ...position('^side_r$', 'x'),
    ...size('^back$', 'x'),
    ...size('^door_\\d+$', 'x'),
    ...position('^door_([2-9])$', 'x'),
  ],
  overall_depth: [
    ...size('^(side_l|side_r|bottom|shelf_1)$', 'y'),
    ...position('^rail_front$', 'y'),
    ...position('^door_\\d+$', 'y'),
  ],
  overall_height: [
    ...size('^(side_l|side_r|back)$', 'z'),
    ...position('^(rail_front|rail_back|shelf_1)$', 'z'),
    ...size('^door_\\d+$', 'z'),
  ],
  board_thickness: [
    ...size('^(side_l|side_r)$', 'x'),
    ...position('^side_r$', 'x'),
    ...size(INNER, 'x', 'z'),
    ...position(INNER, 'x'),
    ...position('^(rail_front|rail_back|shelf_1)$', 'z'),
  ],
};

/**
 * AHS-P04.6 (doc 21 section 8, AS-08): a hinged door sweeps a quarter circle as wide as its leaf, so
 * the room needed in front is the widest door's width. A Tatva assumption (estimate), not a sourced
 * clearance; the room designer's WRD-01 figure is unchanged and still applies through the plan.
 */
function frontSwing(c: FreeCabinetParams): FrontSwing {
  const doors = parts(c).filter((p) => p.role === 'door');
  const widest = Math.max(
    0,
    ...doors.map((d) => {
      const box = d.ops[0];
      // The leaf is its larger plan extent; the smaller is its thickness.
      return box?.op === 'box' ? Math.max(box.size[0], box.size[1]) : 0;
    }),
  );
  return {
    mm: widest,
    basis:
      'doc 21 section 8: a hinged door sweeps its own width (the widest leaf; Tatva assumption, estimate)',
    findings: [],
  };
}

export const freeCabinetFamily: FamilyGenerator<FreeCabinetParams> = {
  family: 'free_cabinet',
  version: 'free_cabinet@1',
  keys: KEYS,
  resolve,
  parts,
  contains: { shelf: 'error' },
  drives: DRIVES,
  // AHS-P04.6 (AS-04): a bottom and two sides make the carcass (the rails close the top).
  // AHS-P09.4: a moulding on a carcass piece is decoration, so it may be drawn as its box.
  profileFallback: 'bbox',
  requires: [
    { role: 'bottom', min: 1 },
    { role: 'side', min: 2 },
  ],
  frontSwing,
  // AHS-P04.2: the run cabinet's own contacts (the part ids are the same), closing the AHS-P02.8
  // gap where free_cabinet declared none.
  joins: CABINET_JOINS,
};
