import type { PartCheckFinding, PartSpecPart, PlanCabinetRun } from '@tatva/contracts';
import { PART_SPEC_MAX_MM, PART_SPEC_MAX_PARTS } from '@tatva/contracts';
import { placeModules } from '../../modules/geometry';
import { CABINET_FIGURES as F, MODULE_LIBRARY } from '../../modules/library';
import { KITCHEN_FIGURES } from '../india';
import { moduleSolidParts } from './cabinet';
import { finding } from './errors';
import { DRAWER_TOP_CLEAR_MM, DRAWER_WALL_MM, openTrayOps } from './families/shelf-unit';
import type { PartJoin } from './families/types';

/**
 * AHS-P04.2: the geometry layer over the W3.03 cabinet modules. No new cabinet spec: every panel
 * is a `moduleParts` row placed by `moduleSolidParts` (AHS-P02.3), at its cut-list size. This file
 * adds only what a parts list cannot show, all of it visual:
 *
 * - a vertical-edge bevel on each shutter and drawer front (`bevel`, 0 to 3 mm; 0 leaves it out);
 * - a handle recess cut along the top edge of a floor unit's front, the bottom edge of a wall
 *   unit's or an upper front (`cut_box`, overshooting the faces it opens by 1 mm, PS-06);
 * - an open drawer-box shell behind each drawer front of a drawer unit (the `storage@1` tray);
 * - on a kitchen floor run, a plinth board under the carcass fronts and a counter slab over the
 *   counter-height modules, with sink and hob cut-outs only from a specified product's template.
 *
 * Every new size below is a Tatva estimate for drawing only. Nothing here is a fitting, load,
 * strength or manufacturing figure (D-RM-06, D-RM-07), and no maker module size is used.
 *
 * Off by default: nothing in the plan, the cut list, the 2D canvas or the plan GLB reads this
 * file. Only the `cabinet_run` compile input does, and only callers behind `features.part_model`
 * compile. `cabinet-pin.test.ts` pins the existing output byte for byte.
 */
export const CABINET_VISUAL_FIGURES = {
  shutter_bevel_mm: {
    value: 2,
    basis: 'estimate',
    note: 'visual rounding of the vertical shutter edges, 0 to 3 mm; 0 draws none',
  },
  handle_recess_height_mm: {
    value: 30,
    basis: 'estimate',
    note: 'visual handle groove height along one edge of a front',
  },
  handle_recess_depth_mm: {
    value: 6,
    basis: 'estimate',
    note: 'visual handle groove depth into the 18 mm front',
  },
  counter_slab_mm: {
    value: 40,
    basis: 'estimate',
    note: 'the 40 mm top the base_height_mm assumption already counts on; drawn as one slab',
  },
} as const;

const V = CABINET_VISUAL_FIGURES;
const BACK = F.back_mm.value;
const GAP = F.shutter_gap_mm.value;

/**
 * The contacts every cabinet module declares, over the part ids `moduleSolidParts` writes
 * (AHS-P02.8 G-06 to G-08). The sides stand on the bottom's ends and carry the top, the rails and
 * each shelf; the back is fixed on behind both sides; a loft sits on the carcass sides. Fronts,
 * doors and drawer boxes hang on fittings that are not drawn, so they declare nothing (G-08 skips
 * their roles). A declared contact is a drawing check, never a strength claim.
 */
export const CABINET_JOINS: readonly PartJoin[] = [
  { a: '^side_[lr]$', b: '^bottom$', kind: 'contact', load_path: true },
  {
    a: '^(top|rail_front|rail_back|shelf_\\d+|loft_shelf)$',
    b: '^side_[lr]$',
    kind: 'contact',
    load_path: true,
  },
  { a: '^back$', b: '^side_[lr]$', kind: 'contact' },
  { a: '^loft_side_l$', b: '^side_l$', kind: 'contact', load_path: true },
  { a: '^loft_side_r$', b: '^side_r$', kind: 'contact', load_path: true },
  { a: '^loft_top$', b: '^loft_side_[lr]$', kind: 'contact', load_path: true },
  { a: '^loft_back$', b: '^loft_side_[lr]$', kind: 'contact' },
];

export interface CabinetGeometryOptions {
  /** Draw the visual items (bevel, handle recess, drawer shells; plinth and counter on a run). */
  visual?: boolean;
  /** Bevel radius in mm, 0 to 3 (default `shutter_bevel_mm`); 0 draws no bevel. */
  bevel_mm?: number;
}

