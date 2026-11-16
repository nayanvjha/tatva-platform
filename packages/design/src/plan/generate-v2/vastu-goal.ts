import type { PlanBrief, PlanScene, RoomType } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { polygonCentroid } from '../analyse';
import { ringArea } from '../offset';
import { ELEMENT_ROOM_TYPES, VASTU_PRIORITY_WEIGHT } from '../vastu/evaluate';
import { generationVastuMode, VASTU_COMPONENT_LABEL, VASTU_GOAL_WEIGHTS } from '../vastu/mode';
import { resolveNorth } from '../vastu/north';
import {
  activeVastuRules,
  canonicalVastuId,
  DEFAULT_VASTU_RULES,
  vastuRuleById,
} from '../vastu/rules';
import { isVastuAvoidRule } from '../vastu/types';
import type {
  VastuEngineVersion,
  VastuPriority,
  VastuRule,
  VastuStatus,
  Zone,
} from '../vastu/types';
import { vastuArea, type ZoneGrid, zoneGrid, zoneOfPoint, zoneShares } from '../vastu/zones';
import { VASTU_PARTLY_SHARE } from '../vastu/evaluate';
import type { Programme } from './programme';
import type { VastuComponentInput } from './score';
import type { VastuReading, VastuScore } from './vastu-score';
import type { SimpleUnits } from '../display-units';
import {
  type ConflictCandidate,
  type VastuConflict,
  vastuConflicts,
  vastuSummarySentence,
} from '../vastu/conflicts';
import { vastuPlanLabel } from '../vastu/evaluate';
import { VASTU_NO_DIRECTION_TEXT } from '../vastu/words';
import { type Frame, toLocal } from './zoning';

const DEFAULT_IDS = new Set(DEFAULT_VASTU_RULES.map((r) => r.id));

/**
 * BF-192: Vastu as a goal in generator v2. Built once per search from the brief; absent when the
 * mode is off (generation is then exactly as before). During the search each candidate gets a
 * Vastu measure from its cells; the finished plan's measure comes from the Vastu engine
 * (`vastuScore`). The engine reads `PLAN_VASTU_ENGINE`: `v1` (the default until BF-180) keeps the
 * quadrant method, `v2` uses BF-191's 3 by 3 grid with Partly matches at half credit.
 */

export interface VastuGoal {
  mode: 'follow' | 'practical';
  weight: number;
  engine: VastuEngineVersion;
  /** The active rules generation can read (rooms placed by area centroid, with a direction). */
  rules: readonly VastuRule[];
  /** The grid turned to north, in sheet numbers (null without a north or an area). */
  grid: ZoneGrid | null;
  /** Follow mode: where each Vastu room would like to be, in the layout frame (Vastu-led seeds). */
  lead: ReadonlyMap<string, Point>;
}

/** A candidate's Vastu measure. */
export interface VastuMeasure {
  /** 0 to 100: the priority-weighted share of evaluated rules met, Partly at half credit. */
  value: number;
  /** Each evaluated rule's status, by rule id. */
  statuses: Record<string, VastuStatus>;
}

const SEARCHABLE = (r: VastuRule) =>
  r.check === 'zone_of_area_centroid' && !!r.direction?.length && !!ELEMENT_ROOM_TYPES[r.element];

/** The component value from statuses and priorities; null when no rule was evaluated. */
export function vastuComponentValue(
  results: readonly { status: VastuStatus; priority: VastuPriority }[],
): number | null {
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
  return of > 0 ? (got / of) * 100 : null;
}

