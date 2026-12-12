import type { PartCheckFinding, PartFamily, PartSpecParams, PartSpecPart } from '@tatva/contracts';
import { CABINET_FIGURES } from '../../../modules/library';
import { finding } from '../errors';
import type { FamilyGenerator, ParamDrive } from './types';

/**
 * AHS-P04.4: `shelf_unit@1` (wall shelf, bookcase) and `storage@1` (chest, TV unit, shoe rack),
 * doc 21 sections 3.6 and 3.7. One open carcass with even shelves; `storage@1` adds drawers at
 * the bottom. A new family, not a cabinet module: run cabinets stay with `moduleParts`.
 *
 * Keys follow `table@1` and `FURNITURE_PARAMETERS` (`overall_width`, `overall_depth`,
 * `overall_height`); the prompt's `width_mm`, `depth_mm`, `height_mm`, `shelf_pitch_mm`,
 * `board_mm` are `overall_*`, `shelf_pitch` and `board_thickness`. `overall_*` is the envelope.
 *
 * Every range and default here is a Tatva estimate written for this plan (doc 21 basis TBS),
 * except `board_thickness`, which is the assumption the cabinet runs already use (12 to 25 mm,
 * 18 mm). Tatva AI never proposes them; a person types them. No wall fixing, load or safety
 * claim is made: the shelf span finding asks for a professional review, nothing more.
 *
 * Local frame: origin back-left-bottom, x along the width, y towards the front, z up. The 6 mm
 * back (`CABINET_FIGURES.back_mm`) stands behind the carcass, as `cabinet.ts` draws it, so no two
 * part boxes overlap. Shelves are separate parts `shelf_1..n` (not one `array` part), because the
 * `ts-box` fallback draws one box per part and would show an arrayed part as a solid block.
 */
export interface ShelfUnitParams extends PartSpecParams {
  overall_width: number;
  overall_depth: number;
  overall_height: number;
  shelf_pitch: number;
  board_thickness: number;
  drawers: number;
}

export type Basis = 'estimate';

/** Ranges (mm or counts), defaults and their basis. `shelves` has no default: it is derived. */
export const SHELF_UNIT_RANGES: Readonly<
  Record<string, { min: number; max: number; default: number | null; basis: Basis }>
> = {
  overall_width: { min: 300, max: 2400, default: 900, basis: 'estimate' },
  overall_depth: { min: 150, max: 600, default: 300, basis: 'estimate' },
  overall_height: { min: 150, max: 2400, default: 1800, basis: 'estimate' },
  shelves: { min: 0, max: 12, default: null, basis: 'estimate' },
  shelf_pitch: { min: 200, max: 450, default: 320, basis: 'estimate' },
  // The run board range and default (a Tatva assumption in code), labelled an estimate here too.
  board_thickness: { min: 12, max: 25, default: 18, basis: 'estimate' },
  drawers: { min: 0, max: 8, default: 0, basis: 'estimate' },
};

/** Smallest clear gap between boards when the person types a shelf count (mm, estimate). */
export const SHELF_CLEAR_MIN_MM = 50;
/** Drawer box: clear height above it inside its front's pitch, and its wall (mm, estimates). */
export const DRAWER_TOP_CLEAR_MM = 20;
export const DRAWER_WALL_MM = 12;

/**
 * An open-top tray of outer `size` and wall `w`: the inner cutter overshoots the open top by the
 * wall (PS-06). Shared by `storage@1` drawers and the AHS-P04.2 cabinet drawer shells.
 */
export const openTrayOps = (size: [number, number, number], w: number): PartSpecPart['ops'] => [
  { op: 'box', size },
  { op: 'cut_box', at: [w, w, w], size: [size[0] - 2 * w, size[1] - 2 * w, size[2]] },
];

const BACK = CABINET_FIGURES.back_mm.value;
const GAP = CABINET_FIGURES.shutter_gap_mm.value;
const SPAN = CABINET_FIGURES.shelf_span_review_mm;

