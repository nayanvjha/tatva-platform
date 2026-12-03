import type {
  CabinetEdges,
  CabinetPart,
  PlanCabinetModule,
  PlanCabinetRun,
  PlanFinding,
  PlanScene,
} from '@tatva/contracts';
import { overlaps, type Point } from '../geometry';
import type { PlanAnalysis } from '../plan/analyse';
import { furnitureBlocksFloor, furnitureFootprint, roomAt } from '../plan/furniture/clearance';
import { sourceLine } from '../plan/india/sources';
import { roomClearHeight } from '../plan/surfaces';
import { DEFAULT_RULES } from '../rules';
import type { FillOutcome } from './fill';
import { alongRun, runAxis, type PlacedModule } from './geometry';
import { CABINET_FIGURES as F, MODULE_LIBRARY, moduleSize } from './library';

/**
 * Scenario 2 W3.04: wardrobes on the W3.03 module engine (one engine, D-S2-3401). A wardrobe run
 * is a `cabinet_runs` entry with `family: 'wardrobe'`: sections of kind `wardrobe` with an inside
 * fitting (long hanging, double hanging, shelves, drawers) and an optional loft, hinged or sliding
 * shutters, fillers within the W3.03 limits. Parts, hardware and the cut list join the kitchen's.
 * Front clearances use WRD-01 (hinged), WRD-02 (drawers) and WRD-03 (sliding) from `rules.ts`,
 * still marked unverified there, so their findings are warnings with the rule's source.
 */

const WIDTHS = MODULE_LIBRARY.wardrobe.widths_mm;
const FMIN = F.filler_min_mm.value;
const FMAX = F.filler_max_mm.value;

/**
 * "Split into sections": equal sections of one library width, as few as fit, with the rest in at
 * most two fillers within limits; existing inside fittings and lofts are kept by position.
 */
export function splitSections(run: PlanCabinetRun): FillOutcome & { run: PlanCabinetRun } {
  const L = run.length_mm;
  const old = run.modules.filter((m) => m.kind === 'wardrobe');
  const min = Math.min(...WIDTHS);
  const fail = (reason: FillOutcome['reason']) => ({
    modules: run.modules,
    closed: false,
    reason,
    open_mm: L,
    run,
  });
  if (L < min) return { ...fail('too_short'), modules: [], run: { ...run, modules: [] } };
  // Equal sections first; else near-equal (some one library width narrower).
  const plans: number[][] = [];
  for (let n = Math.ceil(L / Math.max(...WIDTHS)); n <= Math.floor(L / min); n++)
    for (const w of WIDTHS) plans.push(Array.from({ length: n }, () => w));
  for (let n = Math.ceil(L / Math.max(...WIDTHS)); n <= Math.floor(L / min); n++)
    for (const w of WIDTHS)
      for (const w2 of WIDTHS.filter((x) => x < w))
        for (let k = 1; k < n; k++)
          plans.push([
            ...Array.from({ length: n - k }, () => w),
            ...Array.from({ length: k }, () => w2),
          ]);
  for (const widths of plans) {
    const rest = L - widths.reduce((a, b) => a + b, 0);
    if (rest < 0) continue;
    const fillers =
      rest === 0 ? [] : rest <= FMAX ? [rest] : [Math.floor(rest / 2), rest - Math.floor(rest / 2)];
    if (fillers.some((f) => f < FMIN || f > FMAX)) continue;
    const modules: PlanCabinetModule[] = [];
    const id = (k: number) => `${run.id.slice(0, 30)}-s${k}`;
    if (fillers.length === 2) modules.push({ id: id(0), kind: 'filler', width_mm: fillers[0]! });
    widths.forEach((w, k) => {
      const prev = old[k];
      modules.push({
        id: id(k + 1),
        kind: 'wardrobe',
        width_mm: w,
        inside: prev?.inside ?? (k % 2 === 0 ? 'long_hanging' : 'shelves'),
        ...(prev?.loft_mm ? { loft_mm: prev.loft_mm } : {}),
      });
    });
    const last = fillers.at(-1);
    if (last !== undefined)
      modules.push({ id: id(widths.length + 1), kind: 'filler', width_mm: last });
    return { modules, closed: true, reason: null, open_mm: 0, run: { ...run, modules } };
  }
  return fail('cannot_close');
}

