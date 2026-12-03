import { z } from 'zod';
import { MeasurementState } from './design';
import { PlanSource } from './plan';
import { QuotationUnit } from './pro-tools';

/**
 * DS-056 (0.66.0, version set at merge): a room-wise bill of quantities (BOQ) worked out from a
 * plan. Quantities only. There is deliberately no price, rate, amount, currency or wastage field
 * anywhere in these shapes, and every shape is strict, so a client or a later change cannot slip
 * one in (D-AID-09; SD-12 is RECOMMENDED, not decided; D-DS-074: AI never sets a rate).
 *
 * Units are words from `QuotationUnit` (TB-11) so a later hand-off to a professional's quotation,
 * where the professional types their own rates, loses nothing.
 */

export const BOQ_SCHEMA = 'boq-1';

/** The fixed note every BOQ carries, on screen, in the CSV and on the printed sheet. */
export const BOQ_DISCLAIMER =
  'Quantities only, from the plan as drawn. No rates or prices. Lines resting on estimated lengths must be measured before ordering. Wastage is not included.';

/** The note on a line that rests on an AI estimate or a length read from an image. */
export const BOQ_CAUTION_TEXT = 'Rests on estimated lengths: measure before ordering';

/** Room categories first (in the order a room reads), then the whole-home categories. */
export const BoqCategory = z.enum([
  'flooring',
  'skirting',
  'wall_finish',
  'ceiling',
  'doors',
  'windows',
  'ventilators',
  'electrical',
  'furniture',
  /** Scenario 2 W3.03: modular cabinet modules and carcass board sheets. */
  'cabinets',
  /** Scenario 2 W3.05: wall panels (area and pieces). */
  'panels',
  'area',
  'walls',
  'schedule',
]);
export type BoqCategory = z.infer<typeof BoqCategory>;

export const BOQ_CATEGORY_LABEL: Record<BoqCategory, string> = {
  flooring: 'Flooring',
  skirting: 'Skirting',
  wall_finish: 'Wall finish',
  ceiling: 'Ceiling',
  doors: 'Doors',
  windows: 'Windows',
  ventilators: 'Ventilators',
  electrical: 'Electrical points',
  furniture: 'Furniture',
  cabinets: 'Cabinets',
  panels: 'Wall panels',
  area: 'Areas',
  walls: 'Walls',
  schedule: 'Door and window schedule',
};

/** How the BOQ shows lengths and areas. `both` in a plan's `display_units` reads as metric. */
export const BoqUnitPreference = z.enum(['metric', 'imperial']);
export type BoqUnitPreference = z.infer<typeof BoqUnitPreference>;

const count = z.number().int().min(0).max(10_000);

/** How many of the lengths a line uses come from each source (walls, the wall height, openings). */
export const BoqSourceCounts = z
  .object({
    user: count,
    ai_estimate: count,
    extracted: count,
    calibrated: count,
    sensor: count,
    site_verified: count,
  })
  .strict();
export type BoqSourceCounts = z.infer<typeof BoqSourceCounts>;

/** Keys of `BoqSourceCounts` are exactly the plan sources (checked in the contract test). */
export const BOQ_SOURCES: readonly PlanSource[] = PlanSource.options;

export const BoqLine = z
  .object({
    /** Unique within one BOQ, stable for the same plan. */
    id: z.string().min(1).max(160),
    category: BoqCategory,
    item: z.string().min(1).max(200),
    /** Never negative; two decimals for lengths and areas, whole numbers for counts. */
    quantity: z.number().min(0).max(10_000_000),
    unit: QuotationUnit,
    formula: z.string().min(1).max(600),
    /** The weakest measurement state of the lengths the line uses; null for a plain count. */
    depends_on_state: MeasurementState.nullable(),
    source_counts: BoqSourceCounts,
    /** True when any length used is an AI estimate or was read from an image (`BOQ_CAUTION_TEXT`). */
    caution: z.boolean(),
    /**
     * Scenario 2 W2.08: the finish of the surface the line measures (null: no finish chosen), and
     * its stable reference: `room:<id>:floor`, `room:<id>:ceiling`, `room:<id>:wall:<wallId>:<piece>`,
     * or `room:<id>:walls` for the room's wall faces that share the room finish. Absent on old lines.
     */
    finish_id: z.string().max(40).nullable().optional(),
    surface_ref: z.string().min(1).max(120).optional(),
  })
  .strict();
