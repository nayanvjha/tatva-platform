import { z } from 'zod';

/**
 * SI-002 (contracts 0.119.0): the surfaced, explainable Spatial Intelligence index. The deterministic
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

/**
 * SI-004 (contracts 0.121.0, additive): a finding drawn on the plan, selected from the index. Each
 * finding names where it is, how serious it is, one plain statement, the pillar it comes from, and
 * whether it is structural (needs professional review). Colour is never the only signal (D-SI-08):
 * a word and an icon carry it too.
 */
export const SpatialSeverity = z.enum(['critical', 'improvement', 'resolved', 'environmental']);
export type SpatialSeverity = z.infer<typeof SpatialSeverity>;

/** D-SI-08 colours (proposed): red critical, amber improvement, green well-resolved, blue
 * environmental/lighting. */
export const SpatialFindingColour = z.enum(['red', 'amber', 'green', 'blue']);
export type SpatialFindingColour = z.infer<typeof SpatialFindingColour>;

export const SpatialFindingScope = z.enum(['plan', 'room', 'floor']);
export type SpatialFindingScope = z.infer<typeof SpatialFindingScope>;

export const SpatialFinding = z
  .object({
    id: z.string().min(1).max(60),
    pillar: SpatialPillarKey,
    severity: SpatialSeverity,
    colour: SpatialFindingColour,
    /** A short label and an icon name, so colour is not the only signal (accessibility). */
    icon: z.string().min(1).max(40),
    scope: SpatialFindingScope,
    roomId: z.string().nullable(),
    roomName: z.string().nullable(),
    levelId: z.string().nullable(),
    /** One plain statement a homeowner reads. */
    statement: z.string().min(1).max(200),
    /** The method and confidence behind it (reused from the pillar). */
    method: SpatialMethod,
    confidence: SpatialConfidence,
    /** The inputs/reason, for the "why" panel. */
    reason: z.string().min(1).max(240),
    needsProfessionalReview: z.boolean(),
    /** Ranking weight (higher is worse): gap-from-ideal times the pillar weight. */
    priority: z.number().min(0),
  })
  .strict();
export type SpatialFinding = z.infer<typeof SpatialFinding>;

export const SPATIAL_SEVERITY_COLOUR: Readonly<Record<SpatialSeverity, SpatialFindingColour>> = {
  critical: 'red',
  improvement: 'amber',
  resolved: 'green',
  environmental: 'blue',
};

/**
 * SI-005 (contracts 0.122.0, additive): a concrete correction for a finding. Non-structural first
 * (D-SI-09): a recommendation says whether furniture alone fixes it, whether it is a layout change,
 * or whether a professional is needed for a structural change. Nothing auto-applies (`autoApply` is
 * always false): the person makes the change in Canvas and the index is recomputed on save.
 */
export const SpatialRecommendationKind = z.enum(['furniture', 'layout', 'structural']);
export type SpatialRecommendationKind = z.infer<typeof SpatialRecommendationKind>;

export const SpatialFeasibility = z.enum(['easy', 'moderate', 'professional']);
export type SpatialFeasibility = z.infer<typeof SpatialFeasibility>;

export const SpatialRecommendation = z
  .object({
    id: z.string().min(1).max(60),
    findingId: z.string().min(1).max(60),
    pillar: SpatialPillarKey,
    kind: SpatialRecommendationKind,
    feasibility: SpatialFeasibility,
    title: z.string().min(1).max(120),
    detail: z.string().min(1).max(300),
    /** Estimated gain in the pillar's 0 to 10 sub-score if done (Tatva estimate, never a promise). */
    estimatedImpact: z.number().min(0).max(10),
    needsProfessionalReview: z.boolean(),
    /** Never true in this phase: the engine never auto-applies a change (D-SI-09). */
    autoApply: z.literal(false),
    /** Ranking: impact x feasibility (higher first); structural items are pushed below. */
    rank: z.number(),
  })
  .strict();
export type SpatialRecommendation = z.infer<typeof SpatialRecommendation>;

/** SI-005: a before/after comparison of the index after an edit is saved (reuses the index shape). */
export const SpatialPillarDelta = z
  .object({
    key: SpatialPillarKey,
    before: z.number().min(0).max(10).nullable(),
    after: z.number().min(0).max(10).nullable(),
    delta: z.number().nullable(),
  })
  .strict();
