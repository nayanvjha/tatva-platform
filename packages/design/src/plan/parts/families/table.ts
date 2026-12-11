import type { PartCheckFinding, PartSpecParams, PartSpecPart } from '@tatva/contracts';
import { furnitureRule } from '../../../furniture-spec';
import { finding } from '../errors';
import { noFrontSwing } from './params';
import type { FamilyGenerator, ParamDef, ParamDrive } from './types';

/**
 * `table@1`: the reference table family (AHS-P02.5 test vehicle; AHS-P04.1 extends it to the full
 * table and desk family). Rules ported from the AHS research prototype `ir/compile.py`
 * (`TABLE_FIELDS`, `DRAWER_FIELDS`, `validate_table`), in integer mm.
 *
 * Keys reuse `FURNITURE_PARAMETERS` (`overall_width`, `overall_depth`, `table_height`,
 * `top_thickness`, `leg_section`); new keys only where none exists (`leg_centre_offset`,
 * `corner_radius`, `drawer_*`). The validity ranges are the prototype's (PS-03, refused); the
 * sourced dining-height range `FUR-DIN-01` only warns (PS-12), so a coffee table is allowed.
 *
 * Local frame: origin back-left-bottom, x along the width, y along the depth, z up. A leg's
 * outer faces sit `leg_centre_offset - leg_section / 2` in from the top's edges, rounded to the
 * millimetre and mirrored, so both sides match.
 */
export interface TableParams extends PartSpecParams {
  overall_width: number;
  overall_depth: number;
  table_height: number;
  top_thickness: number;
  leg_section: number;
  leg_centre_offset: number;
  corner_radius: number;
}

/** Prototype validity ranges (mm), `ir/compile.py` TABLE_FIELDS and DRAWER_FIELDS. */
export const TABLE_RANGES: Readonly<Record<string, readonly [number, number]>> = {
  overall_width: [300, 3000],
  overall_depth: [300, 1500],
  table_height: [250, 1100],
  top_thickness: [12, 60],
  leg_section: [20, 150],
  leg_centre_offset: [10, 300],
  corner_radius: [0, 750],
  drawer_width: [100, 2000],
  drawer_depth: [100, 1400],
  drawer_height: [40, 400],
  drawer_wall: [6, 25],
};
const DEFAULTS = { top_thickness: 25, leg_section: 50, leg_centre_offset: 50, corner_radius: 0 };
const REQUIRED = ['overall_width', 'overall_depth', 'table_height'] as const;
const DRAWER = ['drawer_width', 'drawer_depth', 'drawer_height', 'drawer_wall'] as const;
const KEYS = [...REQUIRED, ...Object.keys(DEFAULTS), ...DRAWER] as const;

/** The leg's outer-face inset from the top edges (mm), rounded half up. */
export const legInset = (p: TableParams) => Math.round(p.leg_centre_offset - p.leg_section / 2);