const FRONT_ROLES = new Set(['door', 'front']);

/** One module's placed parts, with any findings its layer adds (part ids in the module frame). */
export type CabinetModuleParts = ReturnType<typeof moduleSolidParts> & {
  findings?: PartCheckFinding[];
};

/**
 * AHS-P04.3: the per-module layer `cabinetRunGeometry` places, and the contacts each module
 * declares. The default is `cabinetModuleGeometry` with `CABINET_JOINS`; the wardrobe layer
 * (`wardrobe-geometry.ts`) wraps it, so the run placement is written once.
 */
export interface CabinetModuleLayer {
  geometry(run: PlanCabinetRun, moduleId: string, opts: CabinetGeometryOptions): CabinetModuleParts;
  joins: readonly PartJoin[];
}

/**
 * One module's parts in its local frame L (the frame `moduleSolidParts` documents), the cut-list
 * rows they came from, and the visual items when asked. With `visual: false` the parts are exactly
 * `moduleSolidParts`' parts.
 */
export function cabinetModuleGeometry(
  run: PlanCabinetRun,
  moduleId: string,
  opts: CabinetGeometryOptions = {},
): ReturnType<typeof moduleSolidParts> {
  const placed = moduleSolidParts(run, moduleId);
  if (!placed.parts || opts.visual === false) return placed;
  const m = run.modules.find((x) => x.id === moduleId)!;
  const r = opts.bevel_mm ?? V.shutter_bevel_mm.value;
  if (!Number.isInteger(r) || r < 0 || r > 3)
    throw new RangeError('the shutter bevel is a whole number of millimetres from 0 to 3');
  const wardrobe = m.kind === 'wardrobe';
  const parts: PartSpecPart[] = placed.parts.map((p) => {
    if (!FRONT_ROLES.has(p.role) || p.id.startsWith('inner_drawer')) return p;
    const box = p.ops[0];
    if (box?.op !== 'box') return p;
    const [w, t, h] = box.size;
    const ops: PartSpecPart['ops'] = [box];
    if (r >= 1) ops.push({ op: 'bevel', edges: 'vertical', r });
    // A wardrobe's tall shutters keep plain edges: a groove 2 m up is not a handle.
    if (!wardrobe) {
      const rh = V.handle_recess_height_mm.value;
      const rd = V.handle_recess_depth_mm.value;
      // Wall units and upper fronts are opened from below; floor fronts from the top.
      const below = run.tier === 'wall' || p.frame.at[2] * 2 > moduleHeight(placed.parts);
      ops.push({
        op: 'cut_box',
        at: [-1, t - rd, below ? -1 : h - rh],
        size: [w + 2, rd + 1, rh + 1],
      });
    }
    return { ...p, ops };
  });
  if (m.kind === 'drawer_base') parts.push(...drawerShells(run, parts));
  return { parts, cut: placed.cut };
}

const moduleHeight = (parts: readonly PartSpecPart[]) => {
  const side = parts.find((p) => p.id === 'side_l');
  return side?.ops[0]?.op === 'box' ? side.ops[0].size[2] : 0;
};

/**
 * An open tray behind each drawer front, inside the carcass: between the sides less the shutter
 * gap, from the gap in front of the back to the front, under its share of the clear height less
 * the `storage@1` top clearance. It hangs from its front (`drawer_front_k_box`).
 */
function drawerShells(run: PlanCabinetRun, parts: readonly PartSpecPart[]): PartSpecPart[] {
  const t = run.board_mm;
  const side = parts.find((p) => p.id === 'side_l')!;
  const right = parts.find((p) => p.id === 'side_r')!;
  const [, D, H] = (side.ops[0] as { size: [number, number, number] }).size;
  const fronts = parts.filter((p) => p.role === 'front');
  const n = fronts.length;
  const pitch = Math.floor((H - 2 * t) / n);
  const x0 = t + GAP;
  const w = right.frame.at[0] - GAP - x0;
  const y0 = BACK + GAP;
  const d = BACK + D - y0;
  const h = pitch - DRAWER_TOP_CLEAR_MM;
  return fronts.map((f, k) => ({
    id: `${f.id}_box`,
    parent: f.id,
    role: 'drawer_box',
    frame: { at: [x0, y0, t + k * pitch], rot_z_deg: 0 },
    ops: openTrayOps([w, d, h], DRAWER_WALL_MM),
    finish_id: null,
    board_mm: DRAWER_WALL_MM,
    grain: 'width',
  }));
}

