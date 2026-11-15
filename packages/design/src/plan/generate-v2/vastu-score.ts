import type { Facing, PlanScene, RoomType } from '@tatva/contracts';
import type { Point } from '../../geometry';
import {
  activeVastuPreferences,
  VASTU_PREFERENCES,
  type VastuPreference,
  VASTU_SOURCE,
} from '../india';
import { compassZone } from '../validate';
import type { ConflictRuleResult } from '../vastu/conflicts';
import { evaluateVastu, type VastuReport } from '../vastu/evaluate';
import { generationVastuMode } from '../vastu/mode';
import type { VastuNorthSource } from '../vastu/north';
import { canonicalVastuId, vastuRuleById } from '../vastu/rules';
import type { VastuEngineVersion, VastuPlanLabel, VastuStatus, Zone } from '../vastu/types';
import { vastuComponentValue } from './vastu-goal';

/**
 * The Vastu preference score (DS-019 sub-task 9, D-DS-158). Only when the person turned Vastu on
 * and the facing is known; only the three existing `VASTU_PREFERENCES` (no new rule: new Vastu
 * content waits on SD-13, DS-051); zones from `compassZone`, read the same way as the PL-VASTU
 * check (room anchor within the box of the plan's corners). It is never part of the main score
 * and never rejects a layout; the search uses it only to break a tie between equal main scores.
 */

export interface VastuItem {
  id: string;
  text: string;
  met: boolean;
  room: string | null;
  /** BF-192 (engine v2): the status in words' terms. */
  status?: VastuStatus;
}

export interface VastuScore {
  met: number;
  of: number;
  items: VastuItem[];
  note: string;
  /** BF-191/BF-192 (engine v2, and every option generated with Vastu on): the plan label. */
  label?: VastuPlanLabel;
  north_source?: VastuNorthSource;
  assumed?: boolean;
  /** BF-192: the mode generation used. */
  mode?: 'follow' | 'practical';
}

export const VASTU_NOTE = 'A preference, not a building rule.';

export interface VastuRoomPoint {
  /** BF-192: the room id, when known. */
  id?: string;
  name: string;
  type: RoomType;
  at: Point;
}

/** The score from room points and the plan's box; null when Vastu is off or facing unknown. */
export function vastuFromPoints(
  vastu: boolean,
  facing: Facing | null,
  box: { x0: number; y0: number; x1: number; y1: number },
  rooms: readonly VastuRoomPoint[],
  /** DS-051: the preferences switched on (default: the whole default set). */
  prefs: readonly VastuPreference[] = VASTU_PREFERENCES,
): VastuScore | null {
  if (!vastu || !facing || !prefs.length) return null;
  const items: VastuItem[] = vastuZonedItems(facing, box, rooms, prefs).map(
    ({ zone: _z, room_id: _r, ...i }) => i,
  );
  return {
    met: items.filter((i) => i.met).length,
    of: items.length,
    items,
    note: `${VASTU_NOTE} ${VASTU_SOURCE}`,
  };
}

/** v1's items with the quadrant each room was read in (BF-192 reads the zone for its words). */
function vastuZonedItems(
  facing: Facing,
  box: { x0: number; y0: number; x1: number; y1: number },
  rooms: readonly VastuRoomPoint[],
  prefs: readonly VastuPreference[],
): (VastuItem & { zone: Zone; room_id: string | null })[] {
  const items: (VastuItem & { zone: Zone; room_id: string | null })[] = [];
  for (const pref of prefs) {
    const list = rooms.filter((r) => pref.types.includes(r.type));
    if (!list.length) continue;
    const r = list[0]!;
    const zone = compassZone(
      facing,
      (r.at.x - box.x0) / Math.max(1, box.x1 - box.x0),
      (r.at.y - box.y0) / Math.max(1, box.y1 - box.y0),
    );
    items.push({
      id: pref.id,
      text: pref.text,
      met: zone === pref.zone,
      room: r.name,
      zone,
      room_id: r.id ?? null,
    });
  }
  return items;
}

