import {
  CEILING_FEATURES_MAX,
  type PlanCeilingFeature,
  type PlanRoom,
  type PlanScene,
} from '@tatva/contracts';
import { pointInPolygon, type Point } from '../geometry';
import { analysePlan, roomGeom, type PlanAnalysis, type RoomGeom } from './analyse';
import { PlanCommandError } from './errors';
import { finishById } from './finishes';
import { nextPlanId } from './model';
import { offsetRing, ringPerimeter } from './offset';
import { roomClearHeight } from './surfaces';

/**
 * Scenario 2 W2.07: coves and drops in a room's ceiling. They live inside the room
 * (`PlanRoom.ceiling_features`), so removing a room removes them in the same command and undo brings
 * both back. Each change is one plan command. Geometry is computed from the room's inside outline
 * (`RoomGeom.inner_polygon`) every time; only the feature is stored.
 *
 * - A cove: a lowered band `offset_mm` wide round the walls, with a light trough along its inner
 *   edge. Its running length is the perimeter of the inside outline set in by `offset_mm`.
 * - A drop: a lowered panel set in `offset_mm` from the walls. Its area is the set-in outline's area.
 */
export type CeilingFeatureCommand =
  | {
      type: 'add_ceiling_feature';
      room_id: string;
      kind: PlanCeilingFeature['kind'];
      offset_mm: number;
      depth_mm: number;
      finish?: string | null;
      id?: string;
    }
  | {
      type: 'update_ceiling_feature';
      room_id: string;
      id: string;
      offset_mm?: number;
      depth_mm?: number;
      finish?: string | null;
    }
  | { type: 'remove_ceiling_feature'; room_id: string; id: string };

const r = (v: number) => Math.round(v);
const mmText = (v: number) => `${r(v).toLocaleString('en-IN')} mm`;

function signedArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The room's least inside width: the smaller side of the inside outline's bounding box. */
export function leastInsideWidth(poly: readonly Point[]): number {
  if (poly.length < 3) return 0;
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/**
 * The outline set in by `d` mm on every side, or null when nothing is left inside (the set-in ring
 * turns over, or a point falls outside the room).
 */
export function insetRing(poly: readonly Point[], d: number): Point[] | null {
  if (poly.length < 3 || d <= 0) return null;
  const a0 = signedArea(poly);
  if (Math.abs(a0) < 1) return null;
  const half = poly.map(() => d);
  for (const side of ['left', 'right'] as const) {
    const ring = offsetRing(poly, half, side);
    if (ring.length < 3) continue;
    const a = signedArea(ring);
    if (Math.sign(a) !== Math.sign(a0) || Math.abs(a) >= Math.abs(a0) || Math.abs(a) < 1) continue;
    if (!ring.every((p) => pointInPolygon(p, poly as Point[]))) continue;
    return ring;
  }
  return null;
}

export interface CeilingFeatureGeom {
  feature: PlanCeilingFeature;
  /** The set-in outline: the cove's inner edge or the drop panel's edge. */
  outline: Point[];
  /** Height of the feature's underside above the room's floor. */
  underside_mm: number;
  /** Cove: the running length of its inner edge; null for a drop. */
  cove_length_mm: number | null;
  /** Cove: the lowered band's area; drop: the panel's area. */
  area_mm2: number;
}

/** A closed room's ceiling features with their geometry; features that no longer fit are listed. */
export function ceilingFeatureGeoms(
  scene: PlanScene,
  g: RoomGeom,
): { geoms: CeilingFeatureGeom[]; misfits: PlanCeilingFeature[] } {
  const geoms: CeilingFeatureGeom[] = [];
  const misfits: PlanCeilingFeature[] = [];
  const H = roomClearHeight(scene, g.room).value_mm;
  const outer = g.inner_polygon;
  const outerArea = Math.abs(signedArea(outer));
  for (const f of g.room.ceiling_features ?? []) {
    const ring =
      g.face !== null && 2 * f.offset_mm < leastInsideWidth(outer)
        ? insetRing(outer, f.offset_mm)
        : null;
    if (!ring) {
      misfits.push(f);
      continue;
    }
    const inner = Math.abs(signedArea(ring));
    geoms.push({
      feature: f,
      outline: ring,
      underside_mm: H - f.depth_mm,
      cove_length_mm: f.kind === 'cove' ? r(ringPerimeter(ring)) : null,
      area_mm2: r(f.kind === 'cove' ? outerArea - inner : inner),
    });
  }
  return { geoms, misfits };
}

/** The highest door or passage head in a room, with the opening's id, or null. */
export function highestDoorHead(
  an: PlanAnalysis,
  roomId: string,
): { head_mm: number; opening_id: string } | null {
  let best: { head_mm: number; opening_id: string } | null = null;
  for (const o of an.openings) {
    if (o.opening.kind === 'window' || !o.sides.includes(roomId)) continue;
    const head = o.opening.sill_mm + o.opening.height_mm;
    if (!best || head > best.head_mm) best = { head_mm: head, opening_id: o.opening.id };
  }
  return best;
}

/** Why a feature cannot go in this room (AC-03, AC-04, finish), or null when it fits. */
export function ceilingFeatureProblem(
  scene: PlanScene,
  room: PlanRoom,
  f: Pick<PlanCeilingFeature, 'kind' | 'offset_mm' | 'depth_mm' | 'finish'>,
  an: PlanAnalysis = analysePlan(scene, room.level_id),
): string | null {
  const g = roomGeom(an, room.id);
  if (!g || g.face === null || g.inner_polygon.length < 3)
    return `${room.name} is not closed. Close its walls before adding a ceiling ${f.kind}.`;
  const least = leastInsideWidth(g.inner_polygon);
  if (2 * f.offset_mm >= least || !insetRing(g.inner_polygon, f.offset_mm))
    return `An offset of ${mmText(f.offset_mm)} leaves no ceiling inside the ${f.kind}. Keep it under half of ${room.name}'s least inside width (${mmText(least / 2)}).`;
  const H = roomClearHeight(scene, room).value_mm;
  const door = highestDoorHead(an, room.id);
  if (door && H - f.depth_mm <= door.head_mm)
    return `A depth of ${mmText(f.depth_mm)} brings the ceiling down to ${mmText(H - f.depth_mm)}, at or below the door head at ${mmText(door.head_mm)}. Keep the depth under ${mmText(H - door.head_mm)}.`;
  if (f.finish && !finishById(f.finish)?.surfaces.includes('ceiling'))
    return 'That finish cannot be used on a ceiling.';
  return null;
}

function needRoom(plan: PlanScene, id: string): PlanRoom {
  const room = plan.rooms.find((x) => x.id === id);
  if (!room) throw new PlanCommandError(`No room ${id}.`);
  return room;
}

const withFeatures = (plan: PlanScene, roomId: string, list: PlanCeilingFeature[]): PlanScene => ({
  ...plan,
  rooms: plan.rooms.map((x) => {
    if (x.id !== roomId) return x;
    const { ceiling_features: _old, ...rest } = x;
    return list.length ? { ...rest, ceiling_features: list } : rest;
  }),
});

export function applyCeilingFeatureCommand(plan: PlanScene, c: CeilingFeatureCommand): PlanScene {
  const room = needRoom(plan, c.room_id);
  const list = room.ceiling_features ?? [];
  switch (c.type) {
    case 'add_ceiling_feature': {
      if (list.length >= CEILING_FEATURES_MAX)
        throw new PlanCommandError(
          `A room can hold up to ${CEILING_FEATURES_MAX} ceiling coves or drops.`,
        );
      const f: PlanCeilingFeature = {
        id: c.id ?? nextPlanId(plan, c.kind),
        kind: c.kind,
        offset_mm: r(c.offset_mm),
        depth_mm: r(c.depth_mm),
        finish: c.finish ?? null,
      };
      if (plan.rooms.some((x) => (x.ceiling_features ?? []).some((y) => y.id === f.id)))
        throw new PlanCommandError(`Ceiling feature ${f.id} exists.`);
      const problem = ceilingFeatureProblem(plan, room, f);
      if (problem) throw new PlanCommandError(problem);
      return withFeatures(plan, room.id, [...list, f]);
    }
    case 'update_ceiling_feature': {
      const old = list.find((x) => x.id === c.id);
      if (!old) throw new PlanCommandError(`No ceiling feature ${c.id} in ${room.name}.`);
      const f: PlanCeilingFeature = {
        ...old,
        ...(c.offset_mm !== undefined ? { offset_mm: r(c.offset_mm) } : {}),
        ...(c.depth_mm !== undefined ? { depth_mm: r(c.depth_mm) } : {}),
        ...(c.finish !== undefined ? { finish: c.finish } : {}),
      };
      const problem = ceilingFeatureProblem(plan, room, f);
      if (problem) throw new PlanCommandError(problem);
      return withFeatures(
        plan,
        room.id,
        list.map((x) => (x.id === c.id ? f : x)),
      );
    }
    case 'remove_ceiling_feature': {
      if (!list.some((x) => x.id === c.id))
        throw new PlanCommandError(`No ceiling feature ${c.id} in ${room.name}.`);
      return withFeatures(
        plan,
        room.id,
        list.filter((x) => x.id !== c.id),
      );
    }
  }
}
