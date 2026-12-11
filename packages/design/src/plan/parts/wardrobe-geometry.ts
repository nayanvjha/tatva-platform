import type { PartCheckFinding, PartSpecPart, PlanCabinetRun } from '@tatva/contracts';
import { drawerRunnerLengthMm } from '../../modules/hardware';
import { CABINET_FIGURES as F, moduleSize } from '../../modules/library';
import { wardrobeInner } from '../../modules/wardrobe';
import {
  CABINET_JOINS,
  cabinetModuleGeometry,
  cabinetRunGeometry,
  type CabinetGeometryOptions,
  type CabinetModuleLayer,
  type CabinetModuleParts,
  type CabinetRunGeometry,
} from './cabinet-geometry';
import { finding } from './errors';
import { DRAWER_TOP_CLEAR_MM, DRAWER_WALL_MM, openTrayOps } from './families/shelf-unit';
import type { FrontSwing, PartJoin } from './families/types';

/**
 * AHS-P04.3: the wardrobe layer over the AHS-P04.2 cabinet geometry (W3.04 sections). No new
 * wardrobe spec and no new part size: every panel is a `wardrobeParts` row, placed by
 * `moduleSolidParts` and dressed by `cabinetModuleGeometry`, at its cut-list size. This layer
 * changes placement only, and adds what a parts list cannot show:
 *
 * - the inside by fitting: a long-hanging section's shelf at the top of its hanging zone, a
 *   double-hanging section's divider between two equal zones (both from `wardrobeInner`), and a
 *   drawers section's shelves spaced evenly above the inner drawers;
 * - a hanging rail (`cyl`, 32 segments) across each hanging zone, `wardrobeInner` width long;
 * - an open drawer box behind each inner drawer front, as deep as the runner (`hardware.ts`);
 * - sliding shutters on two tracks, alternate sections on the front track.
 *
 * Every new figure below is a Tatva estimate for drawing only, never a fitting, load, strength or
 * manufacturing figure, and no maker's rail or track is used (D-AHS-12 is open). The sliding
 * shutter overlap has no rule in the code, so none is drawn and the run says so.
 *
 * Off by default: only the `wardrobe_run` compile input reads this file, and only callers behind
 * `features.part_model` compile. `wardrobe-pin.test.ts` pins every existing wardrobe output.
 */
export const WARDROBE_VISUAL_FIGURES = {
  rail_drop_mm: {
    value: 50,
    basis: 'estimate',
    note: 'from the underside of the shelf over a hanging zone to the top of its rail; to be sourced',
  },
  rail_radius_mm: {
    value: 12,
    basis: 'estimate',
    note: 'a 24 mm round hanging rail, drawn only; to be sourced',
  },
  rail_segments: {
    value: 32,
    basis: 'estimate',
    note: 'faces round the rail (doc 21 section 4 default), visual only',
  },
} as const;

const W = WARDROBE_VISUAL_FIGURES;
const BACK = F.back_mm.value;
const GAP = F.shutter_gap_mm.value;
const SHUTTER = F.shutter_mm.value;

/** The wardrobe contacts: the cabinet ones, and each rail between the two sides. */
export const WARDROBE_JOINS: readonly PartJoin[] = [
  ...CABINET_JOINS,
  { a: '^hanging_rail_\\d$', b: '^side_[lr]$', kind: 'contact' },
];

/** A hanging zone of one section in frame L: clear height from `bottom` to `top` (mm). */
export interface HangingZone {
  rail_id: string;
  bottom: number;
  top: number;
}

const boxOf = (p: PartSpecPart) => (p.ops[0] as { size: [number, number, number] }).size;
const withZ = (p: PartSpecPart, z: number): PartSpecPart => ({
  ...p,
  frame: { ...p.frame, at: [p.frame.at[0], p.frame.at[1], z] },
});

/**
 * One wardrobe section's parts in its local frame L (the `moduleSolidParts` frame), the cut-list
 * rows they came from, and the findings of the family rules. A filler (or any part of a run that
 * is not a wardrobe section) is the cabinet layer's output unchanged. With `visual: false` only
 * the panels are returned (re-placed, never resized), for RT-9.
 */
