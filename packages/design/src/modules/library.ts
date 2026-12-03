import type { CabinetCarcass, CabinetModuleKind, PlanCabinetRun } from '@tatva/contracts';
import { KITCHEN_FIGURES } from '../plan/india';
import { sourceLine, type FigureBasis } from '../plan/india/sources';

/**
 * Scenario 2 W3.03: the modular cabinet library. Every size carries its basis, as `KITCHEN_FIGURES`
 * does: a sourced figure where one exists (the counter depth, NKBA Guideline 25), otherwise a
 * Tatva assumption that needs a professional's review. No maker's sheet has been read; a named
 * supplier's sizes follow D-RM-07. Widths are in 50 mm steps so the filler can always close a run
 * of 450 mm or more (`fill.ts`). Tatva AI never sets any of these numbers.
 */

const assume = (reason: string): FigureBasis => ({ source_id: 'tatva-assumption', reason });

export type CabinetTier = PlanCabinetRun['tier'];

export interface ModuleSpec {
  kind: CabinetModuleKind;
  label: string;
  tier: CabinetTier;
  /** Allowed widths, widest first (a filler's are its limits instead). */
  widths_mm: readonly number[];
  height_mm: number;
  depth_mm: number;
  /** Above the floor (mm) of the carcass bottom (legs below floor units). */
  bottom_mm: number;
  /** True when the module has a carcass (sides, bottom, top or rails, back). */
  carcass: boolean;
  /** True when the filler may change it ("Fill with modules" refills these). */
  refillable: boolean;
  basis: FigureBasis;
}

const COUNTER_DEPTH = KITCHEN_FIGURES.counter_depth_mm.value;

export const CABINET_FIGURES = {
  leg_height_mm: {
    value: 100,
    basis: assume('adjustable legs under floor units behind a plinth; common Indian practice'),
  },
  base_height_mm: {
    value: 720,
    basis: assume(
      'floor-unit carcass; with 100 mm legs and a 40 mm top the counter stands at about 860 mm, under the 900 mm counter height in KITCHEN_FIGURES',
    ),
  },
  counter_overhang_mm: {
    value: 50,
    basis: assume('the counter top overhangs the shutters by about 50 mm'),
  },
  wall_height_mm: { value: 720, basis: assume('wall-unit carcass height') },
  wall_depth_mm: { value: 300, basis: assume('wall-unit depth; common Indian practice') },
  wall_bottom_mm: {
    value: 1_450,
    basis: assume(
      'wall-unit bottom about 600 mm above an 860 mm counter (clear of a chimney and a standing cook)',
    ),
  },
  tall_height_mm: {
    value: 2_070,
    basis: assume('tall carcass; with legs its top lines up with the wall units (2,170 mm)'),
  },
  housing_depth_mm: {
    value: 600,
    basis: assume('a fridge housing deep enough for a common double-door fridge'),
  },
  housing_clear_mm: {
    value: 1_800,
    basis: assume('clear height for the appliance below the loft shelf of a housing'),
  },
  back_mm: { value: 6, basis: assume('a 6 mm back panel, nailed and glued') },
  shutter_mm: { value: 18, basis: assume('18 mm shutter board') },
  shutter_gap_mm: { value: 3, basis: assume('a 3 mm gap around each shutter and drawer front') },
  shelf_setback_mm: { value: 20, basis: assume('shelves stand 20 mm back from the front edge') },
  rail_mm: { value: 100, basis: assume('100 mm front and back top rails on floor units') },
  filler_min_mm: {
    value: 25,
    basis: assume('a filler thinner than 25 mm cannot be fixed or scribed'),
  },
  filler_max_mm: {
    value: 150,
    basis: assume('a gap wider than 150 mm is worth a module, not a filler'),
  },
  fillers_per_span_max: { value: 2, basis: assume('one filler at each end of a span at most') },
  shelf_span_review_mm: {
    value: 750,
    basis: assume(
      'a loaded 18 mm board shelf wider than about 750 mm clear may sag; a professional decides',
    ),
  },
  sheet_mm: {
    value: [2_440, 1_220] as const,
    basis: assume('the common 8 by 4 ft board sheet sold in India'),
  },
  wardrobe_height_mm: {
    value: 2_100,
    basis: assume('a wardrobe carcass on a 100 mm plinth, its top at 2,200 mm; a loft goes above'),
  },
  wardrobe_depth_mm: {
    value: 600,
    basis: assume('a hanging wardrobe depth: a coat hanger is about 450 to 500 mm wide'),
  },
  hanging_depth_min_mm: {
    value: 530,
    basis: assume('the least inside depth for clothes on hangers facing the door'),
  },
  long_hanging_min_mm: {
    value: 1_400,
    basis: assume('the least clear height for long clothes (dresses, coats)'),
  },
  double_hanging_min_mm: {
    value: 850,
    basis: assume('the least clear height of each rail for shirts and folded trousers'),
  },
  hanging_top_zone_mm: {
    value: 350,
    basis: assume('a top shelf over the rail, with room to lift a hanger off'),
  },
  sheet_yield: {
    value: 0.8,
    basis: assume('80 percent of a sheet ends up in parts (no nesting is done, D-RM-06)'),
  },
} as const;

