import {
  type PlanOpening,
  type PlanScene,
  type PlanWall,
  PlanLevelLimits,
  PlanLimits,
} from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import {
  analysePlan,
  interiorPoint,
  type PlanAnalysis,
  SNAP_TOLERANCE_MM,
  wallGeoms,
  isAxisRectangle,
} from './analyse';
import { PlanCommandError } from './errors';
import { isUnscaled, levelView, planIds, UNSCALED_TRACED_NOTE, wallLevelId } from './model';

/**
 * Direct manipulation commands (DS-028): move, rotate and duplicate a selection, and drag a whole
 * room. Like every plan command they are plain objects applied by pure functions, so each one is
 * one undo step and the server could replay them.
 *
 * Shared rules (D-DS-038 to D-DS-043):
 * - A wall whose two ends move together keeps its length and its provenance.
 * - A wall with one end moved (or ends moved differently) stretches; its far end stays. Its length
 *   now rests on the person's word (`user`), or stays an estimate on an image with no scale
 *   (DS-002-A), exactly as `move_room_side` does.
 * - Openings keep their offset from the wall's node a. On a stretched wall an opening the move
 *   pushed off the wall is pulled back on (50 mm clear at each end); if it can no longer fit the
 *   move is refused.
 * - A move is refused, with a plain message, if a wall would be shorter than 100 mm, a stretched
 *   wall would turn back on itself (a room inside out), two walls would newly cross, or a point
 *   would leave the sheet (200 m either way).
 * - Room anchors travel with rooms carried whole, and are re-centred in rooms that change shape.
 */
export type ManipulateCommand =
  /** Move these nodes by one delta; walls between them move, walls to other nodes stretch. */
  | { type: 'move_elements'; node_ids: string[]; dx_mm: number; dy_mm: number }
  /** Turn these nodes about `centre` (default: the middle of their bounding box, to the mm) by
   * quarter turns, clockwise on screen for positive values. Free angles wait for DS-013. */
  | {
      type: 'rotate_elements';
      node_ids: string[];
      quarter_turns: number;
      centre?: { x_mm: number; y_mm: number };
    }
  /** Copy walls (and the walls of rooms named), their nodes and openings, and the rooms whose
   * bounding walls are all copied, offset by the delta. Copies keep their provenance. */
  | { type: 'duplicate_elements'; ids: string[]; dx_mm: number; dy_mm: number }
  /** Drag a rectangular room: its side lines move, neighbours give or take, connected walls
   * stretch; a move that would bend a straight wall is refused. */
  | { type: 'move_room'; id: string; dx_mm: number; dy_mm: number };

export const MIN_WALL_MM = 100;
const SHEET_MM = 200_000;
const OPENING_CLEAR_MM = 50;
const r = Math.round;
const key = (p: Point) => `${r(p.x)},${r(p.y)}`;

function needDelta(...vs: number[]) {
  for (const v of vs)
    if (!Number.isFinite(v) || Math.abs(v) > SHEET_MM * 2)
      throw new PlanCommandError('That move is outside the sheet.');
}

function needNodes(plan: PlanScene, ids: readonly string[]) {
  if (!ids.length) throw new PlanCommandError('Select something to move first.');
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  for (const id of ids) if (!byId.has(id)) throw new PlanCommandError(`No node ${id}.`);
  return byId;
}

/** Whether two segments cross at a point inside both (touching at an end is not crossing, and
 * parallel overlaps are PL-GEO-02's job). */
export function segmentsCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = q2.x - q1.x;
  const sy = q2.y - q1.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const qx = q1.x - p1.x;
  const qy = q1.y - p1.y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  const e1 = SNAP_TOLERANCE_MM / Math.max(1, Math.hypot(rx, ry));
  const e2 = SNAP_TOLERANCE_MM / Math.max(1, Math.hypot(sx, sy));
  return t > e1 && t < 1 - e1 && u > e2 && u < 1 - e2;
}

