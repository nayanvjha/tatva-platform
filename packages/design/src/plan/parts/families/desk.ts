import type { PartCheckFinding, PartOp, PartSpecParams, PartSpecPart } from '@tatva/contracts';
import { CABINET_FIGURES } from '../../../modules/library';
import { drawerRunnerLengthMm } from '../../../modules/hardware';
import { finding } from '../errors';
import { noFrontSwing, pullBackNotSourced, resolveDefs } from './params';
import { DRAWER_TOP_CLEAR_MM, DRAWER_WALL_MM } from './shelf-unit';
import type { FamilyGenerator, FrontSwing, ParamDef, ParamDrive } from './types';

/**
 * AHS-P04.1 `desk@1` (doc 21 section 3.2): a top on two end panels, an optional pedestal of
 * drawers on the left or right, an optional L return on the left or right, and an optional cable
 * grommet or slot in the top. Geometry for viewing and room fit only: no structural, load,
 * stability or manufacturing claim (doc 21 section 10).
 *
 * Local frame (doc 19 section 4): origin back-left-bottom, x to the viewer's right facing the
 * front, y towards the front, z up. The return is chiral: it reaches forward from the main top
 * (y from `overall_depth` to `overall_depth + return_length`) on the `return_side` side, so the
 * envelope depth is `overall_depth + return_length` (decision recorded in the AHS-P04.1 report).
 * Its width (x) equals `overall_depth`. Drawers are numbered from the top: `drawer_1` is the top
 * drawer, each with an open tray `drawer_k_box` behind its front.
 */
export interface DeskParams extends PartSpecParams {
  overall_width: number;
  overall_depth: number;
  overall_height: number;
  top_thickness: number;
  board_thickness: number;
  pedestal: 'none' | 'left' | 'right';
  drawers: number;
  return_length: number;
  return_side: 'left' | 'right';
  cable_cutout: 'none' | 'grommet_60' | 'slot';
}

/** Family figures (mm). Every one is a Tatva estimate written for doc 21, not a sourced figure. */
export const DESK_FIGURES = {
  /** Clear width inside a pedestal (between the end panel and the pedestal panel). */
  pedestal_inner_mm: 400,
  /** Clear height under the lowest drawer (kick space). */
  drawer_zone_bottom_mm: 100,
  /** Knee clearance width below which a warning is given (doc 21 `knee_clear_w_mm` 500, TBS). */
  knee_clear_min_mm: 500,
  /** Cable grommet: 60 mm diameter (doc 21 section 5, TBS), centre this far from the back. */
  grommet_r_mm: 30,
  grommet_from_back_mm: 80,
  /** Cable slot in the top: width (x) and depth (y), this far from the back. */
  slot_w_mm: 400,
  slot_d_mm: 60,
  slot_from_back_mm: 40,
  /** The smallest L return that is drawn; 1 to 399 mm is refused (doc 21: 0 or 400 to 1,600). */
  return_min_mm: 400,
} as const;

const GAP = CABINET_FIGURES.shutter_gap_mm.value;
const F = DESK_FIGURES;
const DOC = 'doc 21 section 3.2';
const est = (
  key: string,
  min: number,
  max: number,
  def: number,
  note: string,
  basis: ParamDef['basis'] = 'TBS',
): ParamDef => ({
  key,
  unit: 'mm',
  min,
  max,
  default: def,
  basis,
  source: `${DOC}: ${note} (Tatva estimate)`,
  label: 'estimate',
});
const choice = (key: string, choices: readonly string[], def: string, note: string): ParamDef => ({
  key,
  unit: 'choice',
  min: null,
  max: null,
  default: def,
  choices,
  basis: 'A',
  source: `${DOC}: ${note} (Tatva assumption)`,
  label: 'estimate',
});

/**
 * Every desk param with its range, default and basis. The height warns outside doc 21's 680 to
 * 800 mm (TBS: EN 527-1:2011 defines desk heights but its table was not read, so no figure here
 * comes from it) and is refused outside 600 to 900 mm (estimate).
 */
