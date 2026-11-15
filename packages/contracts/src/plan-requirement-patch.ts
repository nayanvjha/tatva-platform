import {
  BudgetBand,
  Facing,
  HomeKind,
  PlanDisplayUnits,
  PlanExtra,
  PlanFloorBrief,
  PlanHomeLayout,
  PlanPriority,
  PlanStairChoice,
  PLAN_MAX_FLOORS,
  VastuRuleId,
} from './plan';
import { z } from './zod';

/**
 * BF-032 (0.79.0, D-BF-0324; REVIEW): a leaf file with the requirement patch and its parts, so
 * `plan-ai.ts` can offer the `set_requirement` tool (`{ patch: RequirementPatch }`) without an
 * import cycle: `plan-requirements.ts` imports `PlanToolCall` from `plan-ai.ts`. Moved unchanged
 * from `plan-requirements.ts` (BF-030) and `plan-ai.ts` (DS-044); both files export these names
 * as before, so no import elsewhere changes. This file imports only `plan.ts` and `zod`, and is not
 * exported from the index on its own (its names come through `plan-ai.ts` and
 * `plan-requirements.ts`).
 */

/** The brief fields a reader can fill, in the order the wizard shows them. */
export const PlanBriefField = z.enum([
  'home',
  'plot',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'extras',
  'priorities',
  'vastu',
  'budget',
]);
export type PlanBriefField = z.infer<typeof PlanBriefField>;

/** A quote of the person's own words: a substring of what they typed, at most 120 characters. */
export const PlanBriefQuote = z.string().trim().min(1).max(120);

/** A quote of the person's own words, or an answer label (same limit as `PlanBriefQuote`). */
export const Quote = PlanBriefQuote;
export type Quote = z.infer<typeof Quote>;

/**
 * The fields of `HomeRequirements` a source, quote or question can name: the `PlanBriefField`
 * values plus the beginner fields. `vastu` (from the brief reader) and `vastu_mode` name the same
 * value; the engine records the source under `vastu_mode` (D-BF-0300).
 */
export const RequirementField = z.enum([
  ...PlanBriefField.options,
  'floors',
  'parking_cars',
  'elder_bedroom_ground',
  'attached_baths',
  'vastu_mode',
  'north',
  'units',
  'wishes',
  'plot_area',
  'city',
]);
export type RequirementField = z.infer<typeof RequirementField>;

/**
 * Where one value came from. `said` (the person's words) and `answered` (a question's answer
 * label) carry the quote; `assumed` (Tatva filled it) has `quote: null`.
 */
export const RequirementSource = z.union([
  z.object({ kind: z.enum(['said', 'answered']), quote: Quote }).strict(),
  z.object({ kind: z.literal('assumed'), quote: z.null() }).strict(),
]);
export type RequirementSource = z.infer<typeof RequirementSource>;
export type RequirementSourceKind = RequirementSource['kind'];

/**
 * Where true north came from, kept apart from `facing` (spec `10`). `user` and `drawing` map one
 * to one to `PlanNorthSource`. `same_as_facing_assumed` is the engine's derived `from_facing`
 * (north read from the facing) and is never written to `PlanScene.north`. There is no model
 * source on purpose: AI never sets orientation (D-BF-0301).
 */
export const RequirementNorthSource = z.enum(['user', 'drawing', 'same_as_facing_assumed']);
export type RequirementNorthSource = z.infer<typeof RequirementNorthSource>;

export const RequirementNorth = z
  .object({
    /** Clockwise from the top of the sheet to true north, in degrees (as `PlanNorth`). */
    bearing_deg: z.number().min(0).lt(360),
    source: RequirementNorthSource,
  })
  .strict();
export type RequirementNorth = z.infer<typeof RequirementNorth>;

/** The plot as a size, with `PlanBrief`'s bounds. */
export const RequirementPlot = z
  .object({
    width_mm: z.number().int().min(3_000).max(60_000),
    depth_mm: z.number().int().min(3_000).max(60_000),
  })
  .strict();
export type RequirementPlot = z.infer<typeof RequirementPlot>;

/** An area the person said ("1200 sq ft", "100 gaj"); not yet a size. */
export const RequirementAreaUnit = z.enum(['sq_ft', 'sq_yd', 'sq_m', 'gaj']);
export type RequirementAreaUnit = z.infer<typeof RequirementAreaUnit>;

export const RequirementPlotArea = z
  .object({ value: z.number().positive().max(10_000_000), unit: RequirementAreaUnit })
  .strict();
