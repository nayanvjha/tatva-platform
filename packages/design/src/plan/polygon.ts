import type { PlanScene, PlanWall } from '@tatva/contracts';
import type { Point } from '../geometry';
import {
  analysePlan,
  type PlanAnalysis,
  SNAP_TOLERANCE_MM,
  simplify,
  type WallGeom,
  wallGeoms,
} from './analyse';
import { PlanCommandError } from './errors';
import { isUnscaled, levelView, UNSCALED_TRACED_NOTE } from './model';
import {
  along,
  compareIds,
  distanceToLine,
  lineIntersection,
  PARALLEL_TOLERANCE_DEG,
  polygonArea,
  polygonMinWidth,
  selfIntersects,
} from './robust';

/**
 * Polygon room editing (DS-013): stretch any side of a closed room, grow or shrink every side at
 * once, and turn a wall to an angle. Rooms are derived from walls (D-PS-04), so each command
 * moves wall nodes and the room follows.
 *
 * Angle convention (D-DS-105): degrees anticlockwise on screen from the plan's +x axis (east on
 * the sheet). The plan's y axis points down the screen (south), so a wall at 30 degrees rises to
 * the right. A wall's angle is the direction from its node a to its node b.
 */
export type PolygonCommand =
  /** Move the room side lying on `wall_id` along its outward normal; positive grows the room. */
  | { type: 'move_room_edge'; id: string; wall_id: string; delta_mm: number }
  /** Move every side of the room by `delta_mm` in one step; positive grows the room. */
  | { type: 'offset_room'; id: string; delta_mm: number }
  /** Turn a wall about its kept node to `degrees` (D-DS-105), keeping its length. */
  | { type: 'set_wall_angle'; id: string; degrees: number; keep: 'a' | 'b' };

/** The least room width a stretch may leave, and the least wall length (PS-1's minimums). */
const MIN_ROOM_MM = 600;
const MIN_WALL_MM = 100;
const r = Math.round;

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
] as const;
export type Compass = (typeof COMPASS)[number];

/** One side of a closed room: a straight run of its outline between two corners. */
export interface RoomSide {
  /** 1-based, in outline order (the numbering the inspector shows and refusals use). */
  index: number;
  a: Point;
  b: Point;
  length_mm: number;
  /** A wall lying on this side (the one under its middle when there is one). */
  wall_id: string;
  /** Unit normal pointing out of the room. */
  normal: Point;
  /** The compass point the side faces, with north up the sheet. */
  facing: Compass;
  /** Angle of the side's line (D-DS-105), 0 to 180. */
  angle_deg: number;
}

/** Degrees (D-DS-105) of a direction, 0 to 360. */
export function directionDeg(d: Point): number {
  const a = (Math.atan2(-d.y, d.x) * 180) / Math.PI;
  return a < 0 ? a + 360 : a;
}

/** A wall's angle (D-DS-105): from node a to node b, anticlockwise on screen from +x, 0 to 360. */
export function wallAngleDeg(w: Pick<WallGeom, 'dir'>): number {
  return directionDeg(w.dir);
}

function facingOf(n: Point): Compass {
  // Bearing clockwise from north (up the sheet, minus y).
  const bearing = (Math.atan2(n.x, -n.y) * 180) / Math.PI;
  const i = Math.round((bearing < 0 ? bearing + 360 : bearing) / 45) % 8;
  return COMPASS[i]!;
}

/** Whether a wall lies along the side a-b and shares more than the tolerance with it. */
function onSide(w: WallGeom, a: Point, b: Point): boolean {
  if (
    distanceToLine(w.a, a, b) > SNAP_TOLERANCE_MM ||
    distanceToLine(w.b, a, b) > SNAP_TOLERANCE_MM
  )
    return false;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const s0 = Math.min(along(w.a, a, b), along(w.b, a, b));
  const s1 = Math.max(along(w.a, a, b), along(w.b, a, b));
  return s1 > SNAP_TOLERANCE_MM && s0 < len - SNAP_TOLERANCE_MM;
}

/**
 * The sides of a closed room, in outline order, each with a wall on it (DS-013). Empty for a
 * room that is not closed. Collinear corners (T-junctions) are not sides of their own.
 */
