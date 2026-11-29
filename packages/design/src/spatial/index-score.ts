/**
 * SI-002: the Spatial Intelligence index assembler. It reads a confirmed scene, the SI-001 solar
 * estimate and the Vastu reading, and assembles the deterministic geometry scorer's components into
 * the surfaced, explainable 0 to 10 index (`@tatva/contracts` `SpatialIndex`): an overall score, a
 * band, per-pillar sub-scores each with its method, confidence, one plain reason and provenance, and
 * per-room and per-floor roll-ups.
 *
 * It does not change how plans are generated or scored during search: it reads the same component
 * values (`generate-v2/score.ts`) and the same Vastu reading, then maps them to the blueprint's ten
 * pillars (Report 4 section 2). Pillars with no real inputs are labelled `pending`, never faked.
 * The overall is the weighted mean of the assessed pillars; a pending pillar's weight is dropped,
 * and Vastu's weight is dropped when Vastu is off (the shown arithmetic, like the reference's sum).
 *
 * The index is READ-ONLY and UNCALIBRATED here: `uncalibrated` is always true and
 * `assessmentWordingAllowed` always false, so no surface may call it a professional assessment
 * before SI-008 architect calibration.
 *
 * Weights are passed in (the API reads them from settings, D-SI-04), defaulting to the Report 4
 * weights. Pure and deterministic: no clock, no network, no AI.
 */

import {
  SPATIAL_DEFAULT_WEIGHTS,
  SPATIAL_PILLAR_LABELS,
  type SpatialIndex,
  type SpatialNote,
  type SpatialPillar,
  type SpatialPillarKey,
  spatialBandFor,
} from '@tatva/contracts';
import type { PlanScene } from '@tatva/contracts';
import { buildAdjacency } from '../plan/generate-v2/adjacency';
import { buildProgramme } from '../plan/generate-v2/programme';
import {
  type ScoreComponentKey,
  type ScoreResult,
  scoreLayout,
  statsFromPlan,
} from '../plan/generate-v2/score';
import { vastuReading } from '../plan/generate-v2/vastu-score';
import { roomSolarEstimatesForPlan, type PlanSolar } from '../solar';
import { planVentilationScore } from './ventilation';
import type { NorthHints } from '../plan/vastu/north';

export const SPATIAL_INDEX_MODEL_VERSION = 'si-002-index-1';

export interface SpatialIndexOptions {
  /** The city the plot is in (free text, resolved to coordinates for the solar estimate). */
  city?: string | null;
  /** What north resolution may read besides the scene (requirements north and facing). */
  northHints?: NorthHints;
  /** Pillar weights (from settings, D-SI-04); defaults to the Report 4 weights. */
  weights?: Partial<Record<SpatialPillarKey, number>>;
  /** SI-007: assess ventilation from the geometric cross-ventilation estimate (else pending). */
  assessVentilation?: boolean;
}

/** Round to one decimal. */
const r1 = (v: number) => Math.round(v * 10) / 10;
/** A 0 to 100 component to a 0 to 10 pillar value. */
const to10 = (v: number) => r1(v / 10);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);

/** The geometry components of the scene (0 to 100 each), via the existing scorer, when the scene
 * carries a brief; null when it does not (zoning and sizing then cannot be measured). */
function geometryComponents(scene: PlanScene): Record<ScoreComponentKey, number> | null {
  if (!scene.brief) return null;
  let result: ScoreResult;
  try {
    const programme = buildProgramme(scene.brief);
    const adjacency = buildAdjacency(programme);
    const stats = statsFromPlan(scene);
    result = scoreLayout(programme, adjacency, stats, false);
  } catch {
    return null;
  }
  const out = {} as Record<ScoreComponentKey, number>;
  for (const c of result.components) if (c.key !== 'vastu') out[c.key] = c.value;
  return out;
}

/** A plan-level solar score (0 to 100) from the per-room estimates: the share of rooms with an
 * outside wall that get at least two estimated hours of direct sun, less a penalty for rooms at
 * high risk of overheating. Estimated, never measured. */
function solarScore(solar: PlanSolar): number | null {
  const rooms = solar.estimates;
  if (!rooms.length) return null;
  const outdoorRooms = rooms.filter((r) => r.basis !== 'no_exterior_wall');
  if (!outdoorRooms.length) return 0;
  const sunny = outdoorRooms.filter((r) => r.directSunHoursEstimate >= 2).length;
  const base = (sunny / outdoorRooms.length) * 100;
  const overheating = rooms.filter((r) => r.heatExposure === 'high').length;
  const penalty = Math.min(30, (overheating / Math.max(1, rooms.length)) * 100 * 0.5);
  return Math.max(0, Math.min(100, base - penalty));
}

