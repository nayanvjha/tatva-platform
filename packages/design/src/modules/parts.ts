import type {
  CabinetEdges,
  CabinetPart,
  CabinetScheduleRow,
  CabinetSheetCount,
  PlanCabinetModule,
  PlanCabinetRun,
} from '@tatva/contracts';
import { wardrobeInner, wardrobeParts } from './wardrobe';
import { CABINET_FIGURES as F, CARCASS_LABEL, MODULE_LIBRARY, moduleSize } from './library';

/**
 * Scenario 2 W3.03: the parts of each module in integer millimetres, with edge banding per edge.
 * One construction rule set, written down so every size can be checked by hand (AC-07):
 *
 * - Sides: two, height by depth, the front long edge banded.
 * - Bottom: width less two boards, by depth, front edge banded (none in an appliance housing,
 *   which stands on the floor; it has a fixed loft shelf instead).
 * - Floor units (base, sink, hob, drawer, corner) have two top rails (width less two boards, by
 *   100 mm), the front one banded; wall, tall and housing units have a full top.
 * - Back: 6 mm, the full width by the full height, no banding; a sink unit has none (plumbing).
 * - Shelves: width less two boards, by depth less 20 mm, front edge banded: one in a base, hob,
 *   corner and wall unit, four in a tall unit, none in a sink or drawer unit.
 * - Shutters: one up to 450 mm wide, else two; each `floor(width / n) - 3` by `height - 3`, all
 *   four edges banded. A tall unit has a lower row two thirds high and an upper row. A drawer unit
 *   has three fronts of `width - 3` by `floor(height / 3) - 3`. A housing has loft shutters over
 *   the 1,800 mm clear space. A blind corner shows a shutter only beside the corner square.
 * - Filler: one strip, height by width, in the shutter board, both long edges banded.
 *
 * Length is the grain direction for sides and fronts; carcass shelves and backs have none. No
 * machine code, toolpaths or nesting (D-RM-06).
 */

const BAND_NONE: CabinetEdges = { l1: false, l2: false, w1: false, w2: false };
const BAND_FRONT: CabinetEdges = { l1: true, l2: false, w1: false, w2: false };
const BAND_LONG: CabinetEdges = { l1: true, l2: true, w1: false, w2: false };
const BAND_ALL: CabinetEdges = { l1: true, l2: true, w1: true, w2: true };

const FLOOR_RAILS = new Set(['base', 'sink_base', 'hob_base', 'drawer_base', 'corner_base']);
const SHELVES: Partial<Record<PlanCabinetModule['kind'], number>> = {
  base: 1,
  hob_base: 1,
  corner_base: 1,
  wall: 1,
  tall: 4,
};

export function carcassMaterial(run: PlanCabinetRun): string {
  return `${CARCASS_LABEL[run.carcass]} ${run.board_mm} mm`;
}
export function shutterMaterial(run: PlanCabinetRun): string {
  return `Shutter board ${F.shutter_mm.value} mm, ${run.shutter_finish ?? 'finish not chosen'}`;
}
const BACK_MATERIAL = `Back panel ${F.back_mm.value} mm`;

/** Shutters (or fronts) of a module: width, height and count, before grouping. */
export function moduleFronts(
  kind: PlanCabinetModule['kind'],
  width: number,
  height: number,
): { name: string; w: number; h: number; n: number }[] {
  const g = F.shutter_gap_mm.value;
  const cols = width <= 450 ? 1 : 2;
  const leaf = (h: number, name = 'Shutter') => ({
    name,
    w: Math.floor(width / cols) - g,
    h,
    n: cols,
  });
  switch (kind) {
    case 'base':
    case 'sink_base':
    case 'hob_base':
    case 'wall':
      return [leaf(height - g)];
    case 'drawer_base':
      return [{ name: 'Drawer front', w: width - g, h: Math.floor(height / 3) - g, n: 3 }];
    case 'tall': {
      const lower = Math.floor((height * 2) / 3);
      return [leaf(lower - g, 'Lower shutter'), leaf(height - lower - g, 'Upper shutter')];
    }
    case 'appliance_housing':
      return [leaf(height - F.housing_clear_mm.value - g, 'Loft shutter')];
    case 'corner_base': {
      const open = width - MODULE_LIBRARY.corner_base.widths_mm.at(-1)!;
      return open > g ? [{ name: 'Shutter', w: open - g, h: height - g, n: 1 }] : [];
    }
    default:
      return [];
  }
}

/** A carcass height and depth that replace the library size (AHS-P04.4 `free_cabinet@1`). */
export interface ModuleSizeOverride {
  height_mm: number;
  depth_mm: number;
}