function resolve(raw: PartSpecParams): {
  params: TableParams | null;
  findings: PartCheckFinding[];
} {
  const f: PartCheckFinding[] = [];
  for (const k of Object.keys(raw))
    if (!(KEYS as readonly string[]).includes(k))
      f.push(finding('PS-01', `${k} is not a table@1 parameter`));
  for (const k of REQUIRED) if (raw[k] === undefined) f.push(finding('PS-01', `${k} is required`));
  const p: Record<string, number> = { ...DEFAULTS };
  for (const [k, v] of Object.entries(raw)) {
    if (!(KEYS as readonly string[]).includes(k)) continue;
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      f.push(finding('PS-01', `${k} must be a whole number of millimetres`));
      continue;
    }
    const [lo, hi] = TABLE_RANGES[k]!;
    if (v < lo || v > hi) f.push(finding('PS-03', `${k} ${v} mm is outside ${lo} to ${hi} mm`));
    p[k] = v;
  }
  const drawerKeys = DRAWER.filter((k) => raw[k] !== undefined);
  if (drawerKeys.length > 0 && drawerKeys.length < DRAWER.length)
    f.push(finding('PS-01', `a drawer needs all of ${DRAWER.join(', ')}`));
  if (f.length) return { params: null, findings: f };

  const t = p as TableParams;
  const L = t.overall_width;
  const W = t.overall_depth;
  const H = t.table_height;
  const S = t.leg_section;
  const C = t.leg_centre_offset;
  const R = t.corner_radius;
  if (C - S / 2 < 0)
    f.push(
      finding(
        'G-12',
        'the legs stick out past the top edge (leg_centre_offset under half the leg_section)',
      ),
    );
  if (2 * C + S > Math.min(L, W)) f.push(finding('G-12', 'the legs overlap each other'));
  if (R > Math.min(L, W) / 2)
    f.push(finding('G-12', `corner_radius ${R} mm is more than half the shorter side`));
  if (R > 0) {
    const cx = L / 2 - C + S / 2;
    const cy = W / 2 - C + S / 2;
    const ax = L / 2 - R;
    const ay = W / 2 - R;
    if (cx > ax && cy > ay && Math.hypot(cx - ax, cy - ay) > R)
      f.push(
        finding(
          'G-12',
          'the rounded corner would expose a leg: reduce the radius or move the legs in',
        ),
      );
  }
  if (t.drawer_width !== undefined) {
    const dw = t.drawer_width as number;
    const dd = t.drawer_depth as number;
    const dh = t.drawer_height as number;
    const dt = t.drawer_wall as number;
    const inner = L - 2 * legInset(t) - 2 * S;
    if (dw > inner)
      f.push(finding('G-12', `drawer_width ${dw} mm does not fit between the legs (max ${inner})`));
    if (dd > W) f.push(finding('G-12', 'the drawer is deeper than the table'));
    if (H - t.top_thickness - dh < 100)
      f.push(finding('G-12', 'the drawer leaves under 100 mm below it'));
    if (2 * dt >= Math.min(dw, dd) || dt >= dh)
      f.push(finding('G-12', 'drawer_wall is too thick for the drawer'));
  }
  const din = furnitureRule('dining_table', 'table_height');
  if (din && ((din.min !== null && H < din.min) || (din.max !== null && H > din.max)))
    f.push(
      finding(
        'PS-12',
        `table_height ${H} mm is outside the dining range ${din.min} to ${din.max} mm (${din.id}); fine for a low or work table`,
        'warning',
      ),
    );
  const errors = f.filter((x) => x.severity === 'error');
  return { params: errors.length ? null : t, findings: f };
}

function parts(t: TableParams): PartSpecPart[] {
  const L = t.overall_width;
  const W = t.overall_depth;
  const H = t.table_height;
  const T = t.top_thickness;
  const S = t.leg_section;
  const i = legInset(t);
  // AHS-P03.1: the top is the root; legs and the drawer hang from it. The drawer sits below the
  // top, so table@1 declares no containment (PS-14).
  const top: PartSpecPart = {
    id: 'top',
    parent: null,
    role: 'top',
    frame: { at: [0, 0, H - T], rot_z_deg: 0 },
    ops: [
      { op: 'box', size: [L, W, T] },
      ...(t.corner_radius > 0
        ? [{ op: 'bevel' as const, edges: 'vertical' as const, r: t.corner_radius }]
        : []),
    ],
    finish_id: null,
    board_mm: T,
    grain: 'length',
  };
  // Back-left, back-right, front-left, front-right (y grows towards the front).
  const legs = (
    [
      ['leg_bl', i, i],
      ['leg_br', L - i - S, i],
      ['leg_fl', i, W - i - S],
      ['leg_fr', L - i - S, W - i - S],
    ] as const
  ).map(([id, x, y]): PartSpecPart => ({
    id,
    parent: 'top',
    role: 'leg',
    frame: { at: [x, y, 0], rot_z_deg: 0 },
    ops: [{ op: 'box', size: [S, S, H - T] }],
    finish_id: null,
    board_mm: null,
    grain: 'length',
  }));
  const out = [top, ...legs];
  if (t.drawer_width !== undefined) {
    const dw = t.drawer_width as number;
    const dd = t.drawer_depth as number;
    const dh = t.drawer_height as number;
    const dt = t.drawer_wall as number;
    // An open-top tray: the inner cutter overshoots the open top by the wall thickness (PS-06).
    out.push({
      id: 'drawer',
      parent: 'top',
      role: 'drawer_box',
      frame: { at: [Math.round((L - dw) / 2), Math.round((W - dd) / 2), H - T - dh], rot_z_deg: 0 },
      ops: [
        { op: 'box', size: [dw, dd, dh] },
        { op: 'cut_box', at: [dt, dt, dt], size: [dw - 2 * dt, dd - 2 * dt, dh] },
      ],
      finish_id: null,
      board_mm: dt >= 3 ? dt : null,
      grain: 'width',
    });
  }
  return out;
}

const size = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'size' }));
const position = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'position' }));