export type RequirementPlotArea = z.infer<typeof RequirementPlotArea>;

/**
 * How many floors and how they are used. `layout` null: not stated (one floor reads as `single`,
 * more as `g_plus`, as `homeLayoutOf` does); kept nullable so a brief without `kind` round-trips
 * (D-BF-0309).
 */
export const RequirementFloors = z
  .object({ count: z.literal([1, 2, 3]), layout: PlanHomeLayout.nullable() })
  .strict();
export type RequirementFloors = z.infer<typeof RequirementFloors>;

/** Vastu: follow it, follow it where practical, off, or not known yet (the default). */
export const VastuMode = z.enum(['follow', 'practical', 'off', 'unknown']);
export type VastuMode = z.infer<typeof VastuMode>;

/** One wish in the person's own words, kept and shown as plain text (never as markup). */
export const RequirementWish = z.string().trim().min(1).max(200);

/**
 * BF-121 (0.86.0, D-BF-1211; REVIEW): the city the plot is in, as the person typed it (free text,
 * at most 60 characters, always with a quote). Shown as plain text, never as markup, and never
 * sent in events. It picks a rule set only through the engine's fixed alias table.
 */
export const RequirementCity = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine(
    (s) =>
      [...s].every((ch) => ch !== '<' && ch !== '>' && ch.charCodeAt(0) >= 32 && ch !== '\u007f'),
    'Plain text only',
  );

/** The value fields of `HomeRequirements` (shared with `RequirementPatch`). */
export const requirementValues = {
  home: HomeKind.nullable(),
  plot: RequirementPlot.nullable(),
  plot_area: RequirementPlotArea.nullable(),
  facing: Facing.nullable(),
  north: RequirementNorth.nullable(),
  floors: RequirementFloors.nullable(),
  /** The per-floor programme, carried for a lossless round trip with `PlanBrief.floors`. */
  floor_programme: z.array(PlanFloorBrief).min(1).max(PLAN_MAX_FLOORS).nullable().optional(),
  stair: PlanStairChoice.nullable().optional(),
  /** 1 to 4, as `PlanBrief` (5 BHK needs a later `PlanBrief` change, D-BF-0306). */
  bedrooms: z.number().int().min(1).max(4).nullable(),
  bathrooms: z.number().int().min(1).max(4).nullable(),
  /** Not more than `bathrooms` and not more than `bedrooms` (D-BF-0308). */
  attached_baths: z.number().int().min(0).max(4).nullable(),
  kitchen: z.enum(['open', 'closed']).nullable(),
  extras: z.array(PlanExtra).max(6),
  priorities: z.array(PlanPriority).max(6),
  parking_cars: z.literal([0, 1, 2]).nullable(),
  elder_bedroom_ground: z.boolean().nullable(),
  vastu_mode: VastuMode,
  /** BF-191 (0.75.0): `PL-VASTU-nn` and the Vastu engine v2 `VR-` ids. */
  vastu_preferences: z.array(VastuRuleId).max(20).optional(),
  /** Default `imperial` (feet and inches, SD-29 recommendation A, D-BF-0302). */
  units: PlanDisplayUnits,
  /** The existing five bands; default `unknown` (D-BF-0303). */
  budget: BudgetBand,
  wishes: z.array(RequirementWish).max(10),
  /** BF-121 (0.86.0): optional, so requirements saved before it still parse. */
  city: RequirementCity.nullable().optional(),
};

/** The `HomeRequirements` value fields a patch may set (everything except `schema` and `sources`). */
export type RequirementValueKey = keyof typeof requirementValues;
export const REQUIREMENT_VALUE_KEYS = Object.keys(requirementValues) as RequirementValueKey[];

/** One quote in a patch: the words (or answer label) a field's new value came from. */
export const RequirementQuote = z.object({ field: RequirementField, quote: Quote }).strict();
export type RequirementQuote = z.infer<typeof RequirementQuote>;

const optionalValues = Object.fromEntries(
  Object.entries(requirementValues).map(([k, v]) => [k, v.optional()]),
) as { [K in RequirementValueKey]: z.ZodOptional<(typeof requirementValues)[K]> };

/**
 * A change to the requirements: any value field, plus the quotes it came from. A patch never
 * carries `sources`; the engine sets them (`applyRequirementPatch`).
 */
export const RequirementPatch = z
  .object({ ...optionalValues, quotes: z.array(RequirementQuote).max(20) })
  .strict();
export type RequirementPatch = z.infer<typeof RequirementPatch>;
