import type {
  Facing,
  PlanDimension,
  PlanOpening,
  PlanRoom,
  PlanRoomFinishes,
  PlanScene,
  PlanSource,
  PlanUnderlay,
  PlanWall,
  RoomType,
  WallKind,
} from '@tatva/contracts';
import { VastuRuleId } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, interiorPoint, projectOnWall, SNAP_TOLERANCE_MM, wallGeoms } from './analyse';
import { applyColumnCommand, type ColumnCommand } from './columns';
import { type AnnotateCommand, applyAnnotateCommand, carryAttachedNotes } from './dimensions';
import { PlanCommandError } from './errors';
import { roomFinishProblems } from './finish-schedule';
import { applyFurnitureCommand, type FurnitureCommand } from './furniture/commands';
import { applyPartCommand, type PartCommand } from './parts/commands';
import { WALL_TYPES } from './india';
import { applyLayerCommand, assertUnlocked, type LayerCommand } from './layers';
import { applyLevelCommand, type LevelCommand } from './levels';
import { applySiteCommand, type SiteCommand } from './site';
import { applyStairCommand, type StairCommand } from './stairs';
import { applyVoidCommand, type VoidCommand } from './voids';
import { applySectionLineCommand, type SectionLineCommand } from './section-lines';
import { applyCabinetRunsCommand, type CabinetRunsCommand } from './cabinet-runs';
import { applyPanelDesignsCommand, type PanelDesignsCommand } from './panel-designs';
import { applyCeilingFeatureCommand, type CeilingFeatureCommand } from './ceiling';
import {
  duplicateElements,
  moveElements,
  moveRoom,
  rotateElements,
  type ManipulateCommand,
} from './manipulate';
import {
  moveRoomEdge,
  moveRoomSideByCompass,
  offsetRoom,
  type PolygonCommand,
  setWallAngle,
} from './polygon';
import {
  EXTERIOR_WALL_MM,
  INTERIOR_WALL_MM,
  isTracedOnUnderlay,
  isUnscaled,
  levelView,
  nextPlanId,
  planIds,
  planLength,
  planLevel,
  provenance,
  UNSCALED_CHECKED_NOTE,
  UNSCALED_TRACED_NOTE,
  wallLevelId,
} from './model';

/**
 * Every plan edit is a command (the room designer's pattern, `../commands.ts`): a plain object a
 * pure function applies. The editor, the assistant grammar, the generator and the API all change a
 * plan this way, and undo is the previous plan. Commands never invent sizes: they come from the
 * person, the brief or the defaults named in `model.ts`.
 *
 * DS-006 (plan-2): commands that create nodes or rooms, and the underlay commands, take an
 * optional `level_id` (default: the lowest level). Commands spread the plan, so parts no command
 * edits yet (furniture, annotations and the rest) are kept as they are. A command that removes a
 * node, wall, opening or room leaves a valid plan: a dimension anchored to a removed node keeps
 * the node's last position as a point, and an annotation pointing at a removed element points at
 * nothing. Nothing else is changed silently.
 */