export type BoqLine = z.infer<typeof BoqLine>;

/** `measured`: lines follow. `not_closed`: the walls round the room do not close, so it has no
 * area (never a zero area). `failed`: the engine could not measure it; `reason` says why. */
export const BoqRoomStatus = z.enum(['measured', 'not_closed', 'failed']);
export type BoqRoomStatus = z.infer<typeof BoqRoomStatus>;

export const BoqRoom = z
  .object({
    room_id: z.string().min(1).max(40),
    room_name: z.string().min(1).max(40),
    level_id: z.string().min(1).max(40).nullable(),
    /** The floor's name, for the CSV and the sheet; null when the plan has one floor only. */
    level_name: z.string().min(1).max(40).nullable(),
    status: BoqRoomStatus,
    reason: z.string().max(200).nullable(),
    lines: z.array(BoqLine).max(300),
  })
  .strict();
export type BoqRoom = z.infer<typeof BoqRoom>;

export const PlanBoq = z
  .object({
    schema: z.literal(BOQ_SCHEMA),
    /** The saved plan's id; null for a plan kept on the device only. */
    plan_id: z.string().uuid().nullable(),
    /** The saved version the BOQ was worked out from; null on the device. */
    version: z.number().int().min(1).nullable(),
    /** The plan's name, for the sheet's title block and the file name. */
    title: z.string().min(1).max(120),
    /** Passed in (the engine has no clock): the version's save time on the server. */
    generated_at: z.string().datetime(),
    unit_preference: BoqUnitPreference,
    rooms: z.array(BoqRoom).max(600),
    home_lines: z.array(BoqLine).max(200),
    notes: z.array(z.string().min(1).max(600)).max(20),
    disclaimer: z.literal(BOQ_DISCLAIMER),
  })
  .strict();
export type PlanBoq = z.infer<typeof PlanBoq>;

/** `GET /plans/:id/boq` and `GET /plans/:id/boq.csv` query. */
/** Scenario 2 W2.08: the BOQ by room (as before) or by material (finish). Anything else is 400. */
export const BoqGroup = z.enum(['room', 'material']);
export type BoqGroup = z.infer<typeof BoqGroup>;

export const PlanBoqQuery = z
  .object({
    version: z.coerce.number().int().min(1).max(100_000).optional(),
    units: BoqUnitPreference.optional(),
    group: BoqGroup.optional(),
  })
  .strict();
export type PlanBoqQuery = z.infer<typeof PlanBoqQuery>;

/** The words for a surface with no finish chosen (it still has its area). */
export const FINISH_NONE_LABEL = 'No finish chosen';

/** The four surface categories a finish covers. */
export const FinishCategory = z.enum(['flooring', 'skirting', 'wall_finish', 'ceiling']);
export type FinishCategory = z.infer<typeof FinishCategory>;

/**
 * Scenario 2 W2.08: one finish's total across the rooms that use it, quantities only. `raw_mm` is
 * whole square millimetres (areas) or millimetres (lengths): the sum of the rooms' `raw_mm`, so the
 * material total equals the room totals to the square millimetre.
 */
export const MaterialBoqLine = z
  .object({
    id: z.string().min(1).max(160),
    category: FinishCategory,
    finish_id: z.string().max(40).nullable(),
    finish_label: z.string().min(1).max(120),
    quantity: z.number().min(0).max(10_000_000),
    unit: QuotationUnit,
    raw_mm: z.number().int().min(0),
    caution: z.boolean(),
    rooms: z
      .array(
        z
          .object({
            room_id: z.string().min(1).max(40),
            room_name: z.string().min(1).max(40),
            level_name: z.string().min(1).max(40).nullable(),
            raw_mm: z.number().int().min(0),
            quantity: z.number().min(0).max(10_000_000),
            surface_refs: z.array(z.string().min(1).max(120)).max(300),
          })
          .strict(),
      )
      .max(600),
  })
  .strict();
