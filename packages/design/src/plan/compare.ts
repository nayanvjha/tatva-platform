import type { PlanComparison, PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import { analysePlan } from './analyse';

/**
 * DS-011 (BF-081; D-DS row, REVIEW): what changed between two plans, rooms matched by room id.
 * Areas are the engine's own net areas (`analysePlan`'s `net_area_mm2`, the Quantities panel's
 * number); "resized" means the net area or the least width moved by more than `RESIZE_TOLERANCE`.
 * Checks are keyed by rule id and the first element id. Pure: no clock, no randomness.
 */
export const RESIZE_TOLERANCE_MM2 = 10_000; // 0.01 m2, an estimate: below drawing precision.
export const WIDTH_TOLERANCE_MM = 5;

interface RoomFacts {
  id: string;
  name: string;
  level_id: string;
  area_mm2: number;
  least_width_mm: number;
}

function roomsOf(scene: PlanScene): Map<string, RoomFacts> {
  const out = new Map<string, RoomFacts>();
  for (const level of scene.levels) {
    const analysis = analysePlan(scene, level.id);
    for (const g of analysis.rooms) {
      out.set(g.room.id, {
        id: g.room.id,
        name: g.room.name,
        level_id: level.id,
        area_mm2: Math.round(g.net_area_mm2),
        least_width_mm: Math.round(g.least_width_mm),
      });
    }
  }
  return out;
}

function wallLength(scene: PlanScene): number {
  let total = 0;
  for (const level of scene.levels)
    for (const w of analysePlan(scene, level.id).walls.values()) total += w.length_mm;
  return Math.round(total);
}

const key = (f: PlanFinding) => `${f.rule_id}|${f.element_ids[0] ?? ''}|${f.level_id ?? ''}`;

export function comparePlans(
  a: PlanScene,
  b: PlanScene,
  findingsA: readonly PlanFinding[] = [],
  findingsB: readonly PlanFinding[] = [],
  status: { before?: PlanStatusStep | null; after?: PlanStatusStep | null } = {},
): PlanComparison {
  const ra = roomsOf(a);
  const rb = roomsOf(b);
  const added: PlanComparison['rooms']['added'] = [];
  const removed: PlanComparison['rooms']['removed'] = [];
  const resized: PlanComparison['rooms']['resized'] = [];
  const renamed: PlanComparison['rooms']['renamed'] = [];
  for (const [id, after] of rb) {
    const before = ra.get(id);
    if (!before) {
      added.push({ id, name: after.name, level_id: after.level_id, area_mm2: after.area_mm2 });
      continue;
    }
    if (before.name !== after.name) renamed.push({ id, before: before.name, after: after.name });
    if (
      Math.abs(before.area_mm2 - after.area_mm2) > RESIZE_TOLERANCE_MM2 ||
      Math.abs(before.least_width_mm - after.least_width_mm) > WIDTH_TOLERANCE_MM
    )
      resized.push({
        id,
        name: after.name,
        level_id: after.level_id,
        area_before_mm2: before.area_mm2,
        area_after_mm2: after.area_mm2,
        least_width_before_mm: before.least_width_mm,
        least_width_after_mm: after.least_width_mm,
      });
  }
  for (const [id, before] of ra)
    if (!rb.has(id))
      removed.push({ id, name: before.name, level_id: before.level_id, area_mm2: before.area_mm2 });

  const ka = new Map(findingsA.map((f) => [key(f), f]));
  const kb = new Map(findingsB.map((f) => [key(f), f]));
  const target = (f: PlanFinding) => f.element_ids[0] ?? '';
  const onlyBefore = [...ka]
    .filter(([k]) => !kb.has(k))
    .map(([, f]) => ({ rule_id: f.rule_id, target: target(f) }));
  const onlyAfter = [...kb]
    .filter(([k]) => !ka.has(k))
    .map(([, f]) => ({ rule_id: f.rule_id, target: target(f) }));
  const sum = (m: Map<string, RoomFacts>) => [...m.values()].reduce((s, r) => s + r.area_mm2, 0);
  const byName = <T extends { name: string; id: string }>(x: T, y: T) =>
    x.name.localeCompare(y.name) || x.id.localeCompare(y.id);
  return {
    rooms: {
      added: added.sort(byName),
      removed: removed.sort(byName),
      resized: resized.sort(byName),
      renamed: renamed.sort((x, y) => x.id.localeCompare(y.id)),
    },
    totals: {
      rooms_before: ra.size,
      rooms_after: rb.size,
      area_before_mm2: sum(ra),
      area_after_mm2: sum(rb),
      wall_length_before_mm: wallLength(a),
      wall_length_after_mm: wallLength(b),
    },
    checks: {
      only_before: onlyBefore,
      only_after: onlyAfter,
      unchanged: [...ka.keys()].filter((k) => kb.has(k)).length,
    },
    status_before: status.before ?? null,
    status_after: status.after ?? null,
  };
}