export type SpatialPillarDelta = z.infer<typeof SpatialPillarDelta>;

export const SpatialRescore = z
  .object({
    overallBefore: z.number().min(0).max(10).nullable(),
    overallAfter: z.number().min(0).max(10).nullable(),
    overallDelta: z.number().nullable(),
    bandBefore: SpatialBand.nullable(),
    bandAfter: SpatialBand.nullable(),
    pillars: z.array(SpatialPillarDelta).max(20),
  })
  .strict();
export type SpatialRescore = z.infer<typeof SpatialRescore>;

/**
 * SI-006 (contracts 0.123.0, additive): the data for the one-page Snapshot report. The PDF render
 * reuses the existing export pipeline; this is the assembled content. The report never presents an
 * estimated figure as measured, nor a score as a professional assessment until calibration
 * (`uncalibrated` true, `assessmentWordingAllowed` false), and it always carries the honest
 * limitations note of what a desk review cannot see.
 */
export const SPATIAL_LIMITATIONS_NOTE =
  'This is an estimate from the plan, not a professional assessment or a site survey. Sunlight and ventilation are modelled, not measured. It cannot see build quality, services, ground conditions, the neighbours, or anything not on the plan. Any structural change needs a qualified professional.';

/**
 * SI-008 (contracts 0.125.0, additive): the calibration record. The index is uncalibrated until
 * qualified architects rate a spread of plans and the weights/thresholds are tuned to match, and the
 * "professional assessment" wording appears only after that AND a founder sign-off (not an
 * engineering decision). Stored in `settings` under `spatial.calibration`.
 */
export const SpatialCalibrationSetting = z
  .object({
    /** Architects have rated a spread of plans and the weights are tuned to match. */
    calibrated: z.boolean(),
    /** The founder has signed off on calling the index a professional assessment. */
    founderApproved: z.boolean(),
    /** How many architects rated the calibration set. */
    architectCount: z.number().int().min(0).max(1000),
    /** Agreement with the architects' ratings, 0 to 1, or null before calibration. */
    agreement: z.number().min(0).max(1).nullable(),
    note: z.string().max(400).nullable(),
  })
  .strict();
export type SpatialCalibrationSetting = z.infer<typeof SpatialCalibrationSetting>;

export const SPATIAL_CALIBRATION_DEFAULT: SpatialCalibrationSetting = {
  calibrated: false,
  founderApproved: false,
  architectCount: 0,
  agreement: null,
  note: null,
};

/**
 * Whether the "professional assessment" wording may appear. True only when the index is calibrated
 * AND the founder has signed off. Until both, the index is shown as an estimate, never an
 * assessment. SI-008 keeps this false; promotion is a founder decision.
 */
export function calibrationAllowsAssessment(setting: SpatialCalibrationSetting): boolean {
  return setting.calibrated && setting.founderApproved;
}

/**
 * SI-008 (contracts 0.129.0, additive): one finding explained in plain words. The server recomputes
 * the finding from the stored plan (nothing a client sends is trusted) and answers with the engine's
 * own template; a model may only reword that template as prose (`reader: 'model'`) and never sets a
 * number, score, severity or verdict: `finding` is always the engine's. Until calibration the
 * explanation carries the fixed caveat and is never a professional assessment.
 */
export const SPATIAL_EXPLAIN_CAVEAT = 'Estimated from the plan. Not a professional assessment.';

export const SpatialExplainRequest = z
  .object({ findingId: z.string().min(1).max(60) })
  .strict();
export type SpatialExplainRequest = z.infer<typeof SpatialExplainRequest>;

export const SpatialExplainReader = z.enum(['rules', 'model']);
export type SpatialExplainReader = z.infer<typeof SpatialExplainReader>;

/** Why the engine's template answered instead of a model wording. SI-008 wiring (0.132.0) adds
 * `consent_required` (the member has not agreed to AI) and `limit_reached` (their AI cap). */
export const SpatialExplainFallback = z.enum([
  'ai_off',
  'not_set_up',
  'model_failed',
  'consent_required',
  'limit_reached',
]);
export type SpatialExplainFallback = z.infer<typeof SpatialExplainFallback>;