export const DESK_PARAMS: readonly ParamDef[] = [
  est('overall_width', 800, 2400, 1200, 'width_mm 800 to 2,400, default 1,200'),
  est('overall_depth', 500, 900, 600, 'depth_mm 500 to 900, default 600'),
  {
    ...est(
      'overall_height',
      600,
      900,
      740,
      'height_mm 680 to 800, default 740; refused outside 600 to 900',
    ),
    advised: { min: 680, max: 800, rule: 'doc 21 section 3.2 height_mm (TBS)' },
  },
  est(
    'top_thickness',
    18,
    60,
    25,
    'top_mm as the table, 18 to 60, default 25 (doc 21 section 3.1)',
  ),
  est(
    'board_thickness',
    12,
    25,
    18,
    'end and pedestal panels, the run board range 12 to 25, default 18',
    'A',
  ),
  choice('pedestal', ['none', 'left', 'right'], 'none', 'pedestal none, left or right (chiral)'),
  {
    key: 'drawers',
    unit: 'count',
    min: 0,
    max: 4,
    default: 0,
    basis: 'A',
    source: `${DOC}: drawers 0 to 4; runner length from doc 21 section 6 (Tatva assumption)`,
    label: 'estimate',
  },
  est('return_length', 0, 1600, 0, 'return_mm 0 or 400 to 1,600 (chiral)'),
  choice('return_side', ['left', 'right'], 'left', 'the side the L return is on (chiral)'),
  {
    ...choice(
      'cable_cutout',
      ['none', 'grommet_60', 'slot'],
      'none',
      'cable_cutout none, grommet 60 or slot',
    ),
    basis: 'TBS',
    source: `${DOC} and section 5: grommet 60 mm diameter, slot ${F.slot_w_mm} x ${F.slot_d_mm} mm (Tatva estimates)`,
  },
];

export const DESK_KEYS = DESK_PARAMS.map((d) => d.key);

/** Where the drawers sit: their pitch (mm) and the z of each band's bottom, top drawer first. */
export function deskDrawerBands(p: DeskParams): { pitch: number; z: number[] } {
  if (p.drawers === 0) return { pitch: 0, z: [] };
  const top = p.overall_height - p.top_thickness;
  const pitch = Math.floor((top - F.drawer_zone_bottom_mm) / p.drawers);
  return { pitch, z: Array.from({ length: p.drawers }, (_, i) => top - (i + 1) * pitch) };
}

/** Clear knee width between the end panels, less the pedestal. */
export const kneeClearMm = (p: DeskParams) =>
  p.overall_width -
  2 * p.board_thickness -
  (p.pedestal === 'none' ? 0 : F.pedestal_inner_mm + p.board_thickness);

function resolve(raw: PartSpecParams): { params: DeskParams | null; findings: PartCheckFinding[] } {
  const { values, findings: f } = resolveDefs('desk@1', DESK_PARAMS, raw);
  if (f.some((x) => x.severity === 'error')) return { params: null, findings: f };
  const p = values as DeskParams;
  if (p.return_length > 0 && p.return_length < F.return_min_mm)
    f.push(
      finding(
        'PS-03',
        `return_length ${p.return_length} mm must be 0 or ${F.return_min_mm} to 1600`,
      ),
    );
  if (p.drawers > 0 && p.pedestal === 'none')
    f.push(finding('G-12', 'drawers sit in a pedestal: choose pedestal left or right'));
  // Within the ranges a pedestal always leaves knee space (800 - 2 x 25 - 425 = 325 mm) and four
  // drawers always fit (bands of at least 110 mm), so these only warn or need no rule.
  const knee = kneeClearMm(p);
  if (knee < F.knee_clear_min_mm)
    f.push(
      finding(
        'PS-12',
        `knee space ${knee} mm is under ${F.knee_clear_min_mm} mm (a Tatva estimate, to be sourced); a professional should review it`,
        'warning',
      ),
    );
  if (p.return_length > 0 && p.overall_depth > p.overall_width)
    f.push(
      finding('G-12', 'the return would be wider than the desk (its width is the desk depth)'),
    );
  const errors = f.filter((x) => x.severity === 'error');
  return { params: errors.length ? null : p, findings: f };
}

