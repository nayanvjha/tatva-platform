import { z } from 'zod';

/**
 * SI-002 (contracts 0.116.0): the surfaced, explainable Spatial Intelligence index. The deterministic
 * geometry scorer (`@tatva/design` `generate-v2/score.ts`), the SI-001 solar estimate and the Vastu
 * reading are assembled into an overall 0 to 10 index with a band and per-pillar sub-scores, each
 * carrying its method, confidence, one plain reason and its provenance (the blueprint's
 * explainability contract, Report 4 section 4).
 *
 * The index is READ-ONLY and UNCALIBRATED here: it is never presented as a professional assessment
 * until architect calibration (SI-008). `uncalibrated` is always true in this phase, and
 * `assessmentWordingAllowed` is always false, so no surface may call it an assessment.
 *
 * Everything additive; no existing shape changes. Gated behind the `spatial_index` flag (off).
 */

export const SPATIAL_INDEX_SCHEMA = 'spatial-index-1';

/** The ten dimensions of the blueprint (Report 4 section 2). */
export const SpatialPillarKey = z.enum([
  'light_solar',
  'functional_zoning',
  'circulation_access',
  'spatial_proportions',
  'furniture_storage',
  'privacy_acoustic',
  'ventilation_comfort',
  'sattva_harmony',
  'vastu',
  'flexibility',
]);
export type SpatialPillarKey = z.infer<typeof SpatialPillarKey>;

/** How a number was arrived at (never blurred): geometry is measured, models estimate, taste is
 * judged. */
export const SpatialMethod = z.enum(['measured', 'estimated', 'judged']);
export type SpatialMethod = z.infer<typeof SpatialMethod>;

export const SpatialConfidence = z.enum(['low', 'medium', 'high']);
export type SpatialConfidence = z.infer<typeof SpatialConfidence>;

/** A pillar is `assessed` when it has real inputs, else `pending` (shown, never faked). */
export const SpatialPillarStatus = z.enum(['assessed', 'pending']);
export type SpatialPillarStatus = z.infer<typeof SpatialPillarStatus>;

/** Where a number comes from (for trust): a Tatva assumption, a standard, or a professional review. */
export const SpatialProvenance = z.enum(['tatva_assumption', 'standard', 'professional_review']);
export type SpatialProvenance = z.infer<typeof SpatialProvenance>;

/** The honest bands, matching the reference's language (thresholds are Tatva assumptions). */
export const SpatialBand = z.enum([
  'structurally_limited',
  'compromised',
  'workable',
  'strong',
  'exceptional',
]);
export type SpatialBand = z.infer<typeof SpatialBand>;

/** Band thresholds on the 0 to 10 overall (Tatva assumption; calibrated in SI-008). A score at or
 * above a threshold takes that band. */
export const SPATIAL_BAND_THRESHOLDS: ReadonlyArray<{ band: SpatialBand; min: number }> = [
  { band: 'exceptional', min: 8.5 },
  { band: 'strong', min: 7 },
  { band: 'workable', min: 5 },
  { band: 'compromised', min: 3 },
  { band: 'structurally_limited', min: 0 },
];

export function spatialBandFor(overall: number): SpatialBand {
  for (const t of SPATIAL_BAND_THRESHOLDS) if (overall >= t.min) return t.band;
  return 'structurally_limited';
}

/** One pillar of the index. `value` is 0 to 10, or null when `status` is `pending`. */
export const SpatialPillar = z
  .object({
    key: SpatialPillarKey,
    label: z.string().min(1).max(60),
    status: SpatialPillarStatus,
    /** 0 to 10, null when pending. */
    value: z.number().min(0).max(10).nullable(),
    method: SpatialMethod,
    confidence: SpatialConfidence,
    /** One plain sentence a homeowner can read. */
    reason: z.string().min(1).max(240),
    provenance: SpatialProvenance,
    /** The weight this pillar carries in the overall (0 to 100). A pending pillar's weight is not
     * counted; Vastu's weight is not counted when Vastu is off. */
    weight: z.number().min(0).max(100),
    /** True when a finding on this pillar would need a professional (structural). */
    needsProfessionalReview: z.boolean(),
  })
  .strict();
export type SpatialPillar = z.infer<typeof SpatialPillar>;