/**
 * AHS-P03.2: every size and position each param moves (checked both ways by `dimension.test.ts`).
 * A leg's height is `table_height - top_thickness`, so two params drive it and a leg height
 * cannot be set directly; set the table height instead. `drawer_wall` moves no part box (only the
 * drawer's inner cut), so it declares nothing.
 */
const TABLE_DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  overall_width: [
    ...size('^top$', 'x'),
    ...position('^leg_(br|fr)$', 'x'),
    ...position('^drawer$', 'x'),
  ],
  overall_depth: [
    ...size('^top$', 'y'),
    ...position('^leg_(fl|fr)$', 'y'),
    ...position('^drawer$', 'y'),
  ],
  table_height: [...position('^top$', 'z'), ...size('^leg_', 'z'), ...position('^drawer$', 'z')],
  top_thickness: [
    ...size('^top$', 'z'),
    ...position('^top$', 'z'),
    ...size('^leg_', 'z'),
    ...position('^drawer$', 'z'),
  ],
  leg_section: [...size('^leg_', 'x', 'y'), ...position('^leg_', 'x', 'y')],
  leg_centre_offset: position('^leg_', 'x', 'y'),
  corner_radius: [],
  drawer_width: [...size('^drawer$', 'x'), ...position('^drawer$', 'x')],
  drawer_depth: [...size('^drawer$', 'y'), ...position('^drawer$', 'y')],
  drawer_height: [...size('^drawer$', 'z'), ...position('^drawer$', 'z')],
  drawer_wall: [],
};

const DIN = furnitureRule('dining_table', 'table_height')!;
const proto = (k: string, def: number | null, note: string): ParamDef => ({
  key: k,
  unit: 'mm',
  min: TABLE_RANGES[k]![0],
  max: TABLE_RANGES[k]![1],
  default: def,
  basis: 'TBS',
  source: `AHS research prototype ir/compile.py validity range (Tatva estimate); doc 21 section 3.1: ${note}`,
  label: 'estimate',
});

/**
 * AHS-P04.1: `table@1`'s params with their basis (doc 21 section 3.1). The refusal ranges stay the
 * prototype's, as `table@1` has used them since AHS-P02.5 (stored specs keep regenerating the same
 * way); doc 21's own TBS figures are recorded in `source`. Only `table_height` is sourced
 * (`FUR-DIN-01`); it warns, because a coffee or side table is lower than a dining table.
 */
export const TABLE_PARAMS: readonly ParamDef[] = [
  proto('overall_width', null, 'width_mm 300 to 3,000, no default (TBS)'),
  proto('overall_depth', null, 'depth_mm 300 to 3,000, no default (TBS)'),
  {
    key: 'table_height',
    unit: 'mm',
    min: TABLE_RANGES.table_height![0],
    max: TABLE_RANGES.table_height![1],
    default: null,
    advised: { min: DIN.min, max: DIN.max, rule: DIN.id },
    basis: 'S',
    source: `${DIN.id}: ${DIN.source}`,
    label: 'sourced',
  },
  proto('top_thickness', 25, 'top_mm 18 to 60, default 25 (TBS)'),
  proto('leg_section', 50, 'leg_section_mm 30 to 120, default 50 (TBS)'),
  proto('leg_centre_offset', 50, 'leg_inset_mm 0 to 200, default 50 (TBS)'),
  proto('corner_radius', 0, 'edge_profile square, bevel or round, visual only'),
  proto('drawer_width', null, 'drawer, no doc 21 row (TBS)'),
  proto('drawer_depth', null, 'drawer, no doc 21 row (TBS)'),
  proto('drawer_height', null, 'drawer, no doc 21 row (TBS)'),
  proto('drawer_wall', null, 'drawer, no doc 21 row (TBS)'),
];

export const tableFamily: FamilyGenerator<TableParams> = {
  family: 'table',
  version: 'table@1',
  keys: KEYS,
  resolve,
  parts,
  drives: TABLE_DRIVES,
  params: TABLE_PARAMS,
  // AHS-P04.1: a table has no doors; chair pull-back is not sourced, so nothing is added.
  frontSwing: () => noFrontSwing('doc 21 section 8: chair pull-back to be sourced'),
  // AHS-P02.8: each leg carries the top (a load path); the drawer hangs under the top.
  // AHS-P04.6 (AS-04): a table@1 is a top on four legs.
  requires: [
    { role: 'top', min: 1 },
    { role: 'leg', min: 4 },
  ],
  joins: [
    { a: '^leg_(bl|br|fl|fr)$', b: '^top$', kind: 'contact', load_path: true },
    { a: '^drawer$', b: '^top$', kind: 'contact' },
  ],
};