/** v1's room points and box for a finished plan; null without facing, nodes or preferences. */
function v1Inputs(plan: PlanScene) {
  const prefs = activeVastuPreferences(plan.brief);
  if (!prefs.length || !plan.facing || !plan.nodes.length) return null;
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  return {
    facing: plan.facing,
    box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
    rooms: plan.rooms.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      at: { x: r.anchor.x_mm, y: r.anchor.y_mm },
    })),
    prefs,
  };
}

/** BF-192: which Vastu engine reads a finished plan and in which mode. */
export interface VastuScoreOptions {
  /** `PLAN_VASTU_ENGINE`; default `v1` until BF-180 (D-BF-1917). */
  engine?: VastuEngineVersion;
}

/**
 * The score of a finished plan, from its own facing, brief and room anchors. BF-192: with the
 * engine `v2` it is read by BF-191's engine (3 by 3 grid, five statuses, plan label); with `v1`
 * (the default) it keeps today's quadrant method, unchanged.
 */
export function vastuScore(plan: PlanScene, options: VastuScoreOptions = {}): VastuScore | null {
  return vastuReading(plan, options).score;
}

/** BF-192: a finished plan's Vastu reading: the score shape, each rule's result and the value of
 * the score component (null when no rule was evaluated). */
export interface VastuReading {
  score: VastuScore | null;
  results: ConflictRuleResult[];
  value: number | null;
  report: VastuReport | null;
}

const NO_READING: VastuReading = { score: null, results: [], value: null, report: null };

export function vastuReading(plan: PlanScene, options: VastuScoreOptions = {}): VastuReading {
  const engine = options.engine ?? 'v1';
  if (engine === 'v1') {
    const inp = v1Inputs(plan);
    if (!inp) return NO_READING;
    const zoned = vastuZonedItems(inp.facing, inp.box, inp.rooms, inp.prefs);
    const score = vastuFromPoints(true, inp.facing, inp.box, inp.rooms, inp.prefs);
    const results: ConflictRuleResult[] = zoned.map((i) => {
      const rule = vastuRuleById(i.id);
      return {
        rule_id: canonicalVastuId(i.id),
        element: rule?.element ?? 'room',
        priority: rule?.priority ?? 'preferred',
        status: i.met ? 'matches' : 'does_not_match',
        zone: i.zone,
        direction: rule?.direction ?? null,
        room_id: i.room_id,
        room_name: i.room,
      };
    });
    return { score, results, value: vastuComponentValue(results), report: null };
  }
  const mode = generationVastuMode(plan.brief);
  if (mode === 'off' || !plan.nodes.length) return NO_READING;
  const report = evaluateVastu(plan, {
    vastu_mode: mode,
    vastu_preferences: plan.brief?.vastu_preferences,
    facing: plan.facing ?? null,
  });
  const evaluated = report.results.filter(
    (r) => r.status === 'matches' || r.status === 'partly_matches' || r.status === 'does_not_match',
  );
  const results: ConflictRuleResult[] = report.results.map((r) => {
    const from = r.rooms.find((x) => x.status === r.status) ?? null;
    return {
      rule_id: r.rule_id,
      element: r.element,
      priority: r.priority,
      status: r.status,
      zone: r.zone,
      direction: r.direction,
      room_id: from?.id ?? null,
      room_name: from?.name ?? null,
    };
  });
  const score: VastuScore | null = report.results.length
    ? {
        met: evaluated.filter((r) => r.status === 'matches').length,
        of: evaluated.length,
        items: report.results.map((r) => ({
          id: (r.legacy_id ?? r.rule_id).slice(0, 20),
          text: r.text.slice(0, 120),
          met: r.status === 'matches',
          room: results.find((x) => x.rule_id === r.rule_id)?.room_name ?? null,
          status: r.status,
        })),
        note: `${VASTU_NOTE} ${VASTU_SOURCE}`,
        label: report.label,
        ...(report.north ? { north_source: report.north.source } : {}),
        assumed: report.assumed,
      }
    : null;
  return { score, results, value: vastuComponentValue(evaluated), report };
}