/** The goal for a search, or null when the brief's mode is off or no rule is active. */
export function makeVastuGoal(
  brief: PlanBrief,
  frame: Frame,
  probe: Pick<PlanScene, 'site' | 'plot' | 'nodes' | 'north' | 'facing'>,
  p: Programme,
  engine: VastuEngineVersion = 'v1',
  /** Tuning only (D-BF-1921): other mode weights. */
  weights: Partial<Record<'follow' | 'practical', number>> = {},
): VastuGoal | null {
  const mode = generationVastuMode(brief);
  if (mode === 'off') return null;
  // BF-195 (D-BF-1957): engine v1 measures only the three default preferences (quadrants), so it
  // leads only those rooms; the SD-13 option A rules join the goal with engine v2.
  const rules = activeVastuRules({
    vastu_mode: mode,
    vastu_preferences: brief.vastu_preferences,
  })
    .filter(SEARCHABLE)
    .filter((r) => engine === 'v2' || DEFAULT_IDS.has(r.id));
  if (!rules.length) return null;
  const north = resolveNorth(probe, { facing: frame.topFacing });
  const area = vastuArea(probe);
  const grid = north && area ? zoneGrid(area, north.bearing_deg) : null;
  const lead = new Map<string, Point>();
  if (mode === 'follow' && grid)
    for (const rule of rules) {
      // BF-195 (D-BF-1954, D-BF-1957): an avoid rule names where a room may go, not where it
      // belongs; only the strongly preferred placements lead, so the other option A rules count in
      // the measure without pulling rooms away from the three main preferences.
      if (isVastuAvoidRule(rule) || rule.priority !== 'strongly_preferred') continue;
      const types = ELEMENT_ROOM_TYPES[rule.element] ?? [];
      const cell = grid.cells[rule.direction![0]!];
      const target = toLocal(frame, polygonCentroid([...cell]));
      for (const r of p.rooms)
        if (types.includes(r.type) && !lead.has(r.id)) lead.set(r.id, target);
    }
  return { mode, weight: weights[mode] ?? VASTU_GOAL_WEIGHTS[mode], engine, rules, grid, lead };
}

/** The component input for `scoreLayout`, or null when nothing was evaluated. */
export function vastuComponent(
  goal: VastuGoal | null,
  m: VastuMeasure | null,
): VastuComponentInput | null {
  if (!goal || !m) return null;
  return { value: m.value, weight: goal.weight, label: VASTU_COMPONENT_LABEL };
}

/** The measure from v1's quadrant result (met or not, no Partly). */
export function measureFromLegacy(v: VastuScore | null): VastuMeasure | null {
  if (!v || !v.items.length) return null;
  const statuses: Record<string, VastuStatus> = {};
  const rows: { status: VastuStatus; priority: VastuPriority }[] = [];
  for (const i of v.items) {
    const id = canonicalVastuId(i.id);
    const status: VastuStatus = i.status ?? (i.met ? 'matches' : 'does_not_match');
    statuses[id] = status;
    rows.push({ status, priority: vastuRuleById(id)?.priority ?? 'preferred' });
  }
  const value = vastuComponentValue(rows);
  return value === null ? null : { value, statuses };
}

/** A room's pieces in sheet numbers. */
export interface WorldRoom {
  id: string;
  type: RoomType;
  polys: Point[][];
}

/** The status of one room against a rule's zones on the grid (as BF-191's `zoneResult`). */
export function roomStatus(
  grid: ZoneGrid,
  polys: readonly Point[][],
  accepted: readonly Zone[],
): { status: VastuStatus; zone: Zone } | null {
  let area = 0;
  let cx = 0;
  let cy = 0;
  const shares: Record<string, number> = {};
  for (const poly of polys) {
    const a = Math.abs(ringArea(poly));
    if (a < 1) continue;
    const c = polygonCentroid([...poly]);
    area += a;
    cx += c.x * a;
    cy += c.y * a;
    const s = zoneShares(grid, poly);
    if (s) for (const [z, v] of Object.entries(s)) shares[z] = (shares[z] ?? 0) + v * a;
  }
  if (area <= 0) return null;
  const zone = zoneOfPoint(grid, { x: cx / area, y: cy / area });
  const share = accepted.reduce((s, z) => s + (shares[z] ?? 0), 0) / area;
  const status: VastuStatus = accepted.includes(zone)
    ? 'matches'
    : share >= VASTU_PARTLY_SHARE
      ? 'partly_matches'
      : 'does_not_match';
  return { status, zone };
}