/**
 * A sink or hob cut-out size from a specified (W3.01) product's own template. Only a caller that
 * read the line passes one; no size is ever assumed (doc 21 section 3.4). None is linked to a
 * cabinet module today, so every sink and hob gets the "size needed" finding.
 */
export interface CounterCutoutTemplate {
  module_id: string;
  width_mm: number;
  depth_mm: number;
}

export interface CabinetRunGeometry {
  /** Parts in the run frame R: origin at the run start on the wall face and the floor. */
  parts: PartSpecPart[];
  /** Module k (1-based along the run) uses the id prefix `m<k>_`; raw module ids stay out. */
  modules: { prefix: string; module_id: string; start_mm: number; width_mm: number }[];
  joins: PartJoin[];
  findings: PartCheckFinding[];
}

const COUNTER_TOP = F.leg_height_mm.value + F.base_height_mm.value;
const exact = (ids: readonly string[]) => `^(${ids.join('|')})$`;

/**
 * Every module of a run in one frame R: x along the run from its start (`placeModules`, so a
 * module starts where the widths before it end), y from the wall face towards the room, z up
 * from the floor (each module at its `bottom_mm`). A run whose length or part count is over the
 * part-spec limits is refused with the finding that says so, never cut short.
 */
export function cabinetRunGeometry(
  run: PlanCabinetRun,
  opts: CabinetGeometryOptions & {
    cutouts?: readonly CounterCutoutTemplate[];
    layer?: CabinetModuleLayer;
  } = {},
): CabinetRunGeometry | { parts: null; findings: PartCheckFinding[] } {
  if (run.length_mm > PART_SPEC_MAX_MM)
    return {
      parts: null,
      findings: [
        finding('PS-05', `the run is longer than the ${PART_SPEC_MAX_MM} mm a part frame allows`),
      ],
    };
  const parts: PartSpecPart[] = [];
  const joins: PartJoin[] = [];
  const findings: PartCheckFinding[] = [];
  const modules: CabinetRunGeometry['modules'] = [];
  const placed = placeModules(run, null);
  for (const pm of placed) {
    const prefix = `m${pm.index + 1}_`;
    modules.push({
      prefix,
      module_id: pm.module.id,
      start_mm: pm.start_mm,
      width_mm: pm.module.width_mm,
    });
    const g: CabinetModuleParts = opts.layer
      ? opts.layer.geometry(run, pm.module.id, opts)
      : cabinetModuleGeometry(run, pm.module.id, opts);
    for (const f of g.findings ?? [])
      findings.push({ ...f, part_id: f.part_id === null ? null : prefix + f.part_id });
    if (!g.parts) continue;
    for (const p of g.parts)
      parts.push({
        ...p,
        id: prefix + p.id,
        ...(p.parent ? { parent: prefix + p.parent } : {}),
        frame: {
          ...p.frame,
          at: [p.frame.at[0] + pm.start_mm, p.frame.at[1], p.frame.at[2] + pm.bottom_mm],
        },
      });
    for (const j of opts.layer?.joins ?? CABINET_JOINS)
      joins.push({ ...j, a: `^${prefix}${j.a.slice(1)}`, b: `^${prefix}${j.b.slice(1)}` });
  }
  const ids = new Set(parts.map((p) => p.id));
  // Neighbouring carcasses meet side to side (a drawing contact, not a fixing).
  for (let k = 1; k < placed.length; k++)
    if (ids.has(`m${k}_side_r`) && ids.has(`m${k + 1}_side_l`))
      joins.push({ a: `^m${k}_side_r$`, b: `^m${k + 1}_side_l$`, kind: 'contact' });

  if (opts.visual !== false && run.family !== 'wardrobe' && run.tier === 'base') {
    // Plinth: under each stretch of carcass floor units on legs, in shutter board, its face in
    // line with the carcass front (behind the shutters).
    const legs = (i: number) =>
      MODULE_LIBRARY[placed[i]!.module.kind].carcass && placed[i]!.bottom_mm > 0;
    const counter = (i: number) => {
      const p = placed[i]!;
      return (
        p.module.kind !== 'tall' &&
        p.module.kind !== 'appliance_housing' &&
        p.bottom_mm + p.height_mm === COUNTER_TOP
      );
    };
    for (const [s, e] of stretches(placed.length, legs)) {
      const n = parts.filter((p) => p.id.startsWith('plinth_')).length + 1;
      const front = BACK + Math.min(...placed.slice(s, e + 1).map((p) => p.depth_mm));
      const T = F.shutter_mm.value;
      const id = `plinth_${n}`;
      parts.push(
        slab(
          id,
          'plinth',
          [placed[s]!.start_mm, front - T, 0],
          [placed[e]!.end_mm - placed[s]!.start_mm, T, F.leg_height_mm.value],
          T,
        ),
      );
      const sides = range(s, e).flatMap((i) => [`m${i + 1}_side_l`, `m${i + 1}_side_r`]);
      joins.push({ a: `^${id}$`, b: exact(sides.filter((x) => ids.has(x))), kind: 'contact' });
    }
    // Counter: one slab over each stretch of counter-height modules, wall face to counter front.
    const depth = KITCHEN_FIGURES.counter_depth_mm.value;
    const T = V.counter_slab_mm.value;
    for (const [s, e] of stretches(placed.length, counter)) {
      // Numbered by id: a tall unit's or a housing's own `top` must not take a counter number.
      const n = parts.filter((p) => p.id.startsWith('counter_')).length + 1;
      const id = `counter_${n}`;
      const x0 = placed[s]!.start_mm;
      // A counter is a slab, not a board: no board thickness (so no PS-10 stock-board warning).
      const slabPart = slab(
        id,
        'top',
        [x0, 0, COUNTER_TOP],
        [placed[e]!.end_mm - x0, depth, T],
        null,
      );
      for (const i of range(s, e)) {
        const pm = placed[i]!;
        if (pm.module.kind !== 'sink_base' && pm.module.kind !== 'hob_base') continue;
        const what = pm.module.kind === 'sink_base' ? 'sink' : 'hob';
        const tpl = opts.cutouts?.find((c) => c.module_id === pm.module.id);
        // Only whole, positive millimetres that leave the slab around the opening (doc 21 3.4;
        // section 19 of AHS-P04.2: only integers reach a program).
        const fits =
          tpl &&
          [tpl.width_mm, tpl.depth_mm].every((v) => Number.isInteger(v) && v > 0) &&
          tpl.width_mm < pm.module.width_mm &&
          tpl.depth_mm < depth;
        if (!tpl || !fits) {
          findings.push(
            finding(
              'PS-11',
              tpl
                ? `Size needed: the ${what} cut-out size does not fit module ${pm.index + 1}, so none is drawn.`
                : `Size needed: the ${what} cut-out in module ${pm.index + 1} is drawn only from a specified ${what}'s template; none is linked, so none is drawn.`,
              'warning',
              id,
            ),
          );
          continue;
        }
        // Through the slab: overshoot top and bottom by 1 mm; the opening itself is exact.
        slabPart.ops.push({
          op: 'cut_box',
          at: [
            pm.start_mm - x0 + Math.floor((pm.module.width_mm - tpl.width_mm) / 2),
            Math.floor((depth - tpl.depth_mm) / 2),
            -1,
          ],
          size: [tpl.width_mm, tpl.depth_mm, T + 2],
        });
      }
      parts.push(slabPart);
      const tops = range(s, e).flatMap((i) => [`m${i + 1}_side_l`, `m${i + 1}_side_r`]);
      const under = tops.filter((x) => ids.has(x));
      if (under.length) joins.push({ a: `^${id}$`, b: exact(under), kind: 'contact' });
    }
  }
  if (parts.length > PART_SPEC_MAX_PARTS)
    return {
      parts: null,
      findings: [
        finding(
          'PS-01',
          `the run has ${parts.length} parts; at most ${PART_SPEC_MAX_PARTS} are drawn at once`,
        ),
      ],
    };
  return { parts, modules, joins, findings };
}

const range = (s: number, e: number) => Array.from({ length: e - s + 1 }, (_, i) => s + i);

/** Maximal runs of consecutive indices where `ok` holds, as [first, last]. */
function stretches(n: number, ok: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const s = i;
    while (i + 1 < n && ok(i + 1)) i++;
    out.push([s, i]);
  }
  return out;
}

function slab(
  id: string,
  role: PartSpecPart['role'],
  at: [number, number, number],
  size: [number, number, number],
  board_mm: number | null,
): PartSpecPart {
  return {
    id,
    role,
    frame: { at, rot_z_deg: 0 },
    ops: [{ op: 'box', size }],
    finish_id: null,
    board_mm,
    grain: 'none',
  };
}