export function roomSides(analysis: PlanAnalysis, roomId: string): RoomSide[] {
  const g = analysis.rooms.find((x) => x.room.id === roomId);
  if (!g?.polygon) return [];
  const corners = simplify(g.polygon);
  if (corners.length < 3) return [];
  const sign = polygonArea(corners) > 0 ? 1 : -1;
  const walls = [...analysis.walls.values()].sort((p, q) => compareIds(p.wall.id, q.wall.id));
  const out: RoomSide[] = [];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // Inside is on the left of each side (in maths axes) when the shoelace area is positive.
    const normal = sign > 0 ? { x: d.y, y: -d.x } : { x: -d.y, y: d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const on = walls.filter((w) => onSide(w, a, b));
    const under =
      on.find((w) => {
        const t = along(mid, w.a, w.b);
        return t >= -SNAP_TOLERANCE_MM && t <= w.length_mm + SNAP_TOLERANCE_MM;
      }) ?? on[0];
    out.push({
      index: i + 1,
      a,
      b,
      length_mm: len,
      wall_id: under?.wall.id ?? '',
      normal,
      facing: facingOf(normal),
      angle_deg: directionDeg(d) % 180,
    });
  });
  return out;
}

function needRoomGeom(plan: PlanScene, id: string) {
  const room = plan.rooms.find((x) => x.id === id);
  if (!room) throw new PlanCommandError(`No room ${id}.`);
  const analysis = analysePlan(plan, room.level_id);
  const g = analysis.rooms.find((x) => x.room.id === id);
  if (!g?.polygon) throw new PlanCommandError('That room is not closed by walls yet.');
  return { room, analysis, g };
}

/**
 * Moves some sides of a room along their outward normals (`deltas[i]` for side i, 0 to keep it).
 * Each corner between a moved side and its neighbour goes to where the two (moved) side lines
 * meet, so neighbouring walls keep their direction; other nodes on a moved side line, within the
 * span of the walls along it, move with the line (as PS-1's `move_room_side` did). Refuses with
 * a plain reason: a neighbour within 1 degree of parallel, a corner that is a crossing rather
 * than a wall end, a folded room, a wall under 100 mm or a room under 600 mm across.
 */
function moveSides(
  plan: PlanScene,
  levelId: string,
  sides: RoomSide[],
  deltas: number[],
  name: (i: number) => string,
): PlanScene {
  const n = sides.length;
  const moved = (i: number) => deltas[((i % n) + n) % n] !== 0;
  const line = (i: number) => {
    const s = sides[((i % n) + n) % n]!;
    const k = deltas[((i % n) + n) % n]!;
    return {
      p: { x: s.a.x + s.normal.x * k, y: s.a.y + s.normal.y * k },
      d: { x: s.b.x - s.a.x, y: s.b.y - s.a.y },
    };
  };
  // New corners: corner k is where side k - 1 ends and side k starts.
  const corners: Point[] = [];
  for (let k = 0; k < n; k++) {
    if (!moved(k - 1) && !moved(k)) {
      corners.push(sides[k]!.a);
      continue;
    }
    const l1 = line(k - 1);
    const l2 = line(k);
    const x = lineIntersection(l1.p, l1.d, l2.p, l2.d, PARALLEL_TOLERANCE_DEG);
    if (!x) {
      const who = moved(k) ? k : (k - 1 + n) % n;
      throw new PlanCommandError(
        `${name(who)} cannot move: the wall next to it runs the same way.`,
      );
    }
    corners.push(x);
  }
  // A side that now runs backwards has passed through its neighbours: the room folded.
  for (let i = 0; i < n; i++) {
    const s = sides[i]!;
    const a = corners[i]!;
    const b = corners[(i + 1) % n]!;
    if ((b.x - a.x) * (s.b.x - s.a.x) + (b.y - a.y) * (s.b.y - s.a.y) <= 0)
      throw new PlanCommandError('That would fold the room over itself.');
  }
  for (let i = 0; i < n; i++) {
    if (!moved(i)) continue;
    const a = corners[i]!;
    const b = corners[(i + 1) % n]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_WALL_MM)
      throw new PlanCommandError(`${name(i)} would be shorter than ${MIN_WALL_MM} mm.`);
  }
  const before = polygonArea(sides.map((s) => s.a));
  const after = polygonArea(corners);
  if (Math.sign(after) !== Math.sign(before) || selfIntersects(corners))
    throw new PlanCommandError('That would fold the room over itself.');
  if (polygonMinWidth(corners) < MIN_ROOM_MM)
    throw new PlanCommandError(`That would make the room under ${MIN_ROOM_MM} mm across.`);

  // Node targets: corners first, then the rest of each moved side line.
  const nodes = plan.nodes.filter((x) => x.level_id === levelId);
  const target = new Map<string, Point>();
  for (let k = 0; k < n; k++) {
    if (!moved(k - 1) && !moved(k)) continue;
    const c = sides[k]!.a;
    const at = nodes.filter((x) => Math.hypot(x.x_mm - c.x, x.y_mm - c.y) <= SNAP_TOLERANCE_MM);
    if (!at.length) {
      const who = moved(k) ? k : (k - 1 + n) % n;
      throw new PlanCommandError(
        `${name(who)} cannot move: one of its corners is where two walls cross, not a wall end.`,
      );
    }
    for (const x of at) target.set(x.id, corners[k]!);
  }
  const walls = [...wallGeoms(levelView(plan, levelId)).values()];
  for (let i = 0; i < n; i++) {
    if (!moved(i)) continue;
    const s = sides[i]!;
    const on = walls.filter((w) => onSide(w, s.a, s.b));
    if (!on.length) throw new PlanCommandError(`No wall found on ${name(i).toLowerCase()}.`);
    const ts = on.flatMap((w) => [along(w.a, s.a, s.b), along(w.b, s.a, s.b)]);
    const s0 = Math.min(...ts);
    const s1 = Math.max(...ts);
    const off = { x: s.normal.x * deltas[i]!, y: s.normal.y * deltas[i]! };
    for (const x of nodes) {
      if (target.has(x.id)) continue;
      const p = { x: x.x_mm, y: x.y_mm };
      const t = along(p, s.a, s.b);
      if (
        distanceToLine(p, s.a, s.b) <= SNAP_TOLERANCE_MM &&
        t >= s0 - SNAP_TOLERANCE_MM &&
        t <= s1 + SNAP_TOLERANCE_MM
      )
        target.set(x.id, { x: p.x + off.x, y: p.y + off.y });
    }
  }
  return applyTargets(plan, levelId, target);
}