const isAxis = (a: Point, b: Point) => Math.abs(a.x - b.x) <= 1 || Math.abs(a.y - b.y) <= 1;

/**
 * Moves nodes to new positions and applies the shared rules above. `refuseBends` refuses a move
 * that turns a straight (horizontal or vertical) wall into an angled one (room drag, D-DS-040).
 */
export function applyNodeMoves(
  plan: PlanScene,
  moves: ReadonlyMap<string, Point>,
  options: { refuseBends?: boolean } = {},
): PlanScene {
  if (moves.size === 0) return plan;
  for (const p of moves.values())
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      Math.abs(p.x) > SHEET_MM ||
      Math.abs(p.y) > SHEET_MM
    )
      throw new PlanCommandError('That would move part of the plan off the sheet.');
  const nodes = plan.nodes.map((n) => {
    const p = moves.get(n.id);
    return p ? { ...n, x_mm: r(p.x), y_mm: r(p.y) } : n;
  });
  const next = { ...plan, nodes };
  const g0 = wallGeoms(plan);
  const g1 = wallGeoms(next);
  const stretched = new Set<string>();
  const changed = new Set<string>();
  for (const w of plan.walls) {
    if (!moves.has(w.a) && !moves.has(w.b)) continue;
    const a = g0.get(w.id);
    const b = g1.get(w.id);
    if (!a) continue;
    changed.add(w.id);
    if (!b || b.length_mm < MIN_WALL_MM)
      throw new PlanCommandError(`That move would make a wall shorter than ${MIN_WALL_MM} mm.`);
    const rigid = moves.has(w.a) && moves.has(w.b) && Math.abs(b.length_mm - a.length_mm) <= 0.5;
    if (rigid) continue;
    stretched.add(w.id);
    if (a.dir.x * b.dir.x + a.dir.y * b.dir.y < 0)
      throw new PlanCommandError('That move would turn a room inside out.');
    if (options.refuseBends && isAxis(a.a, a.b) && !isAxis(b.a, b.b))
      throw new PlanCommandError(
        'That move would bend a straight wall. Drag along the shared walls, or use Stretch a side.',
      );
  }
  // Walls that newly cross a moved or stretched wall (on the same level).
  const levelOf = new Map(plan.nodes.map((n) => [n.id, n.level_id]));
  const all1 = [...g1.values()];
  for (const id of changed) {
    const w1 = g1.get(id)!;
    const lv = levelOf.get(w1.wall.a);
    const x0 = Math.min(w1.a.x, w1.b.x);
    const x1 = Math.max(w1.a.x, w1.b.x);
    const y0 = Math.min(w1.a.y, w1.b.y);
    const y1 = Math.max(w1.a.y, w1.b.y);
    for (const o of all1) {
      if (o.wall.id === id || levelOf.get(o.wall.a) !== lv) continue;
      if (Math.max(o.a.x, o.b.x) < x0 || Math.min(o.a.x, o.b.x) > x1) continue;
      if (Math.max(o.a.y, o.b.y) < y0 || Math.min(o.a.y, o.b.y) > y1) continue;
      const shared =
        o.wall.a === w1.wall.a ||
        o.wall.a === w1.wall.b ||
        o.wall.b === w1.wall.a ||
        o.wall.b === w1.wall.b;
      if (shared || !segmentsCross(w1.a, w1.b, o.a, o.b)) continue;
      const p = g0.get(id);
      const q = g0.get(o.wall.id);
      if (p && q && segmentsCross(p.a, p.b, q.a, q.b)) continue;
      throw new PlanCommandError(
        'Walls would cross. Move it less far, or move the other wall first.',
      );
    }
  }
  // Openings on stretched walls.
  const openings = plan.openings.map((o): PlanOpening => {
    if (!stretched.has(o.wall_id)) return o;
    const before = g0.get(o.wall_id)!;
    const after = g1.get(o.wall_id)!;
    const half = o.width_mm / 2;
    const lo = half + OPENING_CLEAR_MM;
    const hi = after.length_mm - half - OPENING_CLEAR_MM;
    const fittedBefore =
      o.offset_mm >= lo - 0.5 && o.offset_mm <= before.length_mm - half - OPENING_CLEAR_MM + 0.5;
    if (o.offset_mm >= lo && o.offset_mm <= hi) return o;
    if (!fittedBefore) return o;
    if (lo > hi)
      throw new PlanCommandError(
        `The ${o.kind === 'opening' ? 'opening' : o.kind} on that wall would no longer fit.`,
      );
    return { ...o, offset_mm: r(Math.min(hi, Math.max(lo, o.offset_mm))) };
  });
  const walls = plan.walls.map((w): PlanWall => {
    if (!stretched.has(w.id)) return w;
    // DS-002-A: on an image with no scale, a dragged length is still an estimate.
    return {
      ...w,
      length: isUnscaled(plan, wallLevelId(plan, w))
        ? { ...w.length, source: 'ai_estimate', confidence: null, note: UNSCALED_TRACED_NOTE }
        : { ...w.length, source: 'user', confidence: null },
    };
  });
  return { ...next, walls, openings };
}

