import type { Facing, PlanScene, RoomType } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { siteFacing, sitePoints } from '../site';
import { stairGeometry } from '../stairs';
import { type NorthHints, resolveNorth, type ResolvedNorth } from './north';
import {
  activeVastuRules,
  DEFAULT_VASTU_RULES,
  VASTU_ID_TO_LEGACY,
  type VastuSettings,
} from './rules';
import {
  FACING_SIDE,
  type VastuCondition,
  type VastuPlanLabel,
  type VastuPriority,
  type VastuReasonCode,
  type VastuRule,
  type VastuSourceRef,
  type VastuStatus,
  type Zone,
} from './types';
import {
  elementWords,
  VASTU_ASSUMED_NORTH_TEXT,
  VASTU_CONDITION_UNKNOWN_TEXT,
  VASTU_CUSTOM_TEXT,
  VASTU_MODE_OFF_TEXT,
  VASTU_NO_AREA_TEXT,
  VASTU_NO_DIRECTION_TEXT,
  VASTU_NOT_APPLICABLE_TEXT,
  vastuMissingElementText,
  vastuNotModelledText,
  vastuPartlyText,
  vastuRoomNotClosedText,
} from './words';
import {
  areaCentroid,
  GRID_3X3,
  vastuArea,
  type VastuAreaKind,
  type VastuZoningMethod,
  type ZoneGrid,
  type ZoneShares,
} from './zones';

/**
 * BF-191 Vastu evaluation (sub-tasks 8 to 10). For each active rule: a status, a reason code, the
 * zone found, the share of the room in each zone, the source and tradition, and the homeowner
 * text. Directions come from `resolveNorth` and are never guessed. Pure: no clock, no randomness;
 * the same plan and settings always give the same report.
 */

/** Partly matches: the share of the room in an accepted zone is at least this (Tatva assumption,
 * D-BF-1915: one third, not a value from any source). */
export const VASTU_PARTLY_SHARE = 1 / 3;

/** Plan label weights and thresholds (Tatva assumptions, D-BF-1916). */
export const VASTU_PRIORITY_WEIGHT: Record<VastuPriority, number> = {
  strongly_preferred: 3,
  preferred: 2,
  optional: 1,
  context_dependent: 1,
};
export const VASTU_MOSTLY_ALIGNED_AT = 0.6;

/** Settings plus what north resolution and conditions may read from `HomeRequirements`. */
export type VastuRequirements = VastuSettings & NorthHints & { floors?: { count: number } | null };

export interface VastuRoomResult {
  /** A room id, or a stair id for the staircase. */
  id: string;
  name: string;
  level_id: string;
  status: VastuStatus;
  reason: VastuReasonCode;
  zone: Zone | null;
  centroid: Point | null;
  shares: ZoneShares | null;
  /** The share of the room in the rule's zones (0 to 1). */
  accepted_share: number | null;
}

export interface VastuRuleResult {
  rule_id: string;
  /** The old `PL-VASTU-nn` id for the three default rules, else null. */
  legacy_id: string | null;
  element: string;
  description: string;
  priority: VastuPriority;
  status: VastuStatus;
  reason: VastuReasonCode;
  /** The zone of the room the status was read from. */
  zone: Zone | null;
  shares: ZoneShares | null;
  accepted_share: number | null;
  direction: readonly Zone[] | null;
  tradition_id: string;
  sources: readonly VastuSourceRef[];
  verified: boolean;
  text: string;
  /** Every room (or stair) of the element, in plan order. */
  rooms: VastuRoomResult[];
}

export interface VastuReport {
  engine: 'v2';
  method: VastuZoningMethod['id'];
  mode: VastuSettings['vastu_mode'];
  north: ResolvedNorth | null;
  /** True when north was taken from the facing; `assumed_text` then says so. */
  assumed: boolean;
  assumed_text: string | null;
  area_kind: VastuAreaKind | null;
  grid: ZoneGrid | null;
  results: VastuRuleResult[];
  counts: Record<VastuStatus, number>;
  /** Set by BF-192 and BF-194 when they offer an alternative; the label then says so. */
  alternative_suggested: boolean;
  label: VastuPlanLabel;
}