export type MaterialBoqLine = z.infer<typeof MaterialBoqLine>;

export const PlanMaterialBoq = z
  .object({
    schema: z.literal('boq-material-1'),
    plan_id: z.string().uuid().nullable(),
    version: z.number().int().min(1).nullable(),
    title: z.string().min(1).max(120),
    generated_at: z.string().datetime(),
    unit_preference: BoqUnitPreference,
    lines: z.array(MaterialBoqLine).max(400),
    /** Rooms not measured (not closed, or failed): listed, never given an invented area. */
    not_measured: z
      .array(
        z
          .object({
            room_id: z.string().min(1).max(40),
            room_name: z.string().min(1).max(40),
            reason: z.string().max(200),
          })
          .strict(),
      )
      .max(600),
    notes: z.array(z.string().min(1).max(600)).max(20),
    disclaimer: z.literal(BOQ_DISCLAIMER),
  })
  .strict();
export type PlanMaterialBoq = z.infer<typeof PlanMaterialBoq>;

/** One surface of a room in the finish schedule (whole millimetres; quantities only). */
export const FinishScheduleSurface = z
  .object({
    surface_ref: z.string().min(1).max(120),
    surface: z.enum(['floor', 'wall', 'ceiling']),
    /** A wall face is `full` height, or split into the `dado` band and the part `above_dado`. */
    band: z.enum(['full', 'dado', 'above_dado']),
    wall_id: z.string().max(40).nullable(),
    finish_id: z.string().max(40).nullable(),
    finish_label: z.string().min(1).max(120),
    /** Where the finish came from: the face, the room, the dado, the plan style, or none chosen. */
    finish_from: z.enum(['face', 'room', 'dado', 'style', 'none']),
    length_mm: z.number().int().min(0).nullable(),
    height_mm: z.number().int().min(0).nullable(),
    gross_mm2: z.number().int().min(0),
    openings_mm2: z.number().int().min(0),
    net_mm2: z.number().int().min(0),
    area: z.number().min(0).max(10_000_000),
    unit: QuotationUnit,
    skirting_mm: z.number().int().min(0).nullable(),
    skirting: z.number().min(0).max(10_000_000).nullable(),
    skirting_unit: QuotationUnit.nullable(),
    formula: z.string().min(1).max(600),
  })
  .strict();
export type FinishScheduleSurface = z.infer<typeof FinishScheduleSurface>;

export const FinishScheduleRoom = z
  .object({
    room_id: z.string().min(1).max(40),
    room_name: z.string().min(1).max(40),
    level_id: z.string().min(1).max(40).nullable(),
    level_name: z.string().min(1).max(40).nullable(),
    status: BoqRoomStatus,
    reason: z.string().max(200).nullable(),
    clear_height_mm: z.number().int().min(0).nullable(),
    dado: z
      .object({ height_mm: z.number().int().min(1), finish_id: z.string().max(40) })
      .strict()
      .nullable(),
    surfaces: z.array(FinishScheduleSurface).max(300),
    notes: z.array(z.string().min(1).max(300)).max(20),
  })
  .strict();
export type FinishScheduleRoom = z.infer<typeof FinishScheduleRoom>;

/** `GET /plans/:id/versions/:v/finish-schedule`: every surface of every room with its finish. */
export const FinishSchedule = z
  .object({
    schema: z.literal('finish-schedule-1'),
    plan_id: z.string().uuid().nullable(),
    version: z.number().int().min(1).nullable(),
    title: z.string().min(1).max(120),
    generated_at: z.string().datetime(),
    unit_preference: BoqUnitPreference,
    rooms: z.array(FinishScheduleRoom).max(600),
    disclaimer: z.literal(BOQ_DISCLAIMER),
  })
  .strict();
export type FinishSchedule = z.infer<typeof FinishSchedule>;

export const FinishScheduleQuery = z.object({ units: BoqUnitPreference.optional() }).strict();
export type FinishScheduleQuery = z.infer<typeof FinishScheduleQuery>;