export type PlanCommand =
  | {
      type: 'add_wall';
      a: Point;
      b: Point;
      thickness_mm?: number;
      kind?: PlanWall['kind'];
      source?: PlanSource;
      confidence?: number | null;
      /** Snap new ends to existing nodes within this distance (default 1 mm). */
      snap_mm?: number;
      level_id?: string;
    }
  | { type: 'move_node'; id: string; x_mm: number; y_mm: number }
  | { type: 'move_wall'; id: string; dx_mm: number; dy_mm: number }
  | { type: 'set_wall_length'; id: string; length_mm: number; keep: 'a' | 'b'; source: PlanSource }
  | { type: 'set_wall'; id: string; thickness_mm?: number; kind?: PlanWall['kind'] }
  | { type: 'set_wall_source'; ids: string[]; source: PlanSource }
  | { type: 'remove_wall'; id: string }
  | { type: 'split_wall'; id: string; at_mm: number }
  | {
      type: 'add_opening';
      opening: Omit<PlanOpening, 'id' | 'provenance'> & { id?: string; source?: PlanSource };
    }
  | {
      type: 'update_opening';
      id: string;
      patch: Partial<Omit<PlanOpening, 'id' | 'wall_id' | 'provenance'>>;
    }
  | { type: 'remove_opening'; id: string }
  | {
      type: 'add_room';
      name: string;
      room_type: RoomType;
      x_mm: number;
      y_mm: number;
      id?: string;
      level_id?: string;
    }
  | {
      type: 'add_rect_room';
      x_mm: number;
      y_mm: number;
      w_mm: number;
      h_mm: number;
      name: string;
      room_type: RoomType;
      source?: PlanSource;
      level_id?: string;
    }
  | {
      type: 'update_room';
      id: string;
      name?: string;
      room_type?: RoomType;
      /** BF-071 (D-BF-0715): this room's own finishes (each overrides the plan `style`); a key
       * left out keeps its value. */
      finishes?: Partial<PlanRoomFinishes>;
      /** G-22: this room's own ceiling height in millimetres (2,100 to 6,000, the `PlanRoom`
       * bounds); null clears it, so the room takes the plan's clear height again. */
      ceiling_height_mm?: number | null;
      /** Scenario 2 W2.08: a finish for one wall face (`<wallId>:<piece>`); null removes it. */
      face_finishes?: Record<string, string | null>;
      /** Scenario 2 W2.08: a dado band in its own finish; null removes it. */
      dado?: { height_mm: number; finish: string } | null;
    }
  | { type: 'move_room_anchor'; id: string; x_mm: number; y_mm: number }
  | { type: 'remove_room'; id: string }
  | { type: 'swap_rooms'; a: string; b: string }
  | {
      type: 'move_room_side';
      id: string;
      side: 'north' | 'east' | 'south' | 'west';
      delta_mm: number;
    }
  | { type: 'set_plot'; width_mm: number; depth_mm: number; source: PlanSource }
  | { type: 'clear_plot' }
  | { type: 'set_facing'; facing: Facing | null }
  /**
   * BF-193 (D-BF-1935, REVIEW): Vastu on the plan's brief: switched on or off (on keeps or sets
   * the mode, default follow) and the preferences switched on. Needs a brief; one undo step.
   */
  | {
      type: 'set_vastu';
      vastu?: boolean;
      vastu_mode?: 'follow' | 'practical';
      vastu_preferences?: string[];
    }
  | { type: 'set_wall_height'; value_mm: number; source: PlanSource }
  | { type: 'set_style'; floor?: string; wall?: string }
  | { type: 'set_name'; name: string }
  | { type: 'set_underlay'; underlay: PlanUnderlay | null; level_id?: string }
  | { type: 'confirm_extracted'; ids: string[] }
  /** Set the underlay's scale (DS-002-A): multiply every position by `factor`, mark the underlay
   * calibrated, and upgrade the walls traced or checked on it to `calibrated`. Wall-finder walls
   * stay `extracted` until a person checks them. */
  | { type: 'calibrate_underlay'; factor: number; level_id?: string }
  /** DS-028: move, rotate, duplicate a selection and drag a room (`manipulate.ts`). */
  | ManipulateCommand
  /** DS-029: dimension lines and notes (`dimensions.ts`). They do not mark a plan as edited. */
  | AnnotateCommand
  /** DS-029: show, hide, lock or unlock a layer (`layers.ts`); one undo step. */
  | LayerCommand
  /** DS-013: stretch any side of a polygon room, grow or shrink it, turn a wall (`polygon.ts`). */
  | PolygonCommand
  /** DS-014: add, move, resize and turn, and remove a column (`columns.ts`). */
  | ColumnCommand
  /** DS-015: add, copy, rename, raise and delete floors (`levels.ts`). */
  | LevelCommand
  /** DS-015: stairs and their linked openings (`stairs.ts`). */
  | StairCommand
  /** DS-015: floor openings for double-height spaces and shafts (`voids.ts`). */
  | VoidCommand
  | SectionLineCommand
  | CabinetRunsCommand
  | PanelDesignsCommand
  /** Scenario 2 W2.07: coves and drops in a room's ceiling (`ceiling.ts`). */
  | CeilingFeatureCommand
  /** DS-018: the plot site, its roads, entrance, north and rule set (`site.ts`). */
  | SiteCommand
  /** BF-090: add, move, turn and remove generic furniture (`furniture/commands.ts`). */
  | FurnitureCommand
  /** AHS-P02.5: a piece's part spec, generated from family params (`parts/commands.ts`). */
  | PartCommand;

export { PlanCommandError };

const GEOMETRY_COMMANDS = new Set<PlanCommand['type']>([
  'add_wall',
  'move_node',
  'move_wall',
  'set_wall_length',
  'set_wall',
  'remove_wall',
  'split_wall',
  'add_opening',
  'update_opening',
  'remove_opening',
  'add_room',
  'add_rect_room',
  'update_room',
  'move_room_anchor',
  'remove_room',
  'swap_rooms',
  'move_room_side',
  'set_wall_source',
  'confirm_extracted',
  'calibrate_underlay',
  'move_elements',
  'rotate_elements',
  'duplicate_elements',
  'move_room',
  'move_room_edge',
  'offset_room',
  'set_wall_angle',
  'add_column',
  'move_column',
  'set_column',
  'remove_column',
  'add_level',
  'set_level_height',
  'set_level_elevation',
  'delete_level',
  'add_stair',
  'update_stair',
  'move_stair',
  'rotate_stair',
  'remove_stair',
  'add_void',
  'update_void',
  'remove_void',
]);

const r = Math.round;

/** The level a command acts on (the lowest by default); an unknown id is a command error. */
function levelIdOf(plan: PlanScene, levelId: string | undefined): string {
  try {
    return planLevel(plan, levelId).id;
  } catch {
    throw new PlanCommandError(`No level ${levelId}.`);
  }
}

function findOrAddNode(
  plan: PlanScene,
  p: Point,
  snap: number,
  levelId: string,
): [PlanScene, string] {
  const hit = plan.nodes.find(
    (n) => n.level_id === levelId && Math.hypot(n.x_mm - p.x, n.y_mm - p.y) <= snap,
  );
  if (hit) return [plan, hit.id];
  const id = nextPlanId(plan, 'n');
  return [
    { ...plan, nodes: [...plan.nodes, { id, level_id: levelId, x_mm: r(p.x), y_mm: r(p.y) }] },
    id,
  ];
}

/** Parts of a to b not already covered by a collinear wall on the level, as distance ranges
 * along a to b. */