const F = CABINET_FIGURES;
const STD = [900, 800, 750, 600, 500, 450, 400, 300, 200, 150] as const;
const BASE_DEPTH = COUNTER_DEPTH - F.counter_overhang_mm.value;

const std = assume(
  'a common modular width series in 50 mm steps (150 to 900 mm); no maker sheet read, D-RM-07',
);

export const MODULE_LIBRARY: Record<CabinetModuleKind, ModuleSpec> = {
  base: {
    kind: 'base',
    label: 'Base unit',
    tier: 'base',
    widths_mm: STD,
    height_mm: F.base_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: true,
    basis: std,
  },
  sink_base: {
    kind: 'sink_base',
    label: 'Sink unit',
    tier: 'base',
    widths_mm: [900, 750, KITCHEN_FIGURES.sink_width_mm.value],
    height_mm: F.base_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: KITCHEN_FIGURES.sink_width_mm.basis,
  },
  hob_base: {
    kind: 'hob_base',
    label: 'Hob unit',
    tier: 'base',
    widths_mm: [900, 750, KITCHEN_FIGURES.hob_width_mm.value],
    height_mm: F.base_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: KITCHEN_FIGURES.hob_width_mm.basis,
  },
  drawer_base: {
    kind: 'drawer_base',
    label: 'Drawer unit',
    tier: 'base',
    widths_mm: [900, 800, 750, 600, 500, 450, 400],
    height_mm: F.base_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: std,
  },
  corner_base: {
    kind: 'corner_base',
    label: 'Corner unit',
    tier: 'base',
    widths_mm: [1_050, 900, COUNTER_DEPTH],
    height_mm: F.base_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: assume(
      `a blind corner: the counter depth square (${COUNTER_DEPTH} mm, NKBA Guideline 25) or a wider unit with a door beside it`,
    ),
  },
  tall: {
    kind: 'tall',
    label: 'Tall unit',
    tier: 'base',
    widths_mm: [600, 450],
    height_mm: F.tall_height_mm.value,
    depth_mm: BASE_DEPTH,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: std,
  },
  appliance_housing: {
    kind: 'appliance_housing',
    label: 'Appliance housing',
    tier: 'base',
    widths_mm: [900, 750, KITCHEN_FIGURES.fridge_width_mm.value, 600],
    height_mm: F.tall_height_mm.value,
    depth_mm: F.housing_depth_mm.value,
    bottom_mm: F.leg_height_mm.value,
    carcass: true,
    refillable: false,
    basis: KITCHEN_FIGURES.fridge_width_mm.basis,
  },
  wall: {
    kind: 'wall',
    label: 'Wall unit',
    tier: 'wall',
    widths_mm: STD,
    height_mm: F.wall_height_mm.value,
    depth_mm: F.wall_depth_mm.value,
    bottom_mm: F.wall_bottom_mm.value,
    carcass: true,
    refillable: true,
    basis: std,
  },
  open: {
    kind: 'open',
    label: 'Open space',
    tier: 'wall',
    widths_mm: [],
    height_mm: F.wall_height_mm.value,
    depth_mm: 0,
    bottom_mm: F.wall_bottom_mm.value,
    carcass: false,
    refillable: false,
    basis: assume('space left free over a window, a chimney or a counter; any width'),
  },
  wardrobe: {
    kind: 'wardrobe',
    label: 'Wardrobe section',
    tier: 'base',
    widths_mm: [1_000, 900, 800, 750, 600, 500, 450],
    height_mm: 2_100,
    depth_mm: 600,
    bottom_mm: 100,
    carcass: true,
    refillable: true,
    basis: assume(
      'wardrobe section widths in 50 mm steps (450 to 1,000 mm); no maker sheet read, D-RM-07',
    ),
  },
  filler: {
    kind: 'filler',
    label: 'Filler',
    tier: 'base',
    widths_mm: [F.filler_max_mm.value, F.filler_min_mm.value],
    height_mm: F.base_height_mm.value,
    depth_mm: F.shutter_mm.value,
    bottom_mm: F.leg_height_mm.value,
    carcass: false,
    refillable: true,
    basis: F.filler_max_mm.basis,
  },
};