export function wardrobeModuleGeometry(
  run: PlanCabinetRun,
  moduleId: string,
  opts: CabinetGeometryOptions = {},
): CabinetModuleParts {
  const base = cabinetModuleGeometry(run, moduleId, opts);
  const m = run.modules.find((x) => x.id === moduleId);
  if (!base.parts || m?.kind !== 'wardrobe' || run.family !== 'wardrobe') return base;
  const { height_mm: H, depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const t = run.board_mm;
  const inner = wardrobeInner(run, m);
  const shelves = base.parts.filter((p) => /^shelf_\d+$/.test(p.id));
  const drawers = base.parts.filter((p) => /^inner_drawer_\d+$/.test(p.id));
  const z = new Map<string, number>();
  const zones: HangingZone[] = [];

  // The inside by fitting, from `wardrobeInner`'s own figures (hanging clear, top zone).
  const zoneTop = t + (inner.hanging ?? 0);
  if (m.inside === 'long_hanging' && shelves.length === 1) {
    z.set(shelves[0]!.id, zoneTop);
    zones.push({ rail_id: 'hanging_rail_1', bottom: t, top: zoneTop });
  } else if (m.inside === 'double_hanging' && shelves.length === 2) {
    const h = inner.hanging!;
    // The divider over the lower zone, then the shelf over the upper one at the top zone.
    const clear = H - 2 * t - F.hanging_top_zone_mm.value;
    const top = t + clear;
    z.set(shelves[0]!.id, t + h);
    z.set(shelves[1]!.id, top);
    zones.push({ rail_id: 'hanging_rail_1', bottom: t, top: t + h });
    zones.push({ rail_id: 'hanging_rail_2', bottom: 2 * t + h, top });
  } else if (m.inside === 'drawers' && drawers.length) {
    // Shelves evenly in the clear height over the drawers, as `moduleSolidParts` spaces them
    // over the bottom.
    const from = Math.max(...drawers.map((p) => p.frame.at[2] + boxOf(p)[2]));
    const n = shelves.length;
    const clear = H - t - from - n * t;
    shelves.forEach((s, k) => z.set(s.id, from + Math.floor(((k + 1) * clear) / (n + 1)) + k * t));
  }

  // Sliding: the second, fourth, ... section stands on the front track, one shutter and the
  // shutter gap in front of the back track (drawing positions from the existing figures).
  const order = run.modules.filter((x) => x.kind === 'wardrobe').findIndex((x) => x.id === m.id);
  const frontTrack = run.shutter === 'sliding' && order % 2 === 1;

  const parts: PartSpecPart[] = base.parts.map((p) => {
    const at = z.get(p.id);
    if (at !== undefined) return withZ(p, at);
    if (frontTrack && p.role === 'door' && !p.id.startsWith('loft_')) {
      const [x, y, zz] = p.frame.at;
      return { ...p, frame: { ...p.frame, at: [x, y + SHUTTER + GAP, zz] } };
    }
    return p;
  });

  if (opts.visual !== false) {
    // A rail across each hanging zone, from side to side, centred in the hanging depth.
    const r = W.rail_radius_mm.value;
    const yc = BACK + Math.floor(inner.depth / 2);
    for (const zn of zones)
      parts.push({
        id: zn.rail_id,
        role: 'hanging_rod',
        frame: { at: [t, yc - r, zn.top - W.rail_drop_mm.value - 2 * r], rot_z_deg: 0 },
        ops: [{ op: 'cyl', r, h: inner.width, axis: 'x', segments: W.rail_segments.value }],
        finish_id: null,
        board_mm: null,
        grain: 'none',
      });
    // An open drawer box behind each inner drawer front, as wide as the front, as deep as the
    // runner (`drawerRunnerLengthMm`), under the drawer pitch less the `storage@1` top clearance.
    const len = drawerRunnerLengthMm(D);
    const pitch = drawers.length > 1 ? drawers[1]!.frame.at[2] - drawers[0]!.frame.at[2] : 0;
    for (const f of drawers) {
      const [w, , h] = boxOf(f);
      const height = pitch > 0 ? Math.min(h, pitch - DRAWER_TOP_CLEAR_MM) : h;
      parts.push({
        id: `${f.id}_box`,
        parent: f.id,
        role: 'drawer_box',
        frame: { at: [f.frame.at[0], f.frame.at[1] - len, f.frame.at[2]], rot_z_deg: 0 },
        ops: openTrayOps([w, len, height], DRAWER_WALL_MM),
        finish_id: null,
        board_mm: DRAWER_WALL_MM,
        grain: 'width',
      });
    }
  }
  const findings = wardrobeFamilyFindings(run, parts, zones);
  if (findings.some((f) => f.severity === 'error'))
    return { parts: null, reason: findings[0]!.message, findings };
  return { parts, cut: base.cut, findings };
}

/**
 * The AHS-P04.3 family rules on one section's placed parts (prompt section 17), all G-12 errors:
 * a drawer box deeper than the carcass, a shelf above the carcass top, a rail outside its hanging
 * zone. Within the run limits the layer never trips them; they guard the placement itself.
 */
export function wardrobeFamilyFindings(
  run: PlanCabinetRun,
  parts: readonly PartSpecPart[],
  zones: readonly HangingZone[],
): PartCheckFinding[] {
  const out: PartCheckFinding[] = [];
  const { height_mm: H, depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const t = run.board_mm;
  for (const p of parts) {
    const [x, y, z] = p.frame.at;
    if (p.role === 'drawer_box') {
      const [, d] = boxOf(p);
      if (y < BACK || y + d > BACK + D)
        out.push(finding('G-12', `${p.id} is deeper than the carcass (${D} mm)`, 'error', p.id));
    }
    if (/^shelf_\d+$/.test(p.id) && (z < t || z + boxOf(p)[2] > H - t))
      out.push(finding('G-12', `${p.id} is above the carcass top`, 'error', p.id));
    if (p.role === 'hanging_rod') {
      const zn = zones.find((q) => q.rail_id === p.id);
      const op = p.ops[0] as { r: number; h: number };
      const inside =
        zn !== undefined &&
        z >= zn.bottom &&
        z + 2 * op.r <= zn.top &&
        x >= t &&
        y >= BACK &&
        y + 2 * op.r <= BACK + D;
      if (!inside)
        out.push(finding('G-12', `${p.id} lies outside its hanging zone`, 'error', p.id));
    }
  }
  return out;
}

/** The wardrobe layer as `cabinetRunGeometry` places it. */
export const WARDROBE_LAYER: CabinetModuleLayer = {
  geometry: wardrobeModuleGeometry,
  joins: WARDROBE_JOINS,
};

/**
 * A whole wardrobe run in its run frame R (the `cabinetRunGeometry` frame and ids), with the run
 * notes: a PS-12 warning that the rails are drawn at estimates, and on a sliding run a PS-11
 * "size needed" warning for the shutter overlap. A kitchen run is refused (PS-01); a family rule
 * error in any section refuses the whole run, never cuts it short.
 */
export function wardrobeRunGeometry(
  run: PlanCabinetRun,
  opts: CabinetGeometryOptions = {},
): CabinetRunGeometry | { parts: null; findings: PartCheckFinding[] } {
  if (run.family !== 'wardrobe')
    return { parts: null, findings: [finding('PS-01', 'the run is not a wardrobe run')] };
  const g = cabinetRunGeometry(run, { ...opts, layer: WARDROBE_LAYER });
  if (!g.parts) return g;
  if (g.findings.some((f) => f.severity === 'error')) return { parts: null, findings: g.findings };
  const notes: PartCheckFinding[] = [];
  if (g.parts.some((p) => p.role === 'hanging_rod'))
    notes.push(
      finding(
        'PS-12',
        `hanging rails are drawn at estimates (${W.rail_radius_mm.value * 2} mm round, ${W.rail_drop_mm.value} mm under the shelf); no rail rule or product is sourced yet`,
        'warning',
      ),
    );
  if (run.shutter === 'sliding')
    notes.push(
      finding(
        'PS-11',
        'Size needed: the wardrobe rules give no sliding shutter overlap, so the shutters are drawn edge to edge on two tracks.',
        'warning',
      ),
    );
  return { ...g, findings: [...g.findings, ...notes] };
}

/**
 * Room in front of one wardrobe section (doc 21 section 8): a hinged shutter sweeps its own width;
 * an inner drawer pulls out its runner length (`drawerRunnerLengthMm`, a Tatva assumption); a
 * sliding shutter needs none. The larger one counts. Not yet read by `clearanceZones`; the
 * W3.04 clearance findings (CAB-17 with WRD-01 to WRD-03) are unchanged.
 */
export function wardrobeFrontSwing(run: PlanCabinetRun, moduleId: string): FrontSwing {
  const m = run.modules.find((x) => x.id === moduleId);
  if (!m || m.kind !== 'wardrobe')
    return { mm: 0, basis: 'not a wardrobe section: nothing opens', findings: [] };
  const { depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const cols = m.width_mm <= 500 ? 1 : 2;
  const leaf = run.shutter === 'sliding' ? 0 : Math.floor(m.width_mm / cols) - GAP;
  const pull = m.inside === 'drawers' ? drawerRunnerLengthMm(D) : 0;
  return {
    mm: Math.max(leaf, pull),
    basis:
      pull > leaf
        ? 'doc 21 section 6: inner drawer extension = channel length floor((D - 50) / 50) * 50 (Tatva assumption, modules/hardware.ts)'
        : leaf > 0
          ? 'hinged shutter width, which its swing sweeps (wardrobeParts, Tatva assumption)'
          : 'sliding shutters open in their own plane',
    findings: [],
  };
}