interface PillarInput {
  key: SpatialPillarKey;
  value: number | null;
  method: SpatialPillar['method'];
  confidence: SpatialPillar['confidence'];
  reason: string;
  provenance: SpatialPillar['provenance'];
  needsProfessionalReview?: boolean;
}

/**
 * The Spatial Intelligence index for a confirmed scene. Deterministic. The overall and band are
 * null when nothing could be assessed (for example a scene with no brief and no solar inputs).
 */
export function assembleSpatialIndex(
  scene: PlanScene,
  options: SpatialIndexOptions = {},
): SpatialIndex {
  const weights = { ...SPATIAL_DEFAULT_WEIGHTS, ...(options.weights ?? {}) };
  const notes: SpatialNote[] = [];

  const solar = roomSolarEstimatesForPlan(scene, options.city, options.northHints);
  if (solar.unavailable === 'unknown_city') notes.push('solar_unknown_city');
  if (solar.unavailable === 'unknown_north') notes.push('solar_unknown_north');

  const geom = geometryComponents(scene);
  if (!geom) notes.push('no_brief');

  const reading = safeVastu(scene);
  const vastuValue =
    reading && reading.score && reading.score.of > 0
      ? (reading.score.met / reading.score.of) * 100
      : null;
  if (vastuValue === null) notes.push('vastu_off');

  const solarVal = solarScore(solar);

  // Light and solar: the solar estimate blended with the geometric daylight component.
  const daylight = geom?.daylight ?? null;
  const lightParts = [solarVal, daylight].filter((v): v is number => v !== null);
  const lightVal = lightParts.length ? mean(lightParts) : null;
  const lightConfidence = solarVal === null ? 'low' : 'medium';

  const pillars: PillarInput[] = [
    {
      key: 'light_solar',
      value: lightVal === null ? null : lightVal,
      method: 'estimated',
      confidence: lightConfidence,
      provenance: 'tatva_assumption',
      reason: lightReason(solar, solarVal, daylight),
    },
    {
      key: 'functional_zoning',
      value: geom ? mean([geom.adjacency, geom.wet_clustering]) : null,
      method: 'measured',
      confidence: 'high',
      provenance: 'tatva_assumption',
      reason: geom
        ? 'How well rooms that should be near each other touch, and plumbing rooms cluster.'
        : 'Not yet assessed: the plan has no brief to judge zoning against.',
    },
    {
      key: 'circulation_access',
      value: geom ? geom.circulation : null,
      method: 'measured',
      confidence: 'high',
      provenance: 'tatva_assumption',
      reason: geom
        ? 'Passage share of the floor and any dead ends in the movement through the home.'
        : 'Not yet assessed: the plan has no brief.',
    },
    {
      key: 'spatial_proportions',
      value: geom ? mean([geom.compactness, geom.area_fit]) : null,
      method: 'measured',
      confidence: 'high',
      provenance: 'tatva_assumption',
      reason: geom
        ? 'Room shapes (aspect and fill) and how room sizes sit against the brief.'
        : 'Not yet assessed: the plan has no brief.',
    },
    pending(
      'furniture_storage',
      'Furniture and storage balance is assessed once furniture is placed (a later phase).',
    ),
    pending('privacy_acoustic', 'Privacy and acoustic zoning is a later phase (SI-007).'),
    ventilationPillar(scene, options.assessVentilation ?? false),
    sattva(lightVal, geom),
    {
      key: 'vastu',
      value: vastuValue,
      method: 'judged',
      confidence: 'medium',
      provenance: vastuValue === null ? 'tatva_assumption' : 'standard',
      reason:
        vastuValue === null
          ? 'Not assessed: Vastu is off or the facing is unknown. A preference, not a building rule.'
          : 'Share of the chosen Vastu preferences the layout meets. A preference, not a building rule.',
    },
    pending('flexibility', 'Flexibility and adaptability is a later phase.'),
  ];

  // Weight a pillar only when it is assessed (value not null); Vastu off drops its weight.
  const assessed = pillars.filter((p) => p.value !== null);
  const wsum = assessed.reduce((s, p) => s + (weights[p.key] ?? 0), 0);
  const overall100 =
    wsum > 0
      ? assessed.reduce((s, p) => s + (p.value as number) * (weights[p.key] ?? 0), 0) / wsum
      : null;
  const overall = overall100 === null ? null : r1(overall100 / 10);

  const outPillars: SpatialPillar[] = pillars.map((p) => ({
    key: p.key,
    label: SPATIAL_PILLAR_LABELS[p.key],
    status: p.value === null ? 'pending' : 'assessed',
    value: p.value === null ? null : to10(p.value),
    method: p.method,
    confidence: p.confidence,
    reason: p.reason,
    provenance: p.provenance,
    weight: weights[p.key] ?? 0,
    needsProfessionalReview: p.needsProfessionalReview ?? false,
  }));

  const rooms = scene.rooms.map((room) => {
    const est = solar.estimates.find((e) => e.roomId === room.id);
    return {
      roomId: room.id,
      roomName: room.name,
      levelId: room.level_id,
      hasExteriorWall: est ? est.basis !== 'no_exterior_wall' : false,
      directSunHoursEstimate: est ? est.directSunHoursEstimate : null,
      heatExposure: est ? est.heatExposure : null,
    };
  });

  const floors = scene.levels.map((level) => {
    const levelRooms = solar.estimates.filter((e) => e.levelId === level.id);
    const hrs = levelRooms.map((e) => e.directSunHoursEstimate);
    return {
      levelId: level.id,
      levelName: level.name,
      roomCount: scene.rooms.filter((r) => r.level_id === level.id).length,
      meanDirectSunHours: hrs.length ? r1(mean(hrs)) : null,
    };
  });

  return {
    schema: 'spatial-index-1',
    overall,
    band: overall === null ? null : spatialBandFor(overall),
    pillars: outPillars,
    rooms,
    floors,
    weights,
    notes,
    uncalibrated: true,
    assessmentWordingAllowed: false,
    modelVersion: SPATIAL_INDEX_MODEL_VERSION,
  };
}