/** Per-room roll-up: the room's own light/solar summary and whether it has an outside wall. */
export const SpatialRoomRollup = z
  .object({
    roomId: z.string(),
    roomName: z.string(),
    levelId: z.string(),
    hasExteriorWall: z.boolean(),
    /** SI-001 estimate; null when solar could not be computed (no city or no north). */
    directSunHoursEstimate: z.number().min(0).nullable(),
    heatExposure: z.enum(['low', 'moderate', 'high']).nullable(),
  })
  .strict();
export type SpatialRoomRollup = z.infer<typeof SpatialRoomRollup>;

export const SpatialFloorRollup = z
  .object({
    levelId: z.string(),
    levelName: z.string(),
    roomCount: z.number().int().min(0),
    /** Mean of the floor's room direct-sun estimates; null when solar is unavailable. */
    meanDirectSunHours: z.number().min(0).nullable(),
  })
  .strict();
export type SpatialFloorRollup = z.infer<typeof SpatialFloorRollup>;

/** Why the index could not be fully computed (shown, never faked). */
export const SpatialNote = z.enum([
  'solar_unknown_city',
  'solar_unknown_north',
  'no_brief',
  'vastu_off',
]);
export type SpatialNote = z.infer<typeof SpatialNote>;

export const SpatialIndex = z
  .object({
    schema: z.literal(SPATIAL_INDEX_SCHEMA),
    /** 0 to 10, the weighted mean of the assessed pillars; null when nothing could be assessed. */
    overall: z.number().min(0).max(10).nullable(),
    band: SpatialBand.nullable(),
    pillars: z.array(SpatialPillar).max(20),
    rooms: z.array(SpatialRoomRollup).max(400),
    floors: z.array(SpatialFloorRollup).max(20),
    /** The weights used (echoed for the shown-sum check). */
    weights: z.partialRecord(SpatialPillarKey, z.number().min(0).max(100)),
    notes: z.array(SpatialNote).max(10),
    /** Always true in SI-002: the index is not architect-calibrated. */
    uncalibrated: z.literal(true),
    /** Always false until SI-008 calibration: no surface may call this a professional assessment. */
    assessmentWordingAllowed: z.literal(false),
    /** The model version that produced the index. */
    modelVersion: z.string().min(1).max(40),
  })
  .strict();
export type SpatialIndex = z.infer<typeof SpatialIndex>;

/** The default pillar weights (Report 4 section 2, sum 100), seeded into settings and calibrated in
 * SI-008. Stored in `settings` under `spatial.weights`, so calibration changes data, not code. */
export const SPATIAL_DEFAULT_WEIGHTS: Readonly<Record<SpatialPillarKey, number>> = {
  light_solar: 18,
  functional_zoning: 16,
  circulation_access: 14,
  spatial_proportions: 10,
  furniture_storage: 10,
  privacy_acoustic: 8,
  ventilation_comfort: 8,
  sattva_harmony: 6,
  vastu: 5,
  flexibility: 5,
};

/** The `settings` value schema for `spatial.weights` (configurable, D-SI-04). */
export const SpatialWeightsSetting = z
  .object({
    weights: z.partialRecord(SpatialPillarKey, z.number().min(0).max(100)),
  })
  .strict();
export type SpatialWeightsSetting = z.infer<typeof SpatialWeightsSetting>;

export const SPATIAL_PILLAR_LABELS: Readonly<Record<SpatialPillarKey, string>> = {
  light_solar: 'Light and solar',
  functional_zoning: 'Functional zoning',
  circulation_access: 'Circulation and access',
  spatial_proportions: 'Spatial proportions',
  furniture_storage: 'Furniture and storage',
  privacy_acoustic: 'Privacy and acoustic',
  ventilation_comfort: 'Ventilation and comfort',
  sattva_harmony: 'Sattva and spatial harmony',
  vastu: 'Vastu compatibility',
  flexibility: 'Flexibility and adaptability',
};

export const SPATIAL_BAND_LABELS: Readonly<Record<SpatialBand, string>> = {
  structurally_limited: 'Structurally Limited',
  compromised: 'Compromised',
  workable: 'Workable',
  strong: 'Strong',
  exceptional: 'Exceptional',
};