export interface EvaluateVastuOptions {
  /** The rules to read; default `activeVastuRules(requirements)`. */
  rules?: readonly VastuRule[];
  /** Per-level analyses already worked out (`validatePlan` passes its own). */
  analyses?: ReadonlyMap<string, PlanAnalysis>;
  method?: VastuZoningMethod;
}

/** Engine element names to room types (`guest_bedroom` and `store` are not room types yet; exported
 * for BF-192). */
export const ELEMENT_ROOM_TYPES: Partial<Record<string, RoomType[]>> = {
  living: ['living'],
  master_bedroom: ['master_bedroom'],
  kids_bedroom: ['kids_bedroom'],
  bedroom: ['bedroom'],
  kitchen: ['kitchen'],
  pooja: ['pooja'],
  dining: ['dining'],
  bathroom: ['bathroom'],
  utility: ['utility'],
  balcony: ['balcony'],
};

const STATUS_ORDER: VastuStatus[] = [
  'matches',
  'partly_matches',
  'does_not_match',
  'not_evaluated',
  'not_applicable',
];

const emptyCounts = (): Record<VastuStatus, number> => ({
  matches: 0,
  partly_matches: 0,
  does_not_match: 0,
  not_applicable: 0,
  not_evaluated: 0,
});

interface Piece {
  id: string;
  name: string;
  level_id: string;
  polygon: Point[] | null;
}

/** The rooms (or stairs) of an element across every level, in plan order. */
function piecesOf(
  plan: PlanScene,
  element: string,
  analysis: (levelId: string) => PlanAnalysis,
): Piece[] | null {
  if (element === 'staircase')
    return plan.stairs.map((s) => ({
      id: s.id,
      name: 'Staircase',
      level_id: s.from_level_id,
      polygon: stairGeometry(s, plan.levels).footprint,
    }));
  const types = ELEMENT_ROOM_TYPES[element];
  if (!types) return null;
  const out: Piece[] = [];
  for (const room of plan.rooms) {
    if (!types.includes(room.type)) continue;
    const g = analysis(room.level_id).rooms.find((r) => r.room.id === room.id);
    out.push({
      id: room.id,
      name: room.name,
      level_id: room.level_id,
      polygon: g && g.face !== null && g.polygon ? g.polygon : null,
    });
  }
  return out;
}

function elementPresent(plan: PlanScene, element: string): boolean | null {
  if (element === 'staircase') return plan.stairs.length > 0;
  const types = ELEMENT_ROOM_TYPES[element];
  if (!types) return null;
  return plan.rooms.some((r) => types.includes(r.type));
}

/** True, false, or null when the plan cannot answer. */
function conditionHolds(
  c: VastuCondition,
  plan: PlanScene,
  facing: Facing | null,
  floors: number,
): boolean | null {
  switch (c.field) {
    case 'facing': {
      if (!facing) return null;
      const side = FACING_SIDE[facing];
      return c.op === 'equals' ? side === c.value : c.value.includes(side);
    }
    case 'floors':
      return c.op === 'equals'
        ? floors === c.value
        : c.op === 'at_least'
          ? floors >= c.value
          : floors <= c.value;
    case 'element_present':
      return elementPresent(plan, c.value);
    case 'has_basement':
      return null;
  }
}

/** The plot facing for conditions: the site's own when it can be read, else the stored facing. */
function plotFacing(plan: PlanScene, hints: NorthHints): Facing | null {
  if (plan.site) {
    const f = siteFacing(plan);
    if (f.facing) return f.facing;
  }
  return plan.facing ?? hints.facing ?? null;
}