function safeVastu(scene: PlanScene) {
  try {
    return vastuReading(scene);
  } catch {
    return null;
  }
}

/** SI-007: the ventilation pillar from the geometric cross-ventilation estimate, or pending. */
function ventilationPillar(scene: PlanScene, assess: boolean): PillarInput {
  if (!assess)
    return pending(
      'ventilation_comfort',
      'Cross-ventilation is assessed in the environmental step (SI-007).',
    );
  const score = planVentilationScore(scene);
  if (score === null)
    return pending(
      'ventilation_comfort',
      'Not assessed: no exterior walls to read cross-ventilation.',
    );
  return {
    key: 'ventilation_comfort',
    value: score,
    method: 'estimated',
    confidence: 'medium',
    provenance: 'tatva_assumption',
    reason: 'Estimated cross-ventilation from windows on opposite or adjacent walls.',
  };
}

function pending(key: SpatialPillarKey, reason: string): PillarInput {
  return {
    key,
    value: null,
    method: 'measured',
    confidence: 'low',
    provenance: 'tatva_assumption',
    reason,
  };
}

/** Sattva: an evidenced composite of the available light, circulation and proportions pillars.
 * Judged, low confidence. Pending when none of those is assessed. */
function sattva(
  lightVal: number | null,
  geom: Record<ScoreComponentKey, number> | null,
): PillarInput {
  const parts = [lightVal, geom?.circulation ?? null, geom?.compactness ?? null].filter(
    (v): v is number => v !== null,
  );
  return {
    key: 'sattva_harmony',
    value: parts.length ? mean(parts) : null,
    method: 'judged',
    confidence: 'low',
    provenance: 'tatva_assumption',
    reason: parts.length
      ? 'A soft, evidenced read of calm from natural light, open movement and room shapes.'
      : 'Not yet assessed: no light or geometry inputs available.',
  };
}

function lightReason(solar: PlanSolar, solarVal: number | null, daylight: number | null): string {
  if (solarVal === null && daylight === null)
    return 'Not yet assessed: the city or true north is unknown, so sun cannot be estimated.';
  if (solarVal === null)
    return 'Estimated from outside walls only; set the city and north for a direct-sun estimate.';
  const sunny = solar.estimates.filter((e) => e.directSunHoursEstimate >= 2).length;
  const total = solar.estimates.filter((e) => e.basis !== 'no_exterior_wall').length;
  return `Estimated: ${sunny} of ${total} rooms with an outside wall get a few hours of direct sun.`;
}