export const SpatialExplainResult = z
  .object({
    finding: SpatialFinding,
    explanation: z.string().min(1).max(600),
    reader: SpatialExplainReader,
    fallbackReason: SpatialExplainFallback.nullable(),
    caveat: z.literal(SPATIAL_EXPLAIN_CAVEAT),
    uncalibrated: z.literal(true),
    assessmentWordingAllowed: z.literal(false),
  })
  .strict();
export type SpatialExplainResult = z.infer<typeof SpatialExplainResult>;

/**
 * SI-008 (0.132.0): the `spatial_explain` model output. One plain-words rewording per finding it was
 * given (`finding_id` must be one of them); prose only, no number the engine's text does not hold,
 * no advice and no "assessment" wording (the `@tatva/ai` hook refuses those). The finding itself,
 * with every number, severity and verdict, always comes from the engine.
 */
export const SpatialExplanationOutput = z
  .object({
    explanations: z
      .array(
        z
          .object({
            finding_id: z.string().min(1).max(60),
            text: z.string().trim().min(1).max(400),
          })
          .strict(),
      )
      .max(10),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type SpatialExplanationOutput = z.infer<typeof SpatialExplanationOutput>;

/** The `spatial_explain` p1 prompt row's schema (seed 061; a test keeps them equal). */
export const SPATIAL_EXPLANATION_JSON_SCHEMA = z.toJSONSchema(SpatialExplanationOutput);

/**
 * SI-003 (contracts 0.131.0, additive): the confirm-geometry record of an uploaded plan, kept on the
 * server for an account plan so the confirmations follow it to every device. `state` mirrors the
 * engine's `CaptureState`; `file_id` is the stored `plan_input` upload, when there is one. The engine
 * gate (`isConfirmedForScoring`) still decides whether the plan is scored.
 */
export const SpatialCaptureState = z
  .object({
    scaleSet: z.boolean(),
    boundariesConfirmed: z.boolean(),
    roomTypesConfirmed: z.boolean(),
    entranceConfirmed: z.boolean(),
  })
  .strict();
export type SpatialCaptureState = z.infer<typeof SpatialCaptureState>;

/** `PUT /plans/:id/spatial-capture`. `file_id` absent keeps the stored upload; null clears it. */
export const PutSpatialCapture = z
  .object({
    state: SpatialCaptureState,
    file_id: z.uuid().nullable().optional(),
  })
  .strict();
export type PutSpatialCapture = z.infer<typeof PutSpatialCapture>;

/** `GET`/`PUT /plans/:id/spatial-capture`. `stored` is false (and `state` all unconfirmed) when
 * nothing has been recorded for the plan yet. */
export const SpatialCaptureRecord = z
  .object({
    plan_id: z.uuid(),
    stored: z.boolean(),
    state: SpatialCaptureState,
    file_id: z.uuid().nullable(),
    updated_at: z.iso.datetime({ offset: false }).nullable(),
  })
  .strict();
export type SpatialCaptureRecord = z.infer<typeof SpatialCaptureRecord>;

export const SpatialSnapshotReport = z
  .object({
    schema: z.literal('spatial-snapshot-1'),
    planTitle: z.string().min(1).max(120),
    /** ISO timestamp, passed in (never read from a clock here, so the data is deterministic). */
    generatedAt: z.string().min(1).max(40),
    overall: z.number().min(0).max(10).nullable(),
    band: SpatialBand.nullable(),
    /** The assessed pillars shown on the one-pager (value, method, confidence, reason). */
    pillars: z.array(SpatialPillar).max(20),
    pendingPillars: z.array(SpatialPillarKey).max(20),
    /** The top findings drawn on the plan. */
    findings: z.array(SpatialFinding).max(6),
    /** One non-structural correction, when one is available. */
    correction: SpatialRecommendation.nullable(),
    /** Present when a revision exists (before/after). */
    rescore: SpatialRescore.nullable(),
    /** True when any finding needs professional review. */
    professionalReviewNeeded: z.boolean(),
    limitationsNote: z.string().min(1).max(600),
    uncalibrated: z.literal(true),
    assessmentWordingAllowed: z.literal(false),
  })
  .strict();
export type SpatialSnapshotReport = z.infer<typeof SpatialSnapshotReport>;