function uncovered(plan: PlanScene, a: Point, b: Point, levelId: string): [number, number][] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const fake = {
    a,
    b,
    length_mm: len,
    dir: { x: (b.x - a.x) / len, y: (b.y - a.y) / len },
  } as Parameters<typeof projectOnWall>[0];
  const covered: [number, number][] = [];
  for (const w of wallGeoms(levelView(plan, levelId)).values()) {
    const pa = projectOnWall(fake, w.a);
    const pb = projectOnWall(fake, w.b);
    if (Math.abs(pa.off) <= SNAP_TOLERANCE_MM && Math.abs(pb.off) <= SNAP_TOLERANCE_MM) {
      covered.push([Math.min(pa.t, pb.t), Math.max(pa.t, pb.t)]);
    }
  }
  covered.sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  let cur = 0;
  for (const [lo, hi] of covered) {
    if (hi <= cur) continue;
    if (lo > cur + SNAP_TOLERANCE_MM) out.push([cur, Math.min(lo, len)]);
    cur = Math.max(cur, hi);
    if (cur >= len) break;
  }
  if (cur < len - SNAP_TOLERANCE_MM) out.push([cur, len]);
  return out.filter(([lo, hi]) => hi - lo > SNAP_TOLERANCE_MM);
}

/**
 * The thickness a wall gets when its type changes to `kind` (D-DS-111): the new type's default if
 * the wall still has its old type's default, else its own thickness.
 */
export function wallTypeThickness(
  wall: Pick<PlanWall, 'kind' | 'thickness_mm'>,
  kind: WallKind,
): number {
  if (kind === wall.kind) return wall.thickness_mm;
  return wall.thickness_mm === WALL_TYPES[wall.kind].default_mm
    ? WALL_TYPES[kind].default_mm
    : wall.thickness_mm;
}

function addWall(plan: PlanScene, c: Extract<PlanCommand, { type: 'add_wall' }>): PlanScene {
  const len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
  if (len < 100) throw new PlanCommandError('A wall must be at least 100 mm long.');
  const snap = c.snap_mm ?? 1;
  const levelId = levelIdOf(plan, c.level_id);
  let next = plan;
  const dir = { x: (c.b.x - c.a.x) / len, y: (c.b.y - c.a.y) / len };
  for (const [lo, hi] of uncovered(plan, c.a, c.b, levelId)) {
    const p = { x: c.a.x + dir.x * lo, y: c.a.y + dir.y * lo };
    const q = { x: c.a.x + dir.x * hi, y: c.a.y + dir.y * hi };
    let ida: string;
    let idb: string;
    [next, ida] = findOrAddNode(next, p, snap, levelId);
    [next, idb] = findOrAddNode(next, q, snap, levelId);
    if (ida === idb) continue;
    const kind = c.kind ?? 'interior';
    const wall: PlanWall = {
      id: nextPlanId(next, 'w'),
      a: ida,
      b: idb,
      thickness_mm:
        c.thickness_mm ??
        (kind === 'exterior'
          ? EXTERIOR_WALL_MM
          : kind === 'interior'
            ? INTERIOR_WALL_MM
            : WALL_TYPES[kind].default_mm),
      kind,
      length: provenance(c.source ?? 'user', hi - lo, {
        confidence: c.confidence ?? null,
        note: c.source === 'ai_estimate' && isUnscaled(plan, levelId) ? UNSCALED_TRACED_NOTE : null,
      }),
    };
    next = { ...next, walls: [...next.walls, wall] };
  }
  return next;
}

function dropOrphanNodes(plan: PlanScene): PlanScene {
  const used = new Set(plan.walls.flatMap((w) => [w.a, w.b]));
  return { ...plan, nodes: plan.nodes.filter((n) => used.has(n.id)) };
}

function needWall(plan: PlanScene, id: string): PlanWall {
  const w = plan.walls.find((x) => x.id === id);
  if (!w) throw new PlanCommandError(`No wall ${id}.`);
  return w;
}

function needRoom(plan: PlanScene, id: string): PlanRoom {
  const room = plan.rooms.find((x) => x.id === id);
  if (!room) throw new PlanCommandError(`No room ${id}.`);
  return room;
}

function moveNodes(plan: PlanScene, ids: Set<string>, dx: number, dy: number): PlanScene {
  return {
    ...plan,
    nodes: plan.nodes.map((n) =>
      ids.has(n.id) ? { ...n, x_mm: r(n.x_mm + dx), y_mm: r(n.y_mm + dy) } : n,
    ),
  };
}

/** Re-centre every room's anchor inside its (possibly moved) loop, so ids stay with their room.
 * Each room is read on its own level. */
export function reanchorRooms(before: PlanScene, after: PlanScene): PlanScene {
  const byLevel = new Map(
    after.levels.map((l) => [
      l.id,
      {
        a0: before.levels.some((x) => x.id === l.id) ? analysePlan(before, l.id) : null,
        a1: analysePlan(after, l.id),
      },
    ]),
  );
  const rooms = after.rooms.map((room) => {
    const pair = byLevel.get(room.level_id);
    if (!pair) return room;
    const { a0, a1 } = pair;
    const g1 = a1.rooms.find((x) => x.room.id === room.id);
    if (g1?.polygon) {
      // An anchor left on (or against) a wall moves to a clear point inside its room.
      const p = { x: room.anchor.x_mm, y: room.anchor.y_mm };
      const near = [...a1.walls.values()].some((w) => {
        const { t, off } = projectOnWall(w, p);
        return t >= 0 && t <= w.length_mm && Math.abs(off) <= w.wall.thickness_mm / 2 + 50;
      });
      if (!near) return room;
      const q = interiorPoint(g1.polygon);
      return { ...room, anchor: { x_mm: q.x, y_mm: q.y } };
    }
    const g0 = a0?.rooms.find((x) => x.room.id === room.id);
    if (!g0?.polygon) return room;
    // The loop moved away from the anchor: use the new face nearest the old centre.
    const c = interiorPoint(g0.polygon);
    let best: { d: number; p: Point } | null = null;
    for (const f of a1.faces) {
      if (a1.roomOfFace.has(f.index)) continue;
      const p = interiorPoint(f.polygon);
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (!best || d < best.d) best = { d, p };
    }
    return best && best.d < 3_000 ? { ...room, anchor: { x_mm: best.p.x, y_mm: best.p.y } } : room;
  });
  return { ...after, rooms };
}