/**
 * Room anchors after a node move: a room whose corners all moved the way `carry` moves a point
 * travels with them; a room that changed shape keeps its anchor if it is still inside, else gets
 * a point well inside its new outline. `reanchorRooms` runs afterwards as the safety net.
 */
function carryAnchors(
  before: PlanScene,
  after: PlanScene,
  moves: ReadonlyMap<string, Point>,
  carry: (p: Point) => Point,
): PlanScene {
  const levels = new Set(before.nodes.filter((n) => moves.has(n.id)).map((n) => n.level_id));
  const shift = new Map<string, Point>();
  for (const n of before.nodes) {
    const p = moves.get(n.id);
    if (p) shift.set(key({ x: n.x_mm, y: n.y_mm }), { x: r(p.x), y: r(p.y) });
  }
  const anchors = new Map<string, Point>();
  for (const levelId of levels) {
    for (const g of analysePlan(before, levelId).rooms) {
      if (!g.polygon) continue;
      let count = 0;
      let carried = true;
      const poly = g.polygon.map((v) => {
        const q = shift.get(key(v));
        if (!q) {
          carried = false;
          return v;
        }
        count++;
        const c = carry(v);
        if (Math.abs(c.x - q.x) > 1 || Math.abs(c.y - q.y) > 1) carried = false;
        return q;
      });
      if (count === 0) continue;
      const a = { x: g.room.anchor.x_mm, y: g.room.anchor.y_mm };
      if (carried) anchors.set(g.room.id, carry(a));
      else if (!pointInPolygon(a, poly)) anchors.set(g.room.id, interiorPoint(poly));
    }
  }
  if (!anchors.size) return after;
  return {
    ...after,
    rooms: after.rooms.map((x) => {
      const a = anchors.get(x.id);
      return a ? { ...x, anchor: { x_mm: r(a.x), y_mm: r(a.y) } } : x;
    }),
  };
}

