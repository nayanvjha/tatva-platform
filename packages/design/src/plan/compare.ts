import type {
  PartSpec,
  PlanComparison,
  PlanFinding,
  PlanPartComparison,
  PlanScene,
  PlanStatusStep,
} from '@tatva/contracts';
import { analysePlan } from './analyse';
import { canonicalJson } from './generate-v2/rng';
import { diffPartSpecs } from './parts/diff';
import { specHash } from './parts/spec-hash';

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

/**
 * AHS-P03.6: the modelled pieces that differ between two plans, by furniture id, with the rows of
 * `diffPartSpecs` (the one part diff). Specs are compared by value (canonical JSON), never by
 * reference, because stored versions are parsed afresh. A piece without a spec on either side is
 * not listed; a move or turn alone (same spec) is not a part change. Sorted by `object_id`.
 * Spec hashes are left null here (hashing is async); `withPartSpecHashes` fills them.
 */
export function comparePlanParts(a: PlanScene, b: PlanScene): PlanPartComparison[] {
  const specs = (s: PlanScene) =>
    new Map(
      s.furniture
        .filter((f) => f.part_spec)
        .map((f) => [f.id, { spec: f.part_spec as PartSpec, label: f.item.label }]),
    );
  const sa = specs(a);
  const sb = specs(b);
  const out: PlanPartComparison[] = [];
  for (const id of [...new Set([...sa.keys(), ...sb.keys()])].sort()) {
    const before = sa.get(id);
    const after = sb.get(id);
    if (before && after && canonicalJson(before.spec) === canonicalJson(after.spec)) continue;
    out.push({
      object_id: id,
      label: (after ?? before)!.label,
      change: !before ? 'added_spec' : !after ? 'removed_spec' : 'changed',
      family_before: before?.spec.family ?? null,
      family_after: after?.spec.family ?? null,
      family_version_before: before?.spec.family_version ?? null,
      family_version_after: after?.spec.family_version ?? null,
      spec_hash_before: null,
      spec_hash_after: null,
      rows: diffPartSpecs(before?.spec, after?.spec),
    });
  }
  return out;
}

/** AHS-P05.8: one piece's size, width by depth by height, in whole millimetres. */
export interface PieceSize {
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

/**
 * AHS-P05.8: one furniture piece that differs between two plans. `changes` lists what moved, in
 * a fixed order; sizes are whole mm (the plan's own numbers, rounded). Rooms and modelled parts
 * stay in `comparePlans` and `comparePlanParts`; this adds the pieces themselves.
 */
export interface PlanPieceChange {
  object_id: string;
  label: string;
  change: 'added' | 'removed' | 'changed';
  /** For `changed`: which of size, place, turn, height above the floor, lock, parts changed. */
  changes: ('size' | 'place' | 'turn' | 'elevation' | 'lock' | 'parts')[];
  size_before: PieceSize | null;
  size_after: PieceSize | null;
  /** Whole mm the piece's centre moved on plan (0 when it did not). */
  moved_mm: number;
  rotation_before_deg: number | null;
  rotation_after_deg: number | null;
}

const pieceSize = (f: PlanScene['furniture'][number]): PieceSize => ({
  width_mm: Math.round(f.size.width_mm),
  depth_mm: Math.round(f.size.depth_mm),
  height_mm: Math.round(f.size.height_mm),
});

/**
 * AHS-P05.8: the furniture pieces that differ between two plans, matched by id, sorted by id. A
 * difference under 1 mm (or 0.5 degree) is not a change. Pure: no clock, no randomness.
 */
export function comparePlanPieces(a: PlanScene, b: PlanScene): PlanPieceChange[] {
  const fa = new Map(a.furniture.map((f) => [f.id, f]));
  const fb = new Map(b.furniture.map((f) => [f.id, f]));
  const out: PlanPieceChange[] = [];
  for (const id of [...new Set([...fa.keys(), ...fb.keys()])].sort()) {
    const before = fa.get(id);
    const after = fb.get(id);
    const label = (after ?? before)!.item.label;
    if (!before || !after) {
      const only = (after ?? before)!;
      out.push({
        object_id: id,
        label,
        change: after ? 'added' : 'removed',
        changes: [],
        size_before: before ? pieceSize(before) : null,
        size_after: after ? pieceSize(after) : null,
        moved_mm: 0,
        rotation_before_deg: before ? only.rotation_deg : null,
        rotation_after_deg: after ? only.rotation_deg : null,
      });
      continue;
    }
    const sb = pieceSize(before);
    const sa = pieceSize(after);
    const moved = Math.round(Math.hypot(after.x_mm - before.x_mm, after.y_mm - before.y_mm));
    const changes: PlanPieceChange['changes'] = [];
    if (sb.width_mm !== sa.width_mm || sb.depth_mm !== sa.depth_mm || sb.height_mm !== sa.height_mm)
      changes.push('size');
    if (moved >= 1) changes.push('place');
    if (Math.abs(after.rotation_deg - before.rotation_deg) >= 0.5) changes.push('turn');
    if (Math.round(after.elevation_mm) !== Math.round(before.elevation_mm))
      changes.push('elevation');
    if (after.locked !== before.locked) changes.push('lock');
    if (canonicalJson(before.part_spec ?? null) !== canonicalJson(after.part_spec ?? null))
      changes.push('parts');
    if (!changes.length) continue;
    out.push({
      object_id: id,
      label,
      change: 'changed',
      changes,
      size_before: sb,
      size_after: sa,
      moved_mm: moved,
      rotation_before_deg: before.rotation_deg,
      rotation_after_deg: after.rotation_deg,
    });
  }
  return out;
}

/**
 * AHS-P03.6: the comparison with each listed piece's spec hashes (`specHash`, doc 19 section 8)
 * filled from the two plans, so a picture made from an older spec can be found stale (AHS-P07).
 */
export async function withPartSpecHashes(
  c: PlanComparison,
  a: PlanScene,
  b: PlanScene,
): Promise<PlanComparison> {
  if (!c.parts?.length) return c;
  const hash = (s: PlanScene, id: string) => {
    const spec = s.furniture.find((f) => f.id === id)?.part_spec;
    return spec ? specHash(spec) : Promise.resolve(null);
  };
  const parts = await Promise.all(
    c.parts.map(async (p) => ({
      ...p,
      spec_hash_before: await hash(a, p.object_id),
      spec_hash_after: await hash(b, p.object_id),
    })),
  );
  return { ...c, parts };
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
  const hasSpecs = a.furniture.some((f) => f.part_spec) || b.furniture.some((f) => f.part_spec);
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
    // AHS-P03.6: absent when neither plan models a piece, so older outputs are byte-identical.
    ...(hasSpecs ? { parts: comparePlanParts(a, b) } : {}),
  };
}