/**
 * The parts of one module, grouped by identical size. `size` (AHS-P04.4) replaces the library
 * height and depth for a free-standing cabinet with typed sizes; absent, nothing changes.
 */
export function moduleParts(
  run: PlanCabinetRun,
  m: PlanCabinetModule,
  size?: ModuleSizeOverride,
): CabinetPart[] {
  if (m.kind === 'wardrobe')
    return wardrobeParts(run, m, carcassMaterial(run), shutterMaterial(run));
  const { height_mm: H, depth_mm: D } = size ?? moduleSize(m.kind, run.tier, run);
  const W = m.width_mm;
  const t = run.board_mm;
  const out: CabinetPart[] = [];
  const carcass = carcassMaterial(run);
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
  if (m.kind === 'filler') {
    part('Filler', shutterMaterial(run), F.shutter_mm.value, H, W, 1, 'length', BAND_LONG);
    return out;
  }
  if (!MODULE_LIBRARY[m.kind].carcass) return out;
  const inner = W - 2 * t;
  part('Side', carcass, t, H, D, 2, 'length', BAND_FRONT);
  if (m.kind !== 'appliance_housing') part('Bottom', carcass, t, inner, D, 1, 'none', BAND_FRONT);
  if (FLOOR_RAILS.has(m.kind)) {
    part('Front rail', carcass, t, inner, F.rail_mm.value, 1, 'none', BAND_FRONT);
    part('Back rail', carcass, t, inner, F.rail_mm.value, 1, 'none', BAND_NONE);
  } else part('Top', carcass, t, inner, D, 1, 'none', BAND_FRONT);
  if (m.kind === 'appliance_housing')
    part('Loft shelf', carcass, t, inner, D, 1, 'none', BAND_FRONT);
  if (m.kind !== 'sink_base')
    part('Back', BACK_MATERIAL, F.back_mm.value, H, W, 1, 'none', BAND_NONE);
  const shelves = SHELVES[m.kind] ?? 0;
  part('Shelf', carcass, t, inner, D - F.shelf_setback_mm.value, shelves, 'none', BAND_FRONT);
  for (const f of moduleFronts(m.kind, W, H))
    part(f.name, shutterMaterial(run), F.shutter_mm.value, f.h, f.w, f.n, 'length', BAND_ALL);
  return out;
}

export function runParts(run: PlanCabinetRun): CabinetPart[] {
  return run.modules.flatMap((m) => moduleParts(run, m));
}

/** The cabinet schedule: one row per module in run order. */
export function cabinetSchedule(runs: readonly PlanCabinetRun[]): CabinetScheduleRow[] {
  return runs.flatMap((run) =>
    run.modules.map((m, i) => {
      const size = moduleSize(m.kind, run.tier, run);
      const spec = MODULE_LIBRARY[m.kind];
      return {
        run_id: run.id,
        module_id: m.id,
        position: i + 1,
        kind: m.kind,
        label: `${spec.label} ${m.width_mm}`,
        width_mm: m.width_mm,
        height_mm: size.height_mm,
        depth_mm: size.depth_mm,
        bottom_mm: size.bottom_mm,
        material:
          m.kind === 'open'
            ? 'None'
            : m.kind === 'filler'
              ? shutterMaterial(run)
              : carcassMaterial(run),
        finish: m.kind === 'open' ? null : run.shutter_finish,
        inner: m.kind === 'wardrobe' ? wardrobeInner(run, m).text : null,
      };
    }),
  );
}

/** Sheets per board type: parts area over the usable sheet area (an estimate, D-RM-07). */
export function sheetCounts(parts: readonly CabinetPart[]): CabinetSheetCount[] {
  const [sl, sw] = F.sheet_mm.value;
  const usable = (sl * sw * F.sheet_yield.value) / 1e6;
  const by = new Map<string, { material: string; thickness: number; area: number }>();
  for (const p of parts) {
    const key = `${p.material}|${p.thickness_mm}`;
    const row = by.get(key) ?? { material: p.material, thickness: p.thickness_mm, area: 0 };
    row.area += (p.length_mm * p.width_mm * p.quantity) / 1e6;
    by.set(key, row);
  }
  return [...by.values()].map((r) => ({
    material: r.material,
    thickness_mm: r.thickness,
    parts_area_m2: Math.round(r.area * 1000) / 1000,
    sheets: Math.ceil(r.area / usable),
    basis: `Estimate: parts area over ${sl} by ${sw} mm sheets at ${F.sheet_yield.value * 100} percent yield; no nesting. A supplier's count follows D-RM-07.`,
  }));
}
