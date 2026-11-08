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
export const PlanBoqQuery = z
  .object({
    version: z.coerce.number().int().min(1).max(100_000).optional(),
    units: BoqUnitPreference.optional(),
  })
  .strict();
export type PlanBoqQuery = z.infer<typeof PlanBoqQuery>;