function textFor(rule: VastuRule, status: VastuStatus, reason: VastuReasonCode): string {
  switch (status) {
    case 'matches':
      return rule.homeowner_text.satisfied;
    case 'partly_matches':
      return vastuPartlyText(rule.element, rule.direction ?? []);
    case 'does_not_match':
      return rule.homeowner_text.not_satisfied;
    case 'not_applicable':
      return VASTU_NOT_APPLICABLE_TEXT;
    case 'not_evaluated':
      switch (reason) {
        case 'mode_off':
          return VASTU_MODE_OFF_TEXT;
        case 'element_missing':
          return vastuMissingElementText(elementWords(rule.element));
        case 'not_modelled_yet':
          return vastuNotModelledText(elementWords(rule.element));
        case 'room_not_closed':
          return vastuRoomNotClosedText(elementWords(rule.element));
        case 'no_area':
          return VASTU_NO_AREA_TEXT;
        case 'condition_unknown':
          return VASTU_CONDITION_UNKNOWN_TEXT;
        case 'custom_check':
          return VASTU_CUSTOM_TEXT;
        default:
          return VASTU_NO_DIRECTION_TEXT;
      }
  }
}

function result(
  rule: VastuRule,
  status: VastuStatus,
  reason: VastuReasonCode,
  rooms: VastuRoomResult[] = [],
  from: VastuRoomResult | null = null,
): VastuRuleResult {
  return {
    rule_id: rule.id,
    legacy_id: VASTU_ID_TO_LEGACY[rule.id] ?? null,
    element: rule.element,
    description: rule.description,
    priority: rule.priority,
    status,
    reason,
    zone: from?.zone ?? null,
    shares: from?.shares ?? null,
    accepted_share: from?.accepted_share ?? null,
    direction: rule.direction,
    tradition_id: rule.tradition_id,
    sources: rule.sources,
    verified: rule.verified,
    text: textFor(rule, status, reason),
    rooms,
  };
}

function zoneResult(
  piece: Piece,
  accepted: readonly Zone[],
  grid: ZoneGrid,
  method: VastuZoningMethod,
): VastuRoomResult {
  const base = { id: piece.id, name: piece.name, level_id: piece.level_id };
  if (!piece.polygon || piece.polygon.length < 3)
    return {
      ...base,
      status: 'not_evaluated',
      reason: 'room_not_closed',
      zone: null,
      centroid: null,
      shares: null,
      accepted_share: null,
    };
  const centroid = areaCentroid(piece.polygon);
  const zone = method.zoneOfPoint(grid, centroid);
  const shares = method.shares(grid, piece.polygon);
  const accepted_share = shares ? accepted.reduce((s, z) => s + shares[z], 0) : 0;
  const status: VastuStatus = accepted.includes(zone)
    ? 'matches'
    : accepted_share >= VASTU_PARTLY_SHARE
      ? 'partly_matches'
      : 'does_not_match';
  const reason: VastuReasonCode =
    status === 'matches'
      ? 'centroid_in_zone'
      : status === 'partly_matches'
        ? 'share_in_zone'
        : 'outside_zone';
  return { ...base, status, reason, zone, centroid, shares, accepted_share };
}

/** The plan label from the evaluated rules, weighted by priority (D-BF-1916). */
export function vastuPlanLabel(
  results: readonly Pick<VastuRuleResult, 'status' | 'priority'>[],
  alternativeSuggested = false,
): VastuPlanLabel {
  if (alternativeSuggested) return 'Alternative suggested';
  let got = 0;
  let of = 0;
  for (const r of results) {
    const v =
      r.status === 'matches'
        ? 1
        : r.status === 'partly_matches'
          ? 0.5
          : r.status === 'does_not_match'
            ? 0
            : null;
    if (v === null) continue;
    const w = VASTU_PRIORITY_WEIGHT[r.priority];
    got += v * w;
    of += w;
  }
  if (of === 0) return 'Not evaluated';
  if (got === of) return 'Matches selected preferences';
  return got / of >= VASTU_MOSTLY_ALIGNED_AT ? 'Mostly aligned' : 'Needs attention';
}

/** The report with `alternative_suggested` set (for BF-192 and BF-194). */
export function withAlternativeSuggested(report: VastuReport): VastuReport {
  return { ...report, alternative_suggested: true, label: 'Alternative suggested' };
}