const panel = (
  id: string,
  parent: string | null,
  role: PartSpecPart['role'],
  at: [number, number, number],
  size: [number, number, number],
  board: number | null,
  grain: PartSpecPart['grain'] = 'length',
  extra: PartOp[] = [],
): PartSpecPart => ({
  id,
  parent,
  role,
  frame: { at, rot_z_deg: 0 },
  ops: [{ op: 'box', size }, ...extra],
  finish_id: null,
  board_mm: board,
  grain,
});

/** The cut in the top for cables (a cutter overshooting the top by 1 mm above and below, PS-06). */
function cableCut(p: DeskParams): PartOp[] {
  const W = p.overall_width;
  const T = p.top_thickness;
  if (p.cable_cutout === 'grommet_60')
    return [
      {
        op: 'cut_cyl',
        at: [Math.round(W / 2) - F.grommet_r_mm, F.grommet_from_back_mm - F.grommet_r_mm, -1],
        r: F.grommet_r_mm,
        h: T + 2,
        axis: 'z',
      },
    ];
  if (p.cable_cutout === 'slot')
    return [
      {
        op: 'cut_box',
        at: [Math.round((W - F.slot_w_mm) / 2), F.slot_from_back_mm, -1],
        size: [F.slot_w_mm, F.slot_d_mm, T + 2],
      },
    ];
  return [];
}

/**
 * Parts, root first. The top is the root; the end panels, the pedestal panel, the drawer fronts
 * and the return top hang from it, a drawer box from its front and the return's end panel from
 * the return top. Ids by role and position, never an index of the list.
 */
function parts(p: DeskParams): PartSpecPart[] {
  const W = p.overall_width;
  const D = p.overall_depth;
  const H = p.overall_height;
  const T = p.top_thickness;
  const B = p.board_thickness;
  const L = H - T;
  const PW = F.pedestal_inner_mm;
  const out: PartSpecPart[] = [
    panel('top', null, 'top', [0, 0, L], [W, D, T], T, 'length', cableCut(p)),
    panel('side_l', 'top', 'side', [0, 0, 0], [B, D, L], B),
    panel('side_r', 'top', 'side', [W - B, 0, 0], [B, D, L], B),
  ];
  if (p.pedestal !== 'none') {
    const x0 = p.pedestal === 'left' ? B : W - B - PW;
    out.push(
      panel(
        'pedestal_side',
        'top',
        'side',
        [p.pedestal === 'left' ? B + PW : x0 - B, 0, 0],
        [B, D, L],
        B,
      ),
    );
    const { pitch, z } = deskDrawerBands(p);
    const fw = PW - 2 * GAP;
    const dd = drawerRunnerLengthMm(D);
    const dh = pitch - GAP - DRAWER_TOP_CLEAR_MM;
    const w = DRAWER_WALL_MM;
    z.forEach((zk, i) => {
      const id = `drawer_${i + 1}`;
      out.push(panel(id, 'top', 'front', [x0 + GAP, D - B, zk], [fw, B, pitch - GAP], B, 'width'));
      // An open-top tray on a runner of the A-rule length: the inner cutter overshoots the open top.
      out.push(
        panel(
          `${id}_box`,
          id,
          'drawer_box',
          [x0 + GAP, D - B - GAP - dd, zk],
          [fw, dd, dh],
          w,
          'width',
          [{ op: 'cut_box', at: [w, w, w], size: [fw - 2 * w, dd - 2 * w, dh] }],
        ),
      );
    });
  }
  if (p.return_length > 0) {
    const R = p.return_length;
    const x0 = p.return_side === 'left' ? 0 : W - D;
    out.push(panel('return_top', 'top', 'top', [x0, D, L], [D, R, T], T, 'width'));
    out.push(panel('return_end', 'return_top', 'side', [x0, D + R - B, 0], [D, B, L], B, 'width'));
  }
  return out;
}