/** Where the drawers, the deck above them and the shelves sit (z, mm), or why they do not fit. */
export interface ShelfLayout {
  /** Drawer fronts from the bottom, each one `shelf_pitch` tall including its gap. */
  drawers: number;
  /** The board over the drawers (null when the drawers reach the top). */
  deck_z: number | null;
  /** Bottom face of each shelf. */
  shelf_z: number[];
}

/**
 * The layout for resolved params and the typed shelf count (undefined: derive it). Shelves are
 * spaced evenly in the clear zone (within 1 mm, as `cabinet.ts` spaces module shelves).
 * Derived: the fewest shelves so no board-to-board spacing exceeds `shelf_pitch`, at most 12.
 */
export function shelfLayout(
  p: ShelfUnitParams,
  typed: { shelves?: number; pitch: boolean },
): { layout: ShelfLayout | null; findings: PartCheckFinding[] } {
  const f: PartCheckFinding[] = [];
  const H = p.overall_height;
  const t = p.board_thickness;
  const pitch = p.shelf_pitch;
  const top = H - t;
  if (p.drawers * pitch > H - 2 * t) {
    f.push(
      finding(
        'G-12',
        `${p.drawers} drawers at ${pitch} mm need ${p.drawers * pitch} mm inside; the carcass has ${H - 2 * t} mm`,
      ),
    );
    return { layout: null, findings: f };
  }
  const drawerTop = t + p.drawers * pitch;
  // A deck closes the drawers only when a usable compartment is left above it.
  const deck = p.drawers > 0 && top - drawerTop >= t + SHELF_CLEAR_MIN_MM ? drawerTop : null;
  const z0 = p.drawers === 0 ? t : deck !== null ? deck + t : top;
  const zone = top - z0;
  let n = typed.shelves;
  if (n === undefined)
    n = zone <= 0 ? 0 : Math.min(12, Math.max(0, Math.ceil((zone + t) / pitch) - 1));
  if (n > 0) {
    const clear = zone - n * t;
    if (clear < (n + 1) * SHELF_CLEAR_MIN_MM) {
      f.push(
        finding(
          'G-12',
          `${n} shelves do not fit: under ${SHELF_CLEAR_MIN_MM} mm between boards (the shelf zone is ${Math.max(zone, 0)} mm)`,
        ),
      );
      return { layout: null, findings: f };
    }
    if (typed.shelves !== undefined && typed.pitch && zone + t > pitch * (n + 1))
      f.push(
        finding(
          'G-12',
          `${n} shelves leave more than the ${pitch} mm shelf_pitch between boards; add shelves or leave the count out`,
        ),
      );
  }
  const clear = zone - n * t;
  const shelf_z = Array.from(
    { length: n },
    (_, i) => z0 + Math.floor(((i + 1) * clear) / (n + 1)) + i * t,
  );
  return f.length
    ? { layout: null, findings: f }
    : { layout: { drawers: p.drawers, deck_z: deck, shelf_z }, findings: f };
}

function makeResolve(family: 'shelf_unit' | 'storage', keys: readonly string[]) {
  return (
    raw: PartSpecParams,
  ): { params: ShelfUnitParams | null; findings: PartCheckFinding[] } => {
    const f: PartCheckFinding[] = [];
    const p: Record<string, number> = { drawers: 0 };
    for (const k of keys) {
      const d = SHELF_UNIT_RANGES[k]!.default;
      if (d !== null) p[k] = d;
    }
    for (const [k, v] of Object.entries(raw)) {
      if (!keys.includes(k)) {
        f.push(finding('PS-01', `${k} is not a ${family}@1 parameter`));
        continue;
      }
      if (typeof v !== 'number' || !Number.isInteger(v)) {
        f.push(finding('PS-01', `${k} must be a whole number`));
        continue;
      }
      const r = SHELF_UNIT_RANGES[k]!;
      if (v < r.min || v > r.max)
        f.push(finding('PS-03', `${k} ${v} is outside ${r.min} to ${r.max}`));
      p[k] = v;
    }
    if (f.length) return { params: null, findings: f };
    const params = p as ShelfUnitParams;
    const { findings } = shelfLayout(params, {
      shelves: raw.shelves as number | undefined,
      pitch: raw.shelf_pitch !== undefined,
    });
    f.push(...findings);
    const span = params.overall_width - 2 * params.board_thickness;
    if (span > SPAN.value)
      f.push(
        finding(
          'PS-03',
          `Needs professional review: a ${span} mm clear shelf span in ${params.board_thickness} mm board is over the ${SPAN.value} mm review figure (shelf_span_review_mm, a Tatva assumption) and may sag.`,
          'warning',
        ),
      );
    return { params: f.some((x) => x.severity === 'error') ? null : params, findings: f };
  };
}

