import type { FigureBasis } from './sources';

/**
 * DS-052 sub-task 1: the figures behind the wet-area, kitchen and ventilation checks
 * (`PL-WET-*`, `PL-KIT-*`, `PL-VENT-*`). Each figure carries its basis: a registered source with a
 * clause, or a Tatva assumption with a reason. The research document is
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/DS-052-wet-areas-sources.md`.
 *
 * These are layout figures only. Nothing here sizes, routes or slopes a pipe: that is a plumber's
 * or an engineer's job, and every finding says so.
 */

export interface WetFigure {
  value: number;
  unit: 'mm' | 'mm2' | 'share';
  basis: FigureBasis;
}

const nkba = (clause: string): FigureBasis => ({ source_id: 'nkba-kpg', clause });
const assume = (reason: string): FigureBasis => ({ source_id: 'tatva-assumption', reason });
const hbc = (clause: string): FigureBasis => ({ source_id: 'hbc-2017', clause });

export const KITCHEN_FIGURES = {
  /** Each leg of the work triangle, centre-front to centre-front. */
  triangle_leg_min_mm: { value: 1_200, unit: 'mm', basis: nkba('Guideline 3') },
  triangle_leg_max_mm: { value: 2_700, unit: 'mm', basis: nkba('Guideline 3') },
  /** The three legs together. */
  triangle_total_max_mm: { value: 7_900, unit: 'mm', basis: nkba('Guideline 3') },
  /** Work aisle for one cook, between counter fronts. */
  work_aisle_mm: { value: 1_067, unit: 'mm', basis: nkba('Guideline 6') },
  /** Walkway past the end of an island. */
  walkway_mm: { value: 914, unit: 'mm', basis: nkba('Guideline 7') },
  counter_depth_mm: { value: 610, unit: 'mm', basis: nkba('Guideline 25') },
  counter_run_min_mm: {
    value: 2_400,
    unit: 'mm',
    basis: assume(
      'a working least usable counter for a sink, a hob and a preparation area (NKBA Guideline 25 asks 4,013 mm in all, sized for United States kitchens); D-DS-283',
    ),
  },
  island_depth_mm: {
    value: 900,
    unit: 'mm',
    basis: assume('a working island depth for the fit check; no source read gives one'),
  },
  island_min_length_mm: {
    value: 1_200,
    unit: 'mm',
    basis: assume('a working value: a shorter island is a table, not a work surface'),
  },
  counter_under_window_sill_mm: {
    value: 900,
    unit: 'mm',
    basis: assume(
      'a common Indian counter top height; a window with its sill at or above this does not stop a counter (no Indian value verified)',
    ),
  },
  min_counter_piece_mm: {
    value: 300,
    unit: 'mm',
    basis: assume('pieces shorter than this between a door and a corner are not useful counters'),
  },
  sink_width_mm: {
    value: 600,
    unit: 'mm',
    basis: assume('places the default sink point on a run; not a product size'),
  },
  hob_width_mm: {
    value: 600,
    unit: 'mm',
    basis: assume('places the default hob point on a run; not a product size'),
  },
  fridge_width_mm: {
    value: 700,
    unit: 'mm',
    basis: assume('places the default fridge point on a run; not a product size'),
  },
} as const satisfies Record<string, WetFigure>;

export const WET_FIGURES = {
  shared_wall_min_mm: {
    value: 600,
    unit: 'mm',
    basis: assume(
      'the least shared wall for a fixture against it; the same value as generator v2 wet_touch_mm (D-DS-157)',
    ),
  },
  cluster_gap_mm: {
    value: 1_500,
    unit: 'mm',
    basis: assume(
      'one passage (1,050 mm) plus two internal walls (2 x 115 mm) and a margin: wet rooms one passage apart count as grouped; D-DS-281',
    ),
  },
  over_room_min_share: {
    value: 0.1,
    unit: 'share',
    basis: assume('ignores slivers from slightly misaligned walls between floors'),
  },
  stacked_share: {
    value: 0.5,
    unit: 'share',
    basis: assume('the same value as DS-021 STACKED_ROOM_SHARE'),
  },
  shaft_reach_mm: {
    value: 300,
    unit: 'mm',
    basis: assume("about one wall's thickness: a shaft drawn against the bathroom wall counts"),
  },
  /** BF-045: research/06 row RM-06 (verified, S8); also research/03 row 10 (HBC 7.4(1), p.58). */
  bath_opening_min_mm2: {
    value: 300_000,
    unit: 'mm2',
    basis: hbc('7.4(1), combined bath and WC, opening on an outside wall'),
  },
  bath_opening_min_width_mm: {
    value: 300,
    unit: 'mm',
    basis: hbc('7.4(1), combined bath and WC, opening on an outside wall'),
  },
} as const satisfies Record<string, WetFigure>;

/** The rule bases that are clauses, not numbers (shown on findings). */
export const WET_RULE_BASES = {
  bath_outside_air: hbc('7.4(4)(i)(a) and (ii), with 7.11(6)'),
  kitchen_outside_air: hbc('7.4(3)(iv) with 7.4(2)(iii)'),
  bath_over_room: hbc('7.4(4)(i)(b)'),
} as const satisfies Record<string, FigureBasis>;

/** Every DS-052 figure and clause with where it sits (for the registry test). */
export function wetAreaFigures(): { where: string; basis: FigureBasis }[] {
  return [
    ...Object.entries(KITCHEN_FIGURES).map(([k, f]) => ({ where: `kitchen ${k}`, basis: f.basis })),
    ...Object.entries(WET_FIGURES).map(([k, f]) => ({ where: `wet ${k}`, basis: f.basis })),
    ...Object.entries(WET_RULE_BASES).map(([k, b]) => ({ where: `wet rule ${k}`, basis: b })),
  ];
}