/** The usable inside of a section after board thickness, as numbers and as text. */
export function wardrobeInner(
  run: PlanCabinetRun,
  m: PlanCabinetModule,
): { width: number; depth: number; hanging: number | null; text: string } {
  const { height_mm: H, depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const t = run.board_mm;
  const width = m.width_mm - 2 * t;
  // A sliding track takes about 100 mm of the depth in front of the carcass inside (assumption).
  const depth = D - F.back_mm.value - (run.shutter === 'sliding' ? 100 : 0);
  const clear = H - 2 * t - F.hanging_top_zone_mm.value;
  const hanging =
    m.inside === 'long_hanging'
      ? clear
      : m.inside === 'double_hanging'
        ? Math.floor((clear - t) / 2)
        : null;
  const n = (v: number) => v.toLocaleString('en-IN');
  const what =
    m.inside === 'long_hanging'
      ? `long hanging ${n(hanging!)} mm high`
      : m.inside === 'double_hanging'
        ? `two rails, each ${n(hanging!)} mm high`
        : m.inside === 'drawers'
          ? 'three drawers under two shelves'
          : 'shelves';
  return {
    width,
    depth,
    hanging,
    text: `${what}, ${n(width)} mm wide, ${n(depth)} mm deep inside`,
  };
}

const BAND_NONE: CabinetEdges = { l1: false, l2: false, w1: false, w2: false };
const BAND_FRONT: CabinetEdges = { l1: true, l2: false, w1: false, w2: false };
const BAND_ALL: CabinetEdges = { l1: true, l2: true, w1: true, w2: true };

const INSIDE_SHELVES: Record<NonNullable<PlanCabinetModule['inside']>, number> = {
  long_hanging: 1,
  double_hanging: 2,
  shelves: 5,
  drawers: 2,
};

/**
 * The parts of one wardrobe section (hand-checkable): two sides H by D, bottom and top (width less
 * two boards) by D, a 6 mm back W by H, shelves by the inside fitting at depth less 20, shutters
 * (hinged: one up to 500 mm wide, else two, `floor(W / n) - 3` by `H - 3`; sliding: one panel of
 * `W - 3` by `H - 3`), three inner drawer fronts of `width - 26` by 180, and a loft box above.
 */
export function wardrobeParts(
  run: PlanCabinetRun,
  m: PlanCabinetModule,
  carcass: string,
  shutter: string,
): CabinetPart[] {
  const { height_mm: H, depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const W = m.width_mm;
  const t = run.board_mm;
  const inner = W - 2 * t;
  const g = F.shutter_gap_mm.value;
  const out: CabinetPart[] = [];
  const part = (
    name: string,
    material: string,
    thickness: number,
    length: number,
    width: number,
    quantity: number,
    grain: CabinetPart['grain'],
    edges: CabinetEdges,
  ) => {
    if (quantity > 0 && length > 0 && width > 0)
      out.push({
        run_id: run.id,
        module_id: m.id,
        name,
        material,
        thickness_mm: thickness,
        length_mm: Math.round(length),
        width_mm: Math.round(width),
        quantity,
        grain,
        edges,
      });
  };
  const back = `Back panel ${F.back_mm.value} mm`;
  const sh = F.shutter_mm.value;
  part('Side', carcass, t, H, D, 2, 'length', BAND_FRONT);
  part('Bottom', carcass, t, inner, D, 1, 'none', BAND_FRONT);
  part('Top', carcass, t, inner, D, 1, 'none', BAND_FRONT);
  part('Back', back, F.back_mm.value, H, W, 1, 'none', BAND_NONE);
  part(
    'Shelf',
    carcass,
    t,
    inner,
    D - F.shelf_setback_mm.value,
    INSIDE_SHELVES[m.inside ?? 'shelves'],
    'none',
    BAND_FRONT,
  );
  if (m.inside === 'drawers')
    part('Inner drawer front', carcass, t, 180, inner - 26, 3, 'length', BAND_ALL);
  const cols = W <= 500 ? 1 : 2;
  if (run.shutter === 'sliding')
    part('Sliding shutter', shutter, sh, H - g, W - g, 1, 'length', BAND_ALL);
  else part('Shutter', shutter, sh, H - g, Math.floor(W / cols) - g, cols, 'length', BAND_ALL);
  const loft = m.loft_mm ?? 0;
  if (loft > 0) {
    part('Loft side', carcass, t, loft, D, 2, 'length', BAND_FRONT);
    part('Loft top', carcass, t, inner, D, 1, 'none', BAND_FRONT);
    part('Loft back', back, F.back_mm.value, loft, W, 1, 'none', BAND_NONE);
    part('Loft shutter', shutter, sh, loft - g, Math.floor(W / cols) - g, cols, 'length', BAND_ALL);
  }
  return out;
}

/** Hardware of one wardrobe run (hinges or a sliding track, rails, channels, handles, legs). */
export function wardrobeHardware(
  run: PlanCabinetRun,
  add: (
    item: 'hinge' | 'drawer_channel' | 'handle' | 'leg' | 'sliding_track' | 'hanging_rail',
    d: string,
    n: number,
  ) => void,
  hingesFor: (h: number) => number,
): void {
  const soft = run.hardware === 'soft_close';
  const { height_mm: H, depth_mm: D } = moduleSize('wardrobe', run.tier, run);
  const g = F.shutter_gap_mm.value;
  const sections = run.modules.filter((m) => m.kind === 'wardrobe');
  if (run.shutter === 'sliding' && sections.length)
    add('sliding_track', `Sliding wardrobe track set, ${run.length_mm} mm`, 1);
  for (const m of sections) {
    const cols = m.width_mm <= 500 ? 1 : 2;
    if (run.shutter === 'sliding') add('handle', 'Recessed pull', 1);
    else {
      add('handle', 'Handle', cols);
      add(
        'hinge',
        `${soft ? 'Soft-close concealed' : 'Concealed'} hinge, 35 mm cup`,
        hingesFor(H - g) * cols,
      );
    }
    const rails = m.inside === 'long_hanging' ? 1 : m.inside === 'double_hanging' ? 2 : 0;
    if (rails) add('hanging_rail', `Hanging rail, ${m.width_mm - 2 * run.board_mm} mm`, rails);
    if (m.inside === 'drawers') {
      const len = Math.floor((D - 50) / 50) * 50;
      add(
        'drawer_channel',
        `${soft ? 'Soft-close' : 'Ball-bearing'} drawer channel pair, ${len} mm`,
        3,
      );
      add('handle', 'Handle', 3);
    }
    if ((m.loft_mm ?? 0) > 0) {
      add('handle', 'Handle', cols);
      add('hinge', `${soft ? 'Soft-close concealed' : 'Concealed'} hinge, 35 mm cup`, 2 * cols);
    }
    add('leg', `Adjustable leg, ${F.leg_height_mm.value} mm`, m.width_mm >= 900 ? 6 : 4);
  }
}

const mm = (n: number) => `${Math.round(n).toLocaleString('en-IN')} mm`;

/**
 * W3.04 checks of one wardrobe run: the front clearance (CAB-17, WRD-01/02/03), the usable inside
 * (CAB-18) and a loft above the room's clear height (CAB-19, blocking).
 */
export function wardrobeFindings(
  scene: PlanScene,
  run: PlanCabinetRun,
  placed: readonly PlacedModule[],
  an: PlanAnalysis,
): PlanFinding[] {
  const out: PlanFinding[] = [];
  const ax = runAxis(run, an);
  if (!ax) return out;
  const { height_mm: H, depth_mm: D, bottom_mm } = moduleSize('wardrobe', run.tier, run);
  const sections = placed.filter((p) => p.module.kind === 'wardrobe');
  if (!sections.length) return out;

  // Front clearance: the zone in front of the carcass across the run.
  const drawers = sections.some((p) => p.module.inside === 'drawers');
  const rule =
    run.shutter === 'sliding' ? DEFAULT_RULES.wardrobe_sliding : DEFAULT_RULES.wardrobe_hinged;
  let need = rule.value_mm;
  let source = rule.source;
  if (drawers && D + DEFAULT_RULES.drawer_standing.value_mm > need) {
    need = D + DEFAULT_RULES.drawer_standing.value_mm;
    source = DEFAULT_RULES.drawer_standing.source;
  }
  const zone: Point[] = [
    alongRun(ax, 0, D),
    alongRun(ax, run.length_mm, D),
    alongRun(ax, run.length_mm, D + need),
    alongRun(ax, 0, D + need),
  ];
  const nOf = (p: Point) => (p.x - ax.o.x) * ax.inward.x + (p.y - ax.o.y) * ax.inward.y;
  for (const f of scene.furniture) {
    if (f.level_id !== run.level_id || !furnitureBlocksFloor(f)) continue;
    const poly = furnitureFootprint(f);
    if (!overlaps(zone, poly, 1)) continue;
    const gap = Math.max(0, Math.min(...poly.map(nOf)) - D);
    out.push({
      rule_id: 'CAB-17',
      severity: 'warning',
      basis: 'assumption',
      message: `The ${run.shutter === 'sliding' ? 'sliding shutters need' : drawers ? 'drawers need' : 'doors need'} about ${mm(need)} in front; the ${f.item.label.toLowerCase()} is ${mm(gap)} away.`,
      element_ids: [run.id, f.id],
      source,
    });
  }

  // Usable inside.
  for (const p of sections) {
    const inner = wardrobeInner(run, p.module);
    const hang = p.module.inside === 'long_hanging' || p.module.inside === 'double_hanging';
    const min =
      p.module.inside === 'long_hanging' ? F.long_hanging_min_mm : F.double_hanging_min_mm;
    if (hang && inner.hanging !== null && inner.hanging < min.value)
      out.push({
        rule_id: 'CAB-18',
        severity: 'warning',
        basis: 'assumption',
        message: `Section ${p.index + 1} hangs ${mm(inner.hanging)} clear; ${mm(min.value)} is the guide for ${p.module.inside === 'long_hanging' ? 'long clothes' : 'each rail'}.`,
        element_ids: [run.id, p.module.id],
        source: sourceLine(min.basis),
      });
    if (hang && inner.depth < F.hanging_depth_min_mm.value)
      out.push({
        rule_id: 'CAB-18',
        severity: 'warning',
        basis: 'assumption',
        message: `Section ${p.index + 1} is ${mm(inner.depth)} deep inside; hangers need about ${mm(F.hanging_depth_min_mm.value)}.`,
        element_ids: [run.id, p.module.id],
        source: sourceLine(F.hanging_depth_min_mm.basis),
      });
  }

  // A loft must stay under the room's clear height.
  const c = sections[0]!.poly;
  const centre = { x: (c[0]!.x + c[2]!.x) / 2, y: (c[0]!.y + c[2]!.y) / 2 };
  const room = roomAt(an, centre)?.room;
  if (room) {
    const clear = roomClearHeight(scene, room).value_mm;
    for (const p of sections) {
      const top = bottom_mm + H + (p.module.loft_mm ?? 0);
      if (top > clear)
        out.push({
          rule_id: 'CAB-19',
          severity: 'error',
          basis: 'geometric',
          message: `Section ${p.index + 1}${p.module.loft_mm ? ' with its loft' : ''} reaches ${mm(top)}, above the ${mm(clear)} ceiling.`,
          element_ids: [run.id, p.module.id],
          source: null,
        });
    }
  }
  return out;
}