export function evaluateVastu(
  plan: PlanScene,
  requirements: VastuRequirements,
  options: EvaluateVastuOptions = {},
): VastuReport {
  const method = options.method ?? GRID_3X3;
  const hints: NorthHints = {
    north: requirements.north ?? null,
    facing: requirements.facing ?? null,
  };
  const north = resolveNorth(plan, hints);
  const area = vastuArea(plan);
  const grid = north && area ? method.grid(area, north.bearing_deg) : null;
  const report = (results: VastuRuleResult[]): VastuReport => {
    const counts = emptyCounts();
    for (const r of results) counts[r.status]++;
    return {
      engine: 'v2',
      method: method.id,
      mode: requirements.vastu_mode,
      north,
      assumed: north?.assumed ?? false,
      assumed_text: north?.assumed ? VASTU_ASSUMED_NORTH_TEXT : null,
      area_kind: area?.kind ?? null,
      grid,
      results,
      counts,
      alternative_suggested: false,
      label: vastuPlanLabel(results),
    };
  };
  if (requirements.vastu_mode === 'off')
    return report(DEFAULT_VASTU_RULES.map((r) => result(r, 'not_evaluated', 'mode_off')));
  const rules = options.rules ?? activeVastuRules(requirements);
  if (!rules.length) return report([]);
  const cache = new Map<string, PlanAnalysis>(options.analyses ?? []);
  const analysis = (levelId: string) => {
    let a = cache.get(levelId);
    if (!a) {
      a = analysePlan(plan, levelId);
      cache.set(levelId, a);
    }
    return a;
  };
  const facing = plotFacing(plan, hints);
  const floors = requirements.floors?.count ?? Math.max(1, plan.levels.length);
  const results = rules.map((rule): VastuRuleResult => {
    let unknown = false;
    for (const c of rule.conditions) {
      const ok = conditionHolds(c, plan, facing, floors);
      if (ok === false) return result(rule, 'not_applicable', 'conditions_false');
      if (ok === null) unknown = true;
    }
    if (unknown) return result(rule, 'not_evaluated', 'condition_unknown');
    if (rule.check === 'custom') return result(rule, 'not_evaluated', 'custom_check');
    if (rule.direction && !north) return result(rule, 'not_evaluated', 'no_direction');
    if (rule.check === 'zone_of_fixture' || rule.check === 'centre_open' || !rule.direction)
      return result(rule, 'not_evaluated', 'not_modelled_yet');
    if (!grid) return result(rule, 'not_evaluated', 'no_area');
    if (rule.check === 'zone_of_opening') {
      // Only the main door can be read today: the midpoint of the site's entrance edge.
      if (rule.element !== 'main_door' || !plan.site || plan.site.entrance_edge === null)
        return result(rule, 'not_evaluated', 'not_modelled_yet');
      const pts = sitePoints(plan.site);
      const i = plan.site.entrance_edge;
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const zone = method.zoneOfPoint(grid, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const status: VastuStatus = rule.direction.includes(zone) ? 'matches' : 'does_not_match';
      const room: VastuRoomResult = {
        id: `edge${i}`,
        name: 'Entrance side',
        level_id: plan.levels[0]?.id ?? '',
        status,
        reason: status === 'matches' ? 'centroid_in_zone' : 'outside_zone',
        zone,
        centroid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        shares: null,
        accepted_share: null,
      };
      return result(rule, status, room.reason, [room], room);
    }
    const pieces = piecesOf(plan, rule.element, analysis);
    if (pieces === null) return result(rule, 'not_evaluated', 'not_modelled_yet');
    if (!pieces.length) return result(rule, 'not_evaluated', 'element_missing');
    const rooms = pieces.map((p) => zoneResult(p, rule.direction!, grid, method));
    const best = [...rooms].sort(
      (x, y) => STATUS_ORDER.indexOf(x.status) - STATUS_ORDER.indexOf(y.status),
    )[0]!;
    return result(rule, best.status, best.reason, rooms, best);
  });
  return report(results);
}