/** Kinds allowed on each tier (a filler and an open space on both). */
export const TIER_KINDS: Record<CabinetTier, readonly CabinetModuleKind[]> = {
  base: [
    'base',
    'sink_base',
    'hob_base',
    'drawer_base',
    'corner_base',
    'tall',
    'appliance_housing',
    'open',
    'filler',
  ],
  wall: ['wall', 'open', 'filler'],
};

/** W3.04: the kinds a run may hold: its family's for a wardrobe, its tier's for a kitchen. */
export function runKinds(
  run: Pick<PlanCabinetRun, 'tier' | 'family'>,
): readonly CabinetModuleKind[] {
  return run.family === 'wardrobe' ? ['wardrobe', 'open', 'filler'] : TIER_KINDS[run.tier];
}

/** The size of a module on its tier (fillers and open spaces take the tier's height). A wardrobe
 * run's sections, fillers and open spaces take the run's height and depth (W3.04). */
export function moduleSize(
  kind: CabinetModuleKind,
  tier: CabinetTier,
  run?: Pick<PlanCabinetRun, 'family' | 'height_mm' | 'depth_mm'>,
): { height_mm: number; depth_mm: number; bottom_mm: number } {
  const spec = MODULE_LIBRARY[kind];
  if (run?.family === 'wardrobe') {
    const h = run.height_mm ?? F.wardrobe_height_mm.value;
    const d = run.depth_mm ?? F.wardrobe_depth_mm.value;
    return {
      height_mm: h,
      depth_mm: kind === 'wardrobe' ? d : kind === 'filler' ? F.shutter_mm.value : 0,
      bottom_mm: MODULE_LIBRARY.wardrobe.bottom_mm,
    };
  }
  if (kind === 'filler' || kind === 'open') {
    const host = MODULE_LIBRARY[tier === 'wall' ? 'wall' : 'base'];
    return {
      height_mm: host.height_mm,
      depth_mm: spec.depth_mm,
      bottom_mm: host.bottom_mm,
    };
  }
  return { height_mm: spec.height_mm, depth_mm: spec.depth_mm, bottom_mm: spec.bottom_mm };
}

/** True when the width is one the library allows for this kind (a filler within its limits). */
export function widthAllowed(kind: CabinetModuleKind, width: number): boolean {
  if (kind === 'open') return width >= 1;
  if (kind === 'filler') return width >= F.filler_min_mm.value && width <= F.filler_max_mm.value;
  return MODULE_LIBRARY[kind].widths_mm.includes(width);
}

/** The refill width series of a tier (the refillable carcass kind's widths). */
export function tierWidths(tier: CabinetTier): readonly number[] {
  return MODULE_LIBRARY[tier === 'wall' ? 'wall' : 'base'].widths_mm;
}

export const CARCASS_LABEL: Record<CabinetCarcass, string> = {
  bwp_ply: 'BWP plywood',
  mr_ply: 'MR plywood',
  hdhmr: 'HDHMR board',
  particle_board: 'Pre-laminated particle board',
};

/** Every module size in the library with its source line (for the schedule and the README). */
export function librarySources(): { kind: CabinetModuleKind; label: string; source: string }[] {
  return Object.values(MODULE_LIBRARY).map((m) => ({
    kind: m.kind,
    label: m.label,
    source: sourceLine(m.basis),
  }));
}