/**
 * Moves nodes to their targets (rounded to whole millimetres) and refuses walls under 100 mm.
 * Provenance (D-DS-106): a wall whose two ends moved by the same amount only moved and keeps its
 * source; any other wall with a moved end changed length and now rests on the person's word
 * (`user`, confidence cleared), or stays an estimate on an image with no scale (DS-002-A).
 */
function applyTargets(
  plan: PlanScene,
  levelId: string,
  target: ReadonlyMap<string, Point>,
  keepSource: ReadonlySet<string> = new Set(),
): PlanScene {
  for (const p of target.values())
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      Math.abs(p.x) > 200_000 ||
      Math.abs(p.y) > 200_000
    )
      throw new PlanCommandError('That would move part of the plan off the sheet.');
  const byId = new Map(plan.nodes.map((x) => [x.id, x]));
  const shift = (id: string): Point | null => {
    const t = target.get(id);
    const n0 = byId.get(id);
    return t && n0 ? { x: t.x - n0.x_mm, y: t.y - n0.y_mm } : null;
  };
  const next: PlanScene = {
    ...plan,
    nodes: plan.nodes.map((x) => {
      const t = target.get(x.id);
      return t ? { ...x, x_mm: r(t.x), y_mm: r(t.y) } : x;
    }),
  };
  const g1 = wallGeoms(next);
  for (const w of plan.walls) {
    if (!target.has(w.a) && !target.has(w.b)) continue;
    const g = g1.get(w.id);
    if (!g || g.length_mm < MIN_WALL_MM)
      throw new PlanCommandError(`That would make a wall shorter than ${MIN_WALL_MM} mm.`);
  }
  const unscaled = isUnscaled(plan, levelId);
  const changed = (w: PlanWall) => {
    if (keepSource.has(w.id)) return false;
    const sa = shift(w.a);
    const sb = shift(w.b);
    if (!sa && !sb) return false;
    if (sa && sb && Math.abs(sa.x - sb.x) < 1e-6 && Math.abs(sa.y - sb.y) < 1e-6) return false;
    return true;
  };
  return {
    ...next,
    walls: next.walls.map((w) =>
      changed(w)
        ? {
            ...w,
            length: unscaled
              ? { ...w.length, source: 'ai_estimate', confidence: null, note: UNSCALED_TRACED_NOTE }
              : { ...w.length, source: 'user', confidence: null },
          }
        : w,
    ),
  };
}