export function moveElements(
  plan: PlanScene,
  c: Extract<ManipulateCommand, { type: 'move_elements' }>,
): PlanScene {
  needDelta(c.dx_mm, c.dy_mm);
  const byId = needNodes(plan, c.node_ids);
  const dx = r(c.dx_mm);
  const dy = r(c.dy_mm);
  if (dx === 0 && dy === 0) return plan;
  const moves = new Map<string, Point>();
  for (const id of c.node_ids) {
    const n = byId.get(id)!;
    moves.set(id, { x: n.x_mm + dx, y: n.y_mm + dy });
  }
  const next = applyNodeMoves(plan, moves);
  return carryAnchors(plan, next, moves, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** The middle of the nodes' bounding box, to the millimetre. */
export function nodesCentre(
  plan: PlanScene,
  ids: readonly string[],
): { x_mm: number; y_mm: number } {
  const set = new Set(ids);
  const ns = plan.nodes.filter((n) => set.has(n.id));
  if (!ns.length) return { x_mm: 0, y_mm: 0 };
  const xs = ns.map((n) => n.x_mm);
  const ys = ns.map((n) => n.y_mm);
  return {
    x_mm: r((Math.min(...xs) + Math.max(...xs)) / 2),
    y_mm: r((Math.min(...ys) + Math.max(...ys)) / 2),
  };
}

export function rotateElements(
  plan: PlanScene,
  c: Extract<ManipulateCommand, { type: 'rotate_elements' }>,
): PlanScene {
  if (!Number.isInteger(c.quarter_turns))
    throw new PlanCommandError(
      'Rotate by quarter turns for now; any angle needs angled walls (coming later).',
    );
  const byId = needNodes(plan, c.node_ids);
  const k = ((c.quarter_turns % 4) + 4) % 4;
  if (k === 0) return plan;
  const centre = c.centre ?? nodesCentre(plan, c.node_ids);
  needDelta(centre.x_mm, centre.y_mm);
  const cx = r(centre.x_mm);
  const cy = r(centre.y_mm);
  const turn = (p: Point): Point => {
    let q = p;
    for (let i = 0; i < k; i++) q = { x: cx - (q.y - cy), y: cy + (q.x - cx) };
    return q;
  };
  const moves = new Map<string, Point>();
  for (const id of c.node_ids) {
    const n = byId.get(id)!;
    moves.set(id, turn({ x: n.x_mm, y: n.y_mm }));
  }
  const next = applyNodeMoves(plan, moves);
  return carryAnchors(plan, next, moves, turn);
}

/** The walls around a room (from the analysis), or none if it is not closed. */
export function roomWallIds(analysis: PlanAnalysis, roomId: string): string[] {
  const g = analysis.rooms.find((x) => x.room.id === roomId);
  if (!g || g.face === null) return [];
  const face = analysis.faces.find((f) => f.index === g.face);
  if (!face) return [];
  return [...new Set(face.edges.map((i) => analysis.edges[i]!.wall_id))];
}

function idAllocator(plan: PlanScene) {
  const used = planIds(plan);
  const next = new Map<string, number>();
  return (prefix: string) => {
    let i = next.get(prefix) ?? 1;
    while (used.has(`${prefix}${i}`)) i++;
    used.add(`${prefix}${i}`);
    next.set(prefix, i + 1);
    return `${prefix}${i}`;
  };
}

export function duplicateElements(
  plan: PlanScene,
  c: Extract<ManipulateCommand, { type: 'duplicate_elements' }>,
): PlanScene {
  needDelta(c.dx_mm, c.dy_mm);
  const dx = r(c.dx_mm);
  const dy = r(c.dy_mm);
  const ids = new Set(c.ids);
  const wallIds = new Set(plan.walls.filter((w) => ids.has(w.id)).map((w) => w.id));
  const roomIds = plan.rooms.filter((x) => ids.has(x.id));
  const analyses = new Map<string, PlanAnalysis>();
  const analysisOf = (levelId: string) => {
    let a = analyses.get(levelId);
    if (!a) {
      a = analysePlan(plan, levelId);
      analyses.set(levelId, a);
    }
    return a;
  };
  for (const room of roomIds)
    for (const id of roomWallIds(analysisOf(room.level_id), room.id)) wallIds.add(id);
  if (!wallIds.size)
    throw new PlanCommandError(
      'Select walls or rooms to duplicate; doors and windows are copied with their walls.',
    );
  const walls = plan.walls.filter((w) => wallIds.has(w.id));
  const nodeIds = new Set(walls.flatMap((w) => [w.a, w.b]));
  const nodes = plan.nodes.filter((n) => nodeIds.has(n.id));
  const openings = plan.openings.filter((o) => wallIds.has(o.wall_id));
  // Rooms (on the levels touched) whose bounding walls are all copied.
  const levels = new Set(nodes.map((n) => n.level_id));
  const rooms = plan.rooms.filter((x) => {
    if (!levels.has(x.level_id)) return false;
    const around = roomWallIds(analysisOf(x.level_id), x.id);
    return around.length > 0 && around.every((id) => wallIds.has(id));
  });

  // Limits, per level (PlanLevelLimits) and per plan (PlanLimits).
  const add = {
    walls: walls.length,
    nodes: nodes.length,
    openings: openings.length,
    rooms: rooms.length,
  };
  const word = {
    walls: 'wall',
    nodes: 'corner',
    openings: 'door and window',
    rooms: 'room',
  } as const;
  for (const k of ['walls', 'nodes', 'openings', 'rooms'] as const) {
    if (plan[k].length + add[k] > PlanLimits[k])
      throw new PlanCommandError(
        `Duplicating would pass the ${PlanLimits[k].toLocaleString('en-IN')}-${word[k]} limit for a plan (${plan[k].length} now, ${add[k]} more).`,
      );
  }
  for (const levelId of levels) {
    const view = levelView(plan, levelId);
    const nodeLevel = new Map(nodes.map((n) => [n.id, n.level_id]));
    const here = {
      walls: walls.filter((w) => nodeLevel.get(w.a) === levelId).length,
      nodes: nodes.filter((n) => n.level_id === levelId).length,
      openings: openings.filter((o) => {
        const w = walls.find((x) => x.id === o.wall_id);
        return w ? nodeLevel.get(w.a) === levelId : false;
      }).length,
      rooms: rooms.filter((x) => x.level_id === levelId).length,
    };
    for (const k of ['walls', 'nodes', 'openings', 'rooms'] as const) {
      if (view[k].length + here[k] > PlanLevelLimits[k])
        throw new PlanCommandError(
          `Duplicating would pass the ${PlanLevelLimits[k]}-${word[k]} limit for a floor (${view[k].length} now, ${here[k]} more).`,
        );
    }
  }
  for (const n of nodes)
    if (Math.abs(n.x_mm + dx) > SHEET_MM || Math.abs(n.y_mm + dy) > SHEET_MM)
      throw new PlanCommandError('The copy would land off the sheet.');

  const id = idAllocator(plan);
  const nodeMap = new Map(nodes.map((n) => [n.id, id('n')]));
  const wallMap = new Map(walls.map((w) => [w.id, id('w')]));
  const usedNames = new Set(plan.rooms.map((x) => x.name));
  const copyName = (name: string) => {
    let base = `${name} copy`.slice(0, 40);
    let n = 2;
    while (usedNames.has(base)) base = `${name} copy ${n++}`.slice(0, 40);
    usedNames.add(base);
    return base;
  };
  return {
    ...plan,
    nodes: [
      ...plan.nodes,
      ...nodes.map((n) => ({ ...n, id: nodeMap.get(n.id)!, x_mm: n.x_mm + dx, y_mm: n.y_mm + dy })),
    ],
    walls: [
      ...plan.walls,
      ...walls.map((w) => ({
        ...w,
        id: wallMap.get(w.id)!,
        a: nodeMap.get(w.a)!,
        b: nodeMap.get(w.b)!,
      })),
    ],
    openings: [
      ...plan.openings,
      ...openings.map((o) => ({
        ...o,
        id: id(o.kind === 'window' ? 'win' : 'door'),
        wall_id: wallMap.get(o.wall_id)!,
      })),
    ],
    rooms: [
      ...plan.rooms,
      ...rooms.map((x) => ({
        ...x,
        id: id('room'),
        name: copyName(x.name),
        anchor: { x_mm: x.anchor.x_mm + dx, y_mm: x.anchor.y_mm + dy },
      })),
    ],
  };
}

/** The nodes on one side line of a rectangle, within the span of the walls on that line that
 * overlap the side (the same rule as `move_room_side`). */
function sideNodes(
  plan: PlanScene,
  levelId: string,
  box: { minX: number; maxX: number; minY: number; maxY: number },
  side: 'north' | 'east' | 'south' | 'west',
): string[] {
  const vertical = side === 'east' || side === 'west';
  const line =
    side === 'west'
      ? box.minX
      : side === 'east'
        ? box.maxX
        : side === 'north'
          ? box.minY
          : box.maxY;
  const lo = vertical ? box.minY : box.minX;
  const hi = vertical ? box.maxY : box.maxX;
  const on = (p: Point) => Math.abs((vertical ? p.x : p.y) - line) <= SNAP_TOLERANCE_MM;
  const geoms = [...wallGeoms(levelView(plan, levelId)).values()].filter((w) => {
    if (!on(w.a) || !on(w.b)) return false;
    const s0 = Math.min(vertical ? w.a.y : w.a.x, vertical ? w.b.y : w.b.x);
    const s1 = Math.max(vertical ? w.a.y : w.a.x, vertical ? w.b.y : w.b.x);
    return s1 > lo + SNAP_TOLERANCE_MM && s0 < hi - SNAP_TOLERANCE_MM;
  });
  if (!geoms.length) return [];
  const s0 = Math.min(...geoms.flatMap((w) => (vertical ? [w.a.y, w.b.y] : [w.a.x, w.b.x])));
  const s1 = Math.max(...geoms.flatMap((w) => (vertical ? [w.a.y, w.b.y] : [w.a.x, w.b.x])));
  return plan.nodes
    .filter((n) => {
      if (n.level_id !== levelId) return false;
      const along = vertical ? n.y_mm : n.x_mm;
      return (
        on({ x: n.x_mm, y: n.y_mm }) &&
        along >= s0 - SNAP_TOLERANCE_MM &&
        along <= s1 + SNAP_TOLERANCE_MM
      );
    })
    .map((n) => n.id);
}

/**
 * The nodes a room drag carries, by axis: `x` moves with a sideways drag (the left and right side
 * lines), `y` with an up-down drag (the top and bottom side lines). Throws the plain refusal if
 * the room cannot be dragged (open, or not a rectangle along the plan axes).
 */
export function roomDragNodes(
  plan: PlanScene,
  roomId: string,
  analysis?: PlanAnalysis,
): { x: string[]; y: string[]; levelId: string } {
  const room = plan.rooms.find((x) => x.id === roomId);
  if (!room) throw new PlanCommandError(`No room ${roomId}.`);
  const an = analysis ?? analysePlan(plan, room.level_id);
  const g = an.rooms.find((x) => x.room.id === roomId);
  if (!g?.polygon) throw new PlanCommandError('That room is not closed by walls yet.');
  // DS-013: rectangles at any angle exist now; the drag still moves side lines along the axes.
  if (!isAxisRectangle(g)) throw new PlanCommandError('Drag works for rectangular rooms for now.');
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  const box = {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
  const lv = room.level_id;
  return {
    levelId: lv,
    x: [...new Set([...sideNodes(plan, lv, box, 'west'), ...sideNodes(plan, lv, box, 'east')])],
    y: [...new Set([...sideNodes(plan, lv, box, 'north'), ...sideNodes(plan, lv, box, 'south')])],
  };
}

export function moveRoom(
  plan: PlanScene,
  c: Extract<ManipulateCommand, { type: 'move_room' }>,
): PlanScene {
  needDelta(c.dx_mm, c.dy_mm);
  const dx = r(c.dx_mm);
  const dy = r(c.dy_mm);
  const { x, y } = roomDragNodes(plan, c.id);
  if (dx === 0 && dy === 0) return plan;
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const moves = new Map<string, Point>();
  const shift = (id: string, ddx: number, ddy: number) => {
    const n = byId.get(id)!;
    const p = moves.get(id) ?? { x: n.x_mm, y: n.y_mm };
    moves.set(id, { x: p.x + ddx, y: p.y + ddy });
  };
  if (dx) for (const id of x) shift(id, dx, 0);
  if (dy) for (const id of y) shift(id, 0, dy);
  const next = applyNodeMoves(plan, moves, { refuseBends: true });
  return carryAnchors(plan, next, moves, (p) => ({ x: p.x + dx, y: p.y + dy }));
}