/** Labels every closed area that has no room yet as "Room N" (type other), as drawing closes a
 * loop: a new room starts out generic until the person names it. */
export function labelNewRooms(plan: PlanScene, levelId?: string): PlanScene {
  const level = levelIdOf(plan, levelId);
  const an = analysePlan(plan, level);
  let next = plan;
  for (const f of an.faces) {
    if (an.roomOfFace.has(f.index) || f.area_mm2 < 250_000) continue;
    const p = interiorPoint(f.polygon);
    let n = next.rooms.length + 1;
    while (next.rooms.some((x) => x.name === `Room ${n}`)) n++;
    next = applyRaw(next, {
      type: 'add_room',
      name: `Room ${n}`,
      room_type: 'other',
      x_mm: p.x,
      y_mm: p.y,
      level_id: level,
    });
  }
  return next;
}

/**
 * Referential clean-up after a command (DS-006 sub-task 14): a dimension anchored to a node that
 * is gone keeps the node's last position as a point anchor, and an annotation that pointed at a
 * removed element points at nothing. Nothing else changes.
 */
export function cleanPlanReferences(before: PlanScene, after: PlanScene): PlanScene {
  if (after.dimensions.length === 0 && after.annotations.length === 0) return after;
  const nodes = new Set(after.nodes.map((n) => n.id));
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  const ids = planIds(after);
  for (const l of after.layers) ids.delete(l.id);
  let changed = false;
  const anchor = (a: PlanDimension['a']): PlanDimension['a'] => {
    if (a.type !== 'node' || nodes.has(a.node_id)) return a;
    const n = old.get(a.node_id);
    if (!n) return a;
    changed = true;
    return { type: 'point', x_mm: n.x_mm, y_mm: n.y_mm };
  };
  const dimensions = after.dimensions.map((d) => {
    const a = anchor(d.a);
    const b = anchor(d.b);
    return a === d.a && b === d.b ? d : { ...d, a, b };
  });
  const annotations = after.annotations.map((x) => {
    if (x.target_id === null || ids.has(x.target_id)) return x;
    changed = true;
    return { ...x, target_id: null };
  });
  return changed ? { ...after, dimensions, annotations } : after;
}

/** The contract's coordinate range (`coord` in `plan.ts`): plus or minus 200 m. */
const SHEET_LIMIT_MM = 200_000;

/** G-22: the room ceiling height bounds, the same as `PlanRoom.ceiling_height_mm` in the contract
 * (a saved plan outside them would not load). */
export const CEILING_MIN_MM = 2_100;
export const CEILING_MAX_MM = 6_000;

/**
 * DS-014 (DS-016 BUG-06): a command may not leave a node, room label or column outside the
 * sheet the contract accepts, or the editor would hold a plan the API refuses on save.
 */
function assertOnSheet(before: PlanScene, after: PlanScene): void {
  const off = (x: number, y: number) =>
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    Math.abs(x) > SHEET_LIMIT_MM ||
    Math.abs(y) > SHEET_LIMIT_MM;
  const bad =
    (after.nodes !== before.nodes && after.nodes.some((n) => off(n.x_mm, n.y_mm))) ||
    (after.rooms !== before.rooms && after.rooms.some((r) => off(r.anchor.x_mm, r.anchor.y_mm))) ||
    (after.columns !== before.columns && after.columns.some((k) => off(k.x_mm, k.y_mm))) ||
    // DS-015: stair corners and floor openings (a stair's opening follows its outline).
    (after.voids !== before.voids &&
      after.voids.some((v) => v.outline.some((p) => off(p.x_mm, p.y_mm))));
  if (bad) throw new PlanCommandError('That is outside the sheet.');
}

export function applyPlanCommand(plan: PlanScene, c: PlanCommand): PlanScene {
  let next = applyRaw(plan, c);
  assertOnSheet(plan, next);
  // DS-029: nothing on a locked layer changes, whatever asked (D-DS-084). `set_layer` is how a
  // layer is unlocked, so it is never refused.
  if (c.type !== 'set_layer') assertUnlocked(plan, next);
  if (c.type === 'add_wall') next = labelNewRooms(next, c.level_id);
  // DS-015: copied outer walls close an area; it is labelled as drawing would label it.
  if (c.type === 'add_level' && c.copy === 'outline') {
    const added = next.levels.find((l) => !plan.levels.some((x) => x.id === l.id));
    if (added) next = labelNewRooms(next, added.id);
  }
  if (c.type === 'split_wall') {
    const w = plan.walls.find((x) => x.id === c.id);
    next = labelNewRooms(next, (w && wallLevelId(plan, w)) ?? undefined);
  }
  next = cleanPlanReferences(plan, next);
  if (GEOMETRY_COMMANDS.has(c.type)) {
    next = reanchorRooms(plan, next);
    // DS-029: notes attached to a room, wall or opening move with it (D-DS-083).
    next = carryAttachedNotes(plan, next);
    next = { ...next, origin: { ...next.origin, edited: true } };
  }
  return next;
}