/** `move_room_edge` (DS-013 sub-task 7). */
export function moveRoomEdge(
  plan: PlanScene,
  c: Extract<PolygonCommand, { type: 'move_room_edge' }>,
): PlanScene {
  if (!Number.isFinite(c.delta_mm)) throw new PlanCommandError('Type how far to move the side.');
  const { room, analysis } = needRoomGeom(plan, c.id);
  const sides = roomSides(analysis, room.id);
  const w = analysis.walls.get(c.wall_id);
  const i = w ? sides.findIndex((s) => onSide(w, s.a, s.b)) : -1;
  if (i < 0) throw new PlanCommandError(`That wall is not a side of ${room.name}.`);
  if (c.delta_mm === 0) return plan;
  const deltas = sides.map((_, k) => (k === i ? c.delta_mm : 0));
  return moveSides(plan, room.level_id, sides, deltas, () => 'That side');
}

/** `offset_room` (DS-013 sub-task 9). */
export function offsetRoom(
  plan: PlanScene,
  c: Extract<PolygonCommand, { type: 'offset_room' }>,
): PlanScene {
  if (!Number.isFinite(c.delta_mm)) throw new PlanCommandError('Type how far to move the sides.');
  const { room, analysis } = needRoomGeom(plan, c.id);
  if (c.delta_mm === 0) return plan;
  const sides = roomSides(analysis, room.id);
  return moveSides(
    plan,
    room.level_id,
    sides,
    sides.map(() => c.delta_mm),
    (i) => `Side ${i + 1}`,
  );
}

/**
 * PS-1's `move_room_side` on top of the side stretch (DS-013 sub-task 8): for a rectangle at any
 * angle, the compass side is the side whose outward normal is nearest that direction (north is
 * up the sheet).
 */
export function moveRoomSideByCompass(
  plan: PlanScene,
  c: { id: string; side: 'north' | 'east' | 'south' | 'west'; delta_mm: number },
): PlanScene {
  const { room, analysis, g } = needRoomGeom(plan, c.id);
  if (!g.rectangle)
    throw new PlanCommandError('Only rectangular rooms can be stretched by a side for now.');
  const want = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
  }[c.side];
  const sides = roomSides(analysis, room.id);
  let best = 0;
  sides.forEach((s, k) => {
    const d = s.normal.x * want.x + s.normal.y * want.y;
    const b = sides[best]!;
    if (d > b.normal.x * want.x + b.normal.y * want.y + 1e-9) best = k;
  });
  if (!sides[best]!.wall_id) throw new PlanCommandError('No wall found on that side.');
  if (c.delta_mm === 0) return plan;
  const deltas = sides.map((_, k) => (k === best ? c.delta_mm : 0));
  return moveSides(plan, room.level_id, sides, deltas, () => 'That side');
}

/** `set_wall_angle` (DS-013 sub-task 10). */
export function setWallAngle(
  plan: PlanScene,
  c: Extract<PolygonCommand, { type: 'set_wall_angle' }>,
): PlanScene {
  if (!Number.isFinite(c.degrees))
    throw new PlanCommandError('Type an angle in degrees, such as 30.');
  const w = plan.walls.find((x) => x.id === c.id);
  if (!w) throw new PlanCommandError(`No wall ${c.id}.`);
  const g = wallGeoms(plan).get(w.id);
  if (!g) throw new PlanCommandError('That wall has no length to turn.');
  const rad = (c.degrees * Math.PI) / 180;
  const dir = { x: Math.cos(rad), y: -Math.sin(rad) };
  const fixed = c.keep === 'a' ? g.a : g.b;
  const sign = c.keep === 'a' ? 1 : -1;
  const p = { x: fixed.x + sign * dir.x * g.length_mm, y: fixed.y + sign * dir.y * g.length_mm };
  const moveId = c.keep === 'a' ? w.b : w.a;
  const node = plan.nodes.find((x) => x.id === moveId)!;
  // The turned wall's length did not change, so its provenance stays (D-DS-106).
  return applyTargets(plan, node.level_id, new Map([[moveId, p]]), new Set([w.id]));
}
