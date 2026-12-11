/**
 * AHS-P02.3: the research prototype's negative edits, translated to Tatva's typed inputs (integer
 * mm, `FURNITURE_PARAMETERS` keys, finish ids). Sources, frozen on 10 Dec 2026:
 * `R/SCULTA-BENCHMARKS/ir/negative/<case>.json`, where R is the AHS research folder
 * (TATVA-AI-HOUSES-SCULTA-RESEARCH, outside this repository). n4, n8 and n11 are edit-level and
 * are tested in `commands.test.ts` (AHS-P02.5).
 */

/** nl-trial step 1, the coffee table every table case edits (`steps/step1.ir.json`). */
export const COFFEE_TABLE = {
  overall_width: 1200,
  overall_depth: 600,
  table_height: 450,
  top_thickness: 25,
  leg_section: 50,
  leg_centre_offset: 50,
} as const;

export const IR_NEGATIVE_TABLE: Record<
  string,
  { source: string; params: Record<string, unknown> }
> = {
  // `length` with no unit, and no overall width: an unknown key and a missing one.
  n1_missing_unit_field: {
    source: 'ir/negative/n1_missing_unit_field.json',
    params: { length: 1200, overall_depth: 600, table_height: 450 },
  },
  n2_length_as_string: {
    source: 'ir/negative/n2_length_as_string.json',
    params: { overall_width: '120cm', overall_depth: 600, table_height: 450 },
  },
  // Centimetres typed as millimetres.
  n3_cm_values_out_of_range: {
    source: 'ir/negative/n3_cm_values_out_of_range.json',
    params: { overall_width: 120, overall_depth: 60, table_height: 45 },
  },
  n5_drawer_too_wide: {
    source: 'ir/negative/n5_drawer_too_wide.json',
    params: {
      ...COFFEE_TABLE,
      drawer_width: 1150,
      drawer_depth: 500,
      drawer_height: 100,
      drawer_wall: 12,
    },
  },
  // On the step 2 table (with its drawer), as in the trial.
  n9_radius_exposes_leg: {
    source: 'ir/negative/n9_radius_exposes_leg.json',
    params: {
      ...COFFEE_TABLE,
      drawer_width: 500,
      drawer_depth: 500,
      drawer_height: 100,
      drawer_wall: 12,
      corner_radius: 200,
    },
  },
};

/** n6: a 3000 mm wardrobe on a 2400 mm wall (`ir/negative/n6_wardrobe_wider_than_wall.json`). */
export const N6 = {
  wall_mm: 2400,
  run_mm: 3000,
  modules: 3,
  depth_mm: 600,
  height_mm: 2100,
  board_mm: 18,
};
/** n7: fittings for module 4 of a 3-module wardrobe (`ir/negative/n7_unknown_module.json`). */
export const N7 = { modules: 3, asked: 4 };
/** n10: 12 drawers in one section (`ir/negative/n10_too_many_drawers.json`). */
export const N10 = { section: 2, count: 12 };