const board = (
  id: string,
  parent: string | null,
  role: PartSpecPart['role'],
  at: [number, number, number],
  size: [number, number, number],
  t: number,
  grain: PartSpecPart['grain'] = 'length',
): PartSpecPart => ({
  id,
  parent,
  role,
  frame: { at, rot_z_deg: 0 },
  ops: [{ op: 'box', size }],
  finish_id: null,
  board_mm: t,
  grain,
});

/**
 * Parts, root first. The bottom is the root; every other part hangs from it, except a drawer
 * box, which hangs from its front (`drawer_2_box` under `drawer_2`), so removing a drawer removes
 * its subtree. Ids are by role and position: `shelf_1` is the lowest shelf.
 */
function makeParts(shelvesOf: (p: ShelfUnitParams) => number | undefined) {
  return (p: ShelfUnitParams): PartSpecPart[] => {
    const W = p.overall_width;
    const D = p.overall_depth;
    const H = p.overall_height;
    const t = p.board_thickness;
    const pitch = p.shelf_pitch;
    const { layout } = shelfLayout(p, { shelves: shelvesOf(p), pitch: false });
    if (!layout) throw new Error('shelf layout refused after resolve');
    const inner = W - 2 * t;
    const deep = D - BACK;
    const out: PartSpecPart[] = [
      board('bottom', null, 'bottom', [t, BACK, 0], [inner, deep, t], t, 'width'),
      board('side_l', 'bottom', 'side', [0, BACK, 0], [t, deep, H], t),
      board('side_r', 'bottom', 'side', [W - t, BACK, 0], [t, deep, H], t),
      board('top', 'bottom', 'top', [t, BACK, H - t], [inner, deep, t], t, 'width'),
      board('back', 'bottom', 'back', [0, 0, 0], [W, BACK, H], BACK, 'none'),
    ];
    for (let k = 1; k <= layout.drawers; k++) {
      const z = t + (k - 1) * pitch + GAP;
      const fw = inner - 2 * GAP;
      const id = `drawer_${k}`;
      out.push(board(id, 'bottom', 'front', [t + GAP, D - t, z], [fw, t, pitch - GAP], t));
      const dd = D - t - BACK - 2 * GAP;
      const dh = pitch - GAP - DRAWER_TOP_CLEAR_MM;
      const w = DRAWER_WALL_MM;
      out.push({
        id: `${id}_box`,
        parent: id,
        role: 'drawer_box',
        frame: { at: [t + GAP, BACK + GAP, z], rot_z_deg: 0 },
        ops: openTrayOps([fw, dd, dh], w),
        finish_id: null,
        board_mm: w,
        grain: 'width',
      });
    }
    if (layout.deck_z !== null)
      out.push(
        board('deck', 'bottom', 'shelf', [t, BACK, layout.deck_z], [inner, deep, t], t, 'width'),
      );
    layout.shelf_z.forEach((z, i) =>
      out.push(
        board(`shelf_${i + 1}`, 'bottom', 'shelf', [t, BACK, z], [inner, deep, t], t, 'width'),
      ),
    );
    return out;
  };
}

const size = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'size' }));
const position = (part_id_pattern: string, ...axes: ParamDrive['axis'][]): ParamDrive[] =>
  axes.map((axis) => ({ part_id_pattern, axis, measure: 'position' }));

/** Boards that span between the sides (x size `overall_width - 2 * board_thickness`). */
const SPANNING = '^(bottom|top|deck|shelf_\\d+)$';
const FRONT = '^drawer_\\d+$';
const BOX = '^drawer_\\d+_box$';
const SHELVES = '^(deck|shelf_\\d+)$';
/** Drawers above the first: their height above the bottom follows the pitch. */
const UPPER_FRONT = '^drawer_([2-9])$';
const UPPER_BOX = '^drawer_([2-9])_box$';