export function applyPlanCommands(plan: PlanScene, cs: readonly PlanCommand[]): PlanScene {
  return cs.reduce(applyPlanCommand, plan);
}

function applyRaw(plan: PlanScene, c: PlanCommand): PlanScene {
  switch (c.type) {
    case 'add_wall':
      return addWall(plan, c);
    case 'move_node': {
      const node = plan.nodes.find((n) => n.id === c.id);
      if (!node) throw new PlanCommandError(`No node ${c.id}.`);
      const unscaled = isUnscaled(plan, node.level_id);
      const touched = new Set(
        plan.walls.filter((w) => w.a === c.id || w.b === c.id).map((w) => w.id),
      );
      return {
        ...plan,
        nodes: plan.nodes.map((n) =>
          n.id === c.id ? { ...n, x_mm: r(c.x_mm), y_mm: r(c.y_mm) } : n,
        ),
        walls: plan.walls.map((w) =>
          touched.has(w.id) && unscaled
            ? {
                ...w,
                length: provenance('ai_estimate', w.length.uncertainty_mm * 10 || 1_000, {
                  note: UNSCALED_TRACED_NOTE,
                }),
              }
            : touched.has(w.id) && w.length.source !== 'user'
              ? { ...w, length: provenance('user', w.length.uncertainty_mm * 20 || 1_000) }
              : w,
        ),
      };
    }
    case 'move_wall': {
      const w = needWall(plan, c.id);
      return moveNodes(plan, new Set([w.a, w.b]), c.dx_mm, c.dy_mm);
    }
    case 'set_wall_length': {
      const w = needWall(plan, c.id);
      if (c.length_mm < 100) throw new PlanCommandError('A wall must be at least 100 mm long.');
      const g = wallGeoms(plan).get(w.id)!;
      const fixed = c.keep === 'a' ? g.a : g.b;
      const sign = c.keep === 'a' ? 1 : -1;
      const p = {
        x: fixed.x + sign * g.dir.x * c.length_mm,
        y: fixed.y + sign * g.dir.y * c.length_mm,
      };
      const moveId = c.keep === 'a' ? w.b : w.a;
      const moved = {
        ...plan,
        nodes: plan.nodes.map((n) => (n.id === moveId ? { ...n, x_mm: r(p.x), y_mm: r(p.y) } : n)),
      };
      return {
        ...moved,
        walls: moved.walls.map((x) =>
          x.id === w.id ? { ...x, length: provenance(c.source, c.length_mm) } : x,
        ),
      };
    }
    case 'set_wall': {
      const old = needWall(plan, c.id);
      if (c.thickness_mm !== undefined && (c.thickness_mm < 50 || c.thickness_mm > 1000)) {
        throw new PlanCommandError('Wall thickness must be 50 to 1,000 mm.');
      }
      // DS-014 (D-DS-111): a new type brings its default thickness only when the wall still has
      // the old type's default; a thickness the person set is kept (the inspector says so).
      const thickness =
        c.thickness_mm !== undefined
          ? r(c.thickness_mm)
          : wallTypeThickness(old, c.kind ?? old.kind);
      return {
        ...plan,
        walls: plan.walls.map((w) =>
          w.id === c.id
            ? {
                ...w,
                thickness_mm: thickness,
                ...(c.kind ? { kind: c.kind } : {}),
              }
            : w,
        ),
      };
    }
    case 'set_wall_source': {
      if (c.source === 'site_verified')
        throw new PlanCommandError('Site verification needs a named review.');
      const ids = new Set(c.ids);
      const g = wallGeoms(plan);
      return {
        ...plan,
        walls: plan.walls.map((w) =>
          ids.has(w.id)
            ? { ...w, length: provenance(c.source, g.get(w.id)?.length_mm ?? 1000) }
            : w,
        ),
      };
    }
    case 'confirm_extracted': {
      const ids = new Set(c.ids);
      const g = wallGeoms(plan);
      // DS-002-A: on an image with no scale, a checked wall is still an estimate. It becomes
      // `calibrated` when the scale is set (`calibrate_underlay`), never `user`.
      const unscaled = (w: PlanWall) => isUnscaled(plan, wallLevelId(plan, w));
      return {
        ...plan,
        walls: plan.walls.map((w) =>
          ids.has(w.id) && w.length.source === 'extracted'
            ? {
                ...w,
                length: unscaled(w)
                  ? provenance('ai_estimate', g.get(w.id)?.length_mm ?? 1000, {
                      note: UNSCALED_CHECKED_NOTE,
                    })
                  : provenance('calibrated', g.get(w.id)?.length_mm ?? 1000),
              }
            : w,
        ),
      };
    }
    case 'calibrate_underlay':
      return calibrateUnderlay(plan, c);
    case 'move_elements':
      return moveElements(plan, c);
    case 'rotate_elements':
      return rotateElements(plan, c);
    case 'duplicate_elements':
      return duplicateElements(plan, c);
    case 'move_room':
      return moveRoom(plan, c);
    case 'remove_wall': {
      needWall(plan, c.id);
      // Scenario 2 W2.08: the wall's face finishes go in the same command.
      const rooms = plan.rooms.map((room) => {
        if (!room.face_finishes) return room;
        const kept = Object.fromEntries(
          Object.entries(room.face_finishes).filter(([face]) => face.split(':')[0] !== c.id),
        );
        const rest = { ...room };
        delete rest.face_finishes;
        return Object.keys(kept).length ? { ...rest, face_finishes: kept } : rest;
      });
      return dropOrphanNodes({
        ...plan,
        rooms,
        walls: plan.walls.filter((w) => w.id !== c.id),
        openings: plan.openings.filter((o) => o.wall_id !== c.id),
      });
    }
    case 'split_wall': {
      const w = needWall(plan, c.id);
      const g = wallGeoms(plan).get(w.id)!;
      if (c.at_mm < 100 || c.at_mm > g.length_mm - 100)
        throw new PlanCommandError('Split at least 100 mm from each end.');
      const p = { x: g.a.x + g.dir.x * c.at_mm, y: g.a.y + g.dir.y * c.at_mm };
      const nid = nextPlanId(plan, 'n');
      const level_id = wallLevelId(plan, w) ?? levelIdOf(plan, undefined);
      const with1 = {
        ...plan,
        nodes: [...plan.nodes, { id: nid, level_id, x_mm: r(p.x), y_mm: r(p.y) }],
      };
      const w2id = nextPlanId(with1, 'w');
      const first: PlanWall = { ...w, b: nid };
      const second: PlanWall = { ...w, id: w2id, a: nid };
      return {
        ...with1,
        walls: [...with1.walls.filter((x) => x.id !== w.id), first, second],
        openings: plan.openings.map((o) =>
          o.wall_id === w.id && o.offset_mm > c.at_mm
            ? { ...o, wall_id: w2id, offset_mm: r(o.offset_mm - c.at_mm) }
            : o,
        ),
      };
    }
    case 'add_opening': {
      needWall(plan, c.opening.wall_id);
      const { source, id, ...rest } = c.opening;
      const opening: PlanOpening = {
        ...rest,
        id: id ?? nextPlanId(plan, c.opening.kind === 'window' ? 'win' : 'door'),
        offset_mm: r(rest.offset_mm),
        provenance: provenance(source ?? 'user', rest.width_mm),
      };
      return { ...plan, openings: [...plan.openings, opening] };
    }
    case 'update_opening': {
      if (!plan.openings.some((o) => o.id === c.id))
        throw new PlanCommandError(`No opening ${c.id}.`);
      return {
        ...plan,
        openings: plan.openings.map((o) => (o.id === c.id ? { ...o, ...c.patch } : o)),
      };
    }
    case 'remove_opening':
      return { ...plan, openings: plan.openings.filter((o) => o.id !== c.id) };
    case 'add_room': {
      const room: PlanRoom = {
        id: c.id ?? nextPlanId(plan, 'room'),
        level_id: levelIdOf(plan, c.level_id),
        name: c.name.trim().slice(0, 40) || 'Room',
        type: c.room_type,
        anchor: { x_mm: r(c.x_mm), y_mm: r(c.y_mm) },
        finishes: null,
      };
      return { ...plan, rooms: [...plan.rooms, room] };
    }
    case 'add_rect_room': {
      if (c.w_mm < 600 || c.h_mm < 600)
        throw new PlanCommandError('A room must be at least 600 mm each way.');
      const [x, y, w, h] = [c.x_mm, c.y_mm, c.w_mm, c.h_mm];
      const corners: Point[] = [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
      const level_id = levelIdOf(plan, c.level_id);
      let next = plan;
      for (let i = 0; i < 4; i++) {
        const a = corners[i]!;
        const b = corners[(i + 1) % 4]!;
        if (uncovered(next, a, b, level_id).length === 0) continue;
        next = addWall(next, { type: 'add_wall', a, b, source: c.source, snap_mm: 1, level_id });
      }
      return applyRaw(next, {
        type: 'add_room',
        name: c.name,
        room_type: c.room_type,
        x_mm: x + w / 2,
        y_mm: y + h / 2,
        level_id,
      });
    }
    case 'update_room': {
      needRoom(plan, c.id);
      const ceiling = c.ceiling_height_mm;
      if (ceiling !== undefined && ceiling !== null) {
        if (!Number.isFinite(ceiling) || ceiling < CEILING_MIN_MM || ceiling > CEILING_MAX_MM)
          throw new PlanCommandError(
            `A ceiling height must be from ${CEILING_MIN_MM.toLocaleString('en-IN')} mm to ${CEILING_MAX_MM.toLocaleString('en-IN')} mm.`,
          );
      }
      const withFaces = (x: PlanRoom): PlanRoom => {
        let out = x;
        if (c.face_finishes) {
          const next: Record<string, string> = { ...(x.face_finishes ?? {}) };
          for (const [face, id] of Object.entries(c.face_finishes)) {
            const wallId = face.split(':')[0]!;
            if (
              !/^[a-z0-9_-]{1,40}:\d{1,2}$/.test(face) ||
              !plan.walls.some((w) => w.id === wallId)
            )
              throw new PlanCommandError(`No wall face ${face}.`);
            if (id === null) delete next[face];
            else next[face] = id;
          }
          const rest = { ...out };
          delete rest.face_finishes;
          out = Object.keys(next).length ? { ...rest, face_finishes: next } : rest;
        }
        if (c.dado !== undefined) {
          const rest = { ...out };
          delete rest.dado;
          out =
            c.dado === null
              ? rest
              : {
                  ...rest,
                  dado: { height_mm: Math.round(c.dado.height_mm), finish: c.dado.finish },
                };
        }
        return out;
      };
      const withCeiling = (x: PlanRoom): PlanRoom => {
        if (ceiling === undefined) return x;
        if (ceiling === null) {
          const rest = { ...x };
          delete rest.ceiling_height_mm;
          return rest;
        }
        return { ...x, ceiling_height_mm: Math.round(ceiling) };
      };
      const updated: PlanScene = {
        ...plan,
        rooms: plan.rooms.map((x) =>
          x.id === c.id
            ? withFaces(
                withCeiling({
                  ...x,
                  ...(c.name !== undefined ? { name: c.name.trim().slice(0, 40) || x.name } : {}),
                  ...(c.room_type ? { type: c.room_type } : {}),
                  ...(c.finishes
                    ? {
                        finishes: {
                          floor: null,
                          wall: null,
                          ceiling: null,
                          ...x.finishes,
                          ...c.finishes,
                        },
                      }
                    : {}),
                }),
              )
            : x,
        ),
      };
      // Scenario 2 W2.08: what this command changed must suit its surface (a paint is never a
      // floor) and a dado must sit below the clear height; the scene is unchanged on a refusal.
      const changed = (field: string) =>
        (field.startsWith('finishes.') && c.finishes?.[field.slice(9) as keyof PlanRoomFinishes]) ||
        (field.startsWith('face_finishes.') && c.face_finishes?.[field.slice(14)]) ||
        (field.startsWith('dado.') && c.dado);
      const problem = roomFinishProblems(
        updated,
        updated.rooms.find((x) => x.id === c.id)!,
      ).find((p) => changed(p.field));
      if (problem) throw new PlanCommandError(problem.message);
      return updated;
    }
    case 'move_room_anchor':
      needRoom(plan, c.id);
      return {
        ...plan,
        rooms: plan.rooms.map((x) =>
          x.id === c.id ? { ...x, anchor: { x_mm: r(c.x_mm), y_mm: r(c.y_mm) } } : x,
        ),
      };
    case 'remove_room':
      needRoom(plan, c.id);
      return { ...plan, rooms: plan.rooms.filter((x) => x.id !== c.id) };
    case 'swap_rooms': {
      const a = needRoom(plan, c.a);
      const b = needRoom(plan, c.b);
      return {
        ...plan,
        rooms: plan.rooms.map((x) =>
          x.id === a.id
            ? { ...x, name: b.name, type: b.type }
            : x.id === b.id
              ? { ...x, name: a.name, type: a.type }
              : x,
        ),
      };
    }
    case 'move_room_side':
      // DS-013: re-built on the side stretch, for rectangles at any angle.
      return moveRoomSideByCompass(plan, c);
    case 'move_room_edge':
      return moveRoomEdge(plan, c);
    case 'offset_room':
      return offsetRoom(plan, c);
    case 'set_wall_angle':
      return setWallAngle(plan, c);
    case 'set_plot':
      return {
        ...plan,
        // The plot's outline, road sides and rule set (plan-2) stay as they were.
        plot: {
          outline: null,
          road_sides: [],
          rule_set_id: null,
          ...plan.plot,
          width: planLength(c.width_mm, c.source),
          depth: planLength(c.depth_mm, c.source),
        },
      };
    case 'clear_plot':
      return { ...plan, plot: null };
    case 'set_facing':
      return { ...plan, facing: c.facing };
    case 'set_vastu': {
      if (!plan.brief) throw new PlanCommandError('This plan has no brief to hold Vastu choices.');
      const brief = { ...plan.brief };
      if (c.vastu !== undefined) brief.vastu = c.vastu;
      if (c.vastu_mode) brief.vastu_mode = c.vastu_mode;
      if (c.vastu_preferences) {
        if (
          c.vastu_preferences.length > 20 ||
          c.vastu_preferences.some((id) => !VastuRuleId.safeParse(id).success)
        )
          throw new PlanCommandError('Those Vastu preferences are not known.');
        brief.vastu_preferences = [...c.vastu_preferences];
      }
      return { ...plan, brief };
    }
    case 'set_wall_height':
      if (c.value_mm < 2_000 || c.value_mm > 6_000)
        throw new PlanCommandError('Wall height must be 2,000 to 6,000 mm.');
      return { ...plan, wall_height: planLength(c.value_mm, c.source) };
    case 'set_style':
      return {
        ...plan,
        style: { floor: c.floor ?? plan.style.floor, wall: c.wall ?? plan.style.wall },
      };
    case 'set_name':
      return { ...plan, name: c.name.trim().slice(0, 80) || plan.name };
    case 'add_dimension':
    case 'update_dimension':
    case 'remove_dimension':
    case 'add_annotation':
    case 'update_annotation':
    case 'remove_annotation':
      return applyAnnotateCommand(plan, c);
    case 'set_layer':
      return applyLayerCommand(plan, c);
    case 'add_column':
    case 'move_column':
    case 'set_column':
    case 'remove_column':
      return applyColumnCommand(plan, c);
    case 'add_level':
    case 'rename_level':
    case 'set_level_height':
    case 'set_level_elevation':
    case 'delete_level':
      return applyLevelCommand(plan, c);
    case 'add_stair':
    case 'update_stair':
    case 'move_stair':
    case 'rotate_stair':
    case 'remove_stair':
      return applyStairCommand(plan, c);
    case 'add_void':
    case 'update_void':
    case 'remove_void':
      return applyVoidCommand(plan, c);
    case 'add_section_line':
    case 'update_section_line':
    case 'remove_section_line':
      return applySectionLineCommand(plan, c);
    case 'set_cabinet_runs':
      return applyCabinetRunsCommand(plan, c);
    case 'set_panel_designs':
      return applyPanelDesignsCommand(plan, c);
    case 'add_ceiling_feature':
    case 'update_ceiling_feature':
    case 'remove_ceiling_feature':
      return applyCeilingFeatureCommand(plan, c);
    case 'set_site':
    case 'update_site_edge':
    case 'set_road_edge':
    case 'clear_road_edge':
    case 'set_entrance_edge':
    case 'set_site_edge_class':
    case 'set_north':
    case 'set_rule_set':
    case 'clear_site':
      return applySiteCommand(plan, c);
    case 'add_furniture':
    case 'move_furniture':
    case 'rotate_furniture':
    case 'resize_furniture':
    case 'remove_furniture':
    case 'set_furniture_lock':
      return applyFurnitureCommand(plan, c);
    case 'set_part_spec':
    case 'edit_part_params':
    case 'set_part_finish':
    case 'clear_part_spec':
    case 'set_part_dimension':
      return applyPartCommand(plan, c);
    case 'set_underlay': {
      const id = levelIdOf(plan, c.level_id);
      return {
        ...plan,
        levels: plan.levels.map((l) => (l.id === id ? { ...l, underlay: c.underlay } : l)),
      };
    }
  }
}

/**
 * Set a level's underlay scale (DS-002-A, per level since DS-006): every position on that level
 * is multiplied by `factor` (nodes, opening offsets on its walls, room anchors, and the plan-2
 * parts placed on it), the underlay is marked calibrated, and the walls traced or checked on it
 * become `calibrated`. Sizes (furniture, columns) are not scaled: they are not traced.
 */
function calibrateUnderlay(
  plan: PlanScene,
  c: Extract<PlanCommand, { type: 'calibrate_underlay' }>,
): PlanScene {
  const levelId = levelIdOf(plan, c.level_id);
  const level = plan.levels.find((l) => l.id === levelId)!;
  const u = level.underlay;
  if (!u) throw new PlanCommandError('Add a plan image before setting its scale.');
  const k = c.factor;
  if (!Number.isFinite(k) || k <= 0) throw new PlanCommandError('The scale must be above zero.');
  const on = (id: string) => id === levelId;
  const view = levelView(plan, levelId);
  const nodeIds = new Set(view.nodes.map((n) => n.id));
  const wallIds = new Set(view.walls.map((w) => w.id));
  const pt = <T extends { x_mm: number; y_mm: number }>(p: T): T => ({
    ...p,
    x_mm: r(p.x_mm * k),
    y_mm: r(p.y_mm * k),
  });
  const scaled: PlanScene = {
    ...plan,
    levels: plan.levels.map((l) =>
      on(l.id) ? { ...l, underlay: { ...u, mm_per_px: u.mm_per_px * k, calibrated: true } } : l,
    ),
    nodes: plan.nodes.map((n) => (nodeIds.has(n.id) ? pt(n) : n)),
    openings: plan.openings.map((o) =>
      wallIds.has(o.wall_id) ? { ...o, offset_mm: r(o.offset_mm * k) } : o,
    ),
    rooms: plan.rooms.map((x) => (on(x.level_id) ? { ...x, anchor: pt(x.anchor) } : x)),
    columns: plan.columns.map((x) => (on(x.level_id) ? pt(x) : x)),
    stairs: plan.stairs.map((x) => (on(x.from_level_id) ? pt(x) : x)),
    voids: plan.voids.map((x) => (on(x.level_id) ? { ...x, outline: x.outline.map(pt) } : x)),
    furniture: plan.furniture.map((x) => (on(x.level_id) ? pt(x) : x)),
    annotations: plan.annotations.map((x) => (on(x.level_id) ? { ...x, at: pt(x.at) } : x)),
    dimensions: plan.dimensions.map((x) =>
      on(x.level_id)
        ? {
            ...x,
            a: x.a.type === 'point' ? pt(x.a) : x.a,
            b: x.b.type === 'point' ? pt(x.b) : x.b,
          }
        : x,
    ),
  };
  const g = wallGeoms(scaled);
  return {
    ...scaled,
    walls: scaled.walls.map((w) =>
      wallIds.has(w.id) && isTracedOnUnderlay(w.length)
        ? { ...w, length: provenance('calibrated', g.get(w.id)?.length_mm ?? 1000) }
        : w,
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// History (the room designer's `startHistory` pattern).

export interface PlanHistory {
  past: PlanScene[];
  present: PlanScene;
  future: PlanScene[];
}

export const PLAN_HISTORY_LIMIT = 100;

export function startPlanHistory(plan: PlanScene): PlanHistory {
  return { past: [], present: plan, future: [] };
}

export function pushPlan(h: PlanHistory, next: PlanScene): PlanHistory {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-PLAN_HISTORY_LIMIT), present: next, future: [] };
}

export function runPlan(h: PlanHistory, cs: PlanCommand | readonly PlanCommand[]): PlanHistory {
  const list = Array.isArray(cs) ? cs : [cs as PlanCommand];
  return pushPlan(h, applyPlanCommands(h.present, list));
}

/**
 * Applies commands into the current history step instead of a new one (DS-028): a held arrow key
 * nudges many times but undoes in one step. With no step yet, it starts one.
 */
export function amendPlan(h: PlanHistory, cs: PlanCommand | readonly PlanCommand[]): PlanHistory {
  if (!h.past.length) return runPlan(h, cs);
  const list = Array.isArray(cs) ? cs : [cs as PlanCommand];
  const next = applyPlanCommands(h.present, list);
  return next === h.present ? h : { ...h, present: next, future: [] };
}

export function undoPlan(h: PlanHistory): PlanHistory {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redoPlan(h: PlanHistory): PlanHistory {
  const [next, ...rest] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}