/** The measure on the v2 grid from a candidate's rooms in sheet numbers. */
export function measureOnGrid(goal: VastuGoal, rooms: readonly WorldRoom[]): VastuMeasure | null {
  if (!goal.grid) return null;
  const statuses: Record<string, VastuStatus> = {};
  const rows: { status: VastuStatus; priority: VastuPriority }[] = [];
  const rank: VastuStatus[] = ['matches', 'partly_matches', 'does_not_match'];
  for (const rule of goal.rules) {
    const types = ELEMENT_ROOM_TYPES[rule.element] ?? [];
    // BF-195 (D-BF-1954): for an avoid rule the room that matches least decides.
    const order = isVastuAvoidRule(rule) ? [...rank].reverse() : rank;
    let best: VastuStatus | null = null;
    for (const r of rooms) {
      if (!types.includes(r.type)) continue;
      const s = roomStatus(goal.grid, r.polys, rule.direction!);
      if (s && (best === null || order.indexOf(s.status) < order.indexOf(best))) best = s.status;
    }
    if (best === null) continue;
    statuses[rule.id] = best;
    rows.push({ status: best, priority: rule.priority });
  }
  const value = vastuComponentValue(rows);
  return value === null ? null : { value, statuses };
}

/** A layout the search saw, as BF-192's option fields read it. */
export interface SeenLayout {
  vastuMeasure?: VastuMeasure | null;
  stats: { rooms: ReadonlyMap<string, { area: number }> };
  quick: { score: number };
  rank?: number;
}

const areasOf = (l: SeenLayout) =>
  new Map([...l.stats.rooms].map(([id, r]) => [id, r.area] as [string, number]));

/** A seen layout for `vastuConflicts`. */
export function conflictCandidate(
  l: SeenLayout,
  removedBy: readonly string[] | null = null,
): ConflictCandidate {
  return {
    statuses: l.vastuMeasure?.statuses ?? {},
    areas: areasOf(l),
    score: l.rank ?? l.quick.score,
    removed_by: removedBy,
  };
}

/** BF-192: an option's Vastu fields when Vastu is a goal. */
export interface VastuOptionFields {
  vastu: VastuScore | null;
  vastu_conflicts: VastuConflict[];
  vastu_summary: string;
}

/**
 * The option's Vastu score (with the mode and the plan label), its conflicts (from the layouts the
 * search saw for this option) and its summary sentence. With no rule evaluated (no north and no
 * facing) the summary is BF-191's `VASTU_NO_DIRECTION_TEXT` and there are no conflicts.
 */
export function vastuOptionFields(
  goal: VastuGoal,
  reading: VastuReading,
  chosen: SeenLayout,
  seen: readonly ConflictCandidate[],
  rooms: readonly { id: string; name: string }[],
  units: SimpleUnits,
): VastuOptionFields {
  const sentence = reading.value === null ? null : vastuSummarySentence(reading.results);
  if (!sentence)
    return {
      vastu: reading.score ? { ...reading.score, mode: goal.mode } : null,
      vastu_conflicts: [],
      vastu_summary: VASTU_NO_DIRECTION_TEXT,
    };
  const conflicts = vastuConflicts({
    results: reading.results,
    chosen: { areas: areasOf(chosen), score: chosen.rank ?? chosen.quick.score },
    seen,
    rooms,
    units,
  });
  const alt = conflicts.some((c) => c.alternatives.length > 0);
  return {
    vastu: reading.score
      ? { ...reading.score, mode: goal.mode, label: vastuPlanLabel(reading.results, alt) }
      : null,
    vastu_conflicts: conflicts,
    vastu_summary: sentence,
  };
}