/**
 * AHS-P03.2 drives, checked both ways by the family tests. A count (`shelves`, `drawers`) moves
 * only positions, so it is never the single driver of a size; `shelf_pitch` moves nothing in a
 * shelf unit except the derived count.
 */
const DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  overall_width: [
    ...size(SPANNING, 'x'),
    ...position('^side_r$', 'x'),
    ...size('^back$', 'x'),
    ...size(FRONT, 'x'),
    ...size(BOX, 'x'),
  ],
  overall_depth: [
    ...size('^(bottom|top|deck|side_l|side_r|shelf_\\d+)$', 'y'),
    ...position(FRONT, 'y'),
    ...size(BOX, 'y'),
  ],
  overall_height: [
    ...size('^(side_l|side_r|back)$', 'z'),
    ...position('^top$', 'z'),
    ...position('^shelf_\\d+$', 'z'),
  ],
  board_thickness: [
    ...size(SPANNING, 'x', 'z'),
    ...position(SPANNING, 'x'),
    ...position('^(top|deck|shelf_\\d+)$', 'z'),
    ...size('^side_(l|r)$', 'x'),
    ...position('^side_r$', 'x'),
    ...size(FRONT, 'x', 'y'),
    ...position(FRONT, 'x', 'y', 'z'),
    ...size(BOX, 'x', 'y'),
    ...position(BOX, 'x', 'z'),
  ],
  shelf_pitch: [],
  shelves: position('^shelf_\\d+$', 'z'),
};

const STORAGE_DRIVES: Readonly<Record<string, readonly ParamDrive[]>> = {
  ...DRIVES,
  shelf_pitch: [
    ...size(FRONT, 'z'),
    ...position(UPPER_FRONT, 'z'),
    ...size(BOX, 'z'),
    ...position(UPPER_BOX, 'z'),
    ...position(SHELVES, 'z'),
  ],
  drawers: position(SHELVES, 'z'),
};

const SHELF_KEYS = [
  'overall_width',
  'overall_depth',
  'overall_height',
  'shelves',
  'shelf_pitch',
  'board_thickness',
] as const;
const STORAGE_KEYS = [...SHELF_KEYS, 'drawers'] as const;

/**
 * The typed shelf count travels with the resolved params so `parts` places what `resolve`
 * checked; a derived count is absent.
 */
const shelvesOf = (p: ShelfUnitParams) => p.shelves as number | undefined;

function family(
  name: 'shelf_unit' | 'storage',
  keys: readonly string[],
  drives: Readonly<Record<string, readonly ParamDrive[]>>,
): FamilyGenerator<ShelfUnitParams> {
  return {
    family: name satisfies PartFamily,
    version: `${name}@1`,
    keys,
    counts: name === 'storage' ? ['shelves', 'drawers'] : ['shelves'],
    resolve: makeResolve(name, keys),
    parts: makeParts(shelvesOf),
    contains: { shelf: 'error', front: 'error' },
    drives,
    // AHS-P09.4: a moulding on a carcass piece is decoration, so it may be drawn as its box.
    profileFallback: 'bbox',
    // AHS-P04.6 (AS-04): a bottom, two sides and a top make the carcass.
    requires: [
      { role: 'bottom', min: 1 },
      { role: 'side', min: 2 },
      { role: 'top', min: 1 },
    ],
    // AHS-P02.8: the sides stand on the bottom's ends and carry the top, the deck and each shelf.
    joins: [
      { a: '^side_[lr]$', b: '^bottom$', kind: 'contact', load_path: true },
      { a: '^(top|deck|shelf_\\d+)$', b: '^side_[lr]$', kind: 'contact', load_path: true },
    ],
  };
}

export const shelfUnitFamily = family('shelf_unit', SHELF_KEYS, DRIVES);
export const storageFamily = family('storage', STORAGE_KEYS, STORAGE_DRIVES);