function frontSwing(p: DeskParams): FrontSwing {
  if (p.drawers === 0)
    return noFrontSwing('doc 21 section 8: no drawers; chair pull-back to be sourced');
  return {
    mm: drawerRunnerLengthMm(p.overall_depth),
    basis:
      'doc 21 section 6: drawer extension = channel length floor((D - 50) / 50) * 50 (Tatva assumption, modules/hardware.ts)',
    findings: [pullBackNotSourced()],
  };
}

const size = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'size' }));
const position = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'position' }));

const DRAWER = '^drawer_\\d+(_box)?$';
const FRONT = '^drawer_\\d+$';
const BOX = '^drawer_\\d+_box$';
const UPRIGHT = '^(side_[lr]|pedestal_side|return_end)$';
const RETURN = '^return_(top|end)$';

/**
 * AHS-P03.2 drives (checked both ways by `desk.test.ts` on a right pedestal and right return,
 * where the most parts move, and one way on the left-hand desk). Word params (`pedestal`,
 * `return_side`, `cable_cutout`) and the drawer count move parts by layout, not by size.
 */
const DESK_DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  overall_width: [
    ...size('^top$', 'x'),
    ...position('^(side_r|pedestal_side)$', 'x'),
    ...position(DRAWER, 'x'),
    ...position(RETURN, 'x'),
  ],
  overall_depth: [
    ...size('^top$', 'y'),
    ...size('^(side_[lr]|pedestal_side)$', 'y'),
    ...position(DRAWER, 'y'),
    ...size(BOX, 'y'),
    ...size(RETURN, 'x'),
    ...position(RETURN, 'x', 'y'),
  ],
  overall_height: [
    ...position('^(top|return_top)$', 'z'),
    ...size(UPRIGHT, 'z'),
    ...position(DRAWER, 'z'),
    ...size(DRAWER, 'z'),
  ],
  top_thickness: [
    ...size('^(top|return_top)$', 'z'),
    ...position('^(top|return_top)$', 'z'),
    ...size(UPRIGHT, 'z'),
    ...position(DRAWER, 'z'),
    ...size(DRAWER, 'z'),
  ],
  board_thickness: [
    ...size('^(side_[lr]|pedestal_side)$', 'x'),
    ...position('^(side_r|pedestal_side)$', 'x'),
    ...position(DRAWER, 'x', 'y'),
    ...size(FRONT, 'y'),
    ...size('^return_end$', 'y'),
    ...position('^return_end$', 'y'),
  ],
  pedestal: [...position('^pedestal_side$', 'x'), ...position(DRAWER, 'x')],
  drawers: [...position(DRAWER, 'z'), ...size(DRAWER, 'z')],
  return_length: [...size('^return_top$', 'y'), ...position('^return_end$', 'y')],
  return_side: position(RETURN, 'x'),
  cable_cutout: [],
};

export const deskFamily: FamilyGenerator<DeskParams> = {
  family: 'desk',
  version: 'desk@1',
  keys: DESK_KEYS,
  counts: ['drawers'],
  choices: ['pedestal', 'return_side', 'cable_cutout'],
  params: DESK_PARAMS,
  resolve,
  parts,
  contains: { front: 'error' },
  drives: DESK_DRIVES,
  frontSwing,
  // AHS-P04.6 (AS-04): a desk@1 is a top on two end panels.
  requires: [
    { role: 'top', min: 1 },
    { role: 'side', min: 2 },
  ],
  // AHS-P02.8: the end and pedestal panels carry the top, the return top rests on its end panel
  // and meets the main top along its back edge. Drawer fronts and boxes hang on runners the
  // spec does not model, so they declare no contact.
  joins: [
    { a: '^(side_[lr]|pedestal_side)$', b: '^top$', kind: 'contact', load_path: true },
    { a: '^return_top$', b: '^top$', kind: 'contact', load_path: true },
    { a: '^return_end$', b: '^return_top$', kind: 'contact', load_path: true },
  ],
};
