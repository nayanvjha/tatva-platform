import type {
  Lock,
  PlanDirection,
  PlanFinding,
  PlanRoom,
  PlanScene,
  PlanStatedLength,
  PlanToolCall,
  PlanZone,
  RoomRef,
  RoomType,
} from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, interiorPoint, type PlanAnalysis, projectOnWall, simplify } from './analyse';
import { isQuoteOf, numbersIn } from './brief-draft';
import { applyPlanCommands, type PlanCommand } from './commands';
import { feetInches, metres, type SimpleUnits, simpleUnits } from './display-units';
import { PlanCommandError } from './errors';
import { engineFindings, isHardFinding } from './hard-checks';
import {
  isCarPorchRoom,
  PARKING_ROOM_NAME,
  parkingSizeWords,
  PLAN_MATERIALS,
  type PlanRoomKey,
  planCityId,
  porchCellSize,
  ROOM_TABLE,
  roomMinimumFor,
} from './india';
import { openingIdsIn, placeDoorBetween } from './language';
import { checkLocks, plotLockBreaches, theRoom } from './locks';
import { EXTERIOR_WALL_MM, INTERIOR_WALL_MM, planLevel } from './model';
import { parkingFit } from './parking-fit';
import { type RefOption, resolveRoomRef, ROOM_TYPE_WORDS, roomPosition, roomZone } from './refs';
import { classifyEdges } from './site';
import { siteScreening } from './site-checks';
import {
  type PlanToolNumber,
  type PlanToolRefusal,
  quoteStatesLength,
  statedLengthMm,
} from './tools';
import { compassZone, validatePlan } from './validate';

/**
 * BF-071 room tools (D-BF-0710, D-BF-0714, D-BF-0715, D-BF-0716; REVIEW). Each of the eight
 * tools a beginner needs to change a design in words turns into a list of EXISTING engine
 * commands (`add_wall`, `split_wall`, `remove_wall`, `add_room`, `remove_room`, `swap_rooms`,
 * `move_room_side`, `add_opening`, `remove_opening`, `add_rect_room`, `update_room`), so
 * `runPlan` or `runDesign` applies the whole list as one undo step and the editor can show it.
 *
 * Rooms are named only by `RoomRef` and resolved by BF-070's one resolver (`resolveRoomRef`): one
 * room, a question for several, or "I could not find a room called Study.". No tool takes a
 * coordinate: positions come from the plan's own walls. Every length the person gives carries
 * its quote and must be stated in it; sizes the engine derives come from the generator's room
 * table (`ROOM_TABLE`, `porchCellSize`), never from new numbers, and are marked `ai_estimate`.
 *
 * Rooms are handled as rectangles along the plan axes where a cut is needed (what the generator
 * draws); other outlines are refused with a plain reason (non-rectangular rooms are out of
 * scope). Placement tries candidates in a fixed order and keeps the first that passes the plan
 * checks and the locks, so the same call on the same plan always gives the same commands. Pure.
 */

export const ROOM_OP_TOOLS = [
  'add_room',
  'remove_room',
  'move_room',
  'resize_room_by',
  'add_bathroom_to',
  'set_kitchen_open',
  'add_parking',
  'set_room_finish',
] as const;
export type RoomOpTool = (typeof ROOM_OP_TOOLS)[number];
export type RoomOpCall = Extract<PlanToolCall, { name: RoomOpTool }>;

export function isRoomOpCall(call: PlanToolCall): call is RoomOpCall {
  return (ROOM_OP_TOOLS as readonly string[]).includes(call.name);
}

export interface RoomOpOptions {
  selection?: readonly string[];
  /** The active floor (references try it first; new rooms go on it by default). */
  level_id?: string | null;
  /** The person's units for sentences (default: the plan's display units). */
  units?: SimpleUnits;
  /** Active locks: placement never picks a candidate that breaks one. */
  locks?: readonly Lock[];
}

export type RoomOpResult =
  | {
      ok: true;
      commands: PlanCommand[];
      numbers: PlanToolNumber[];
      rooms: string[];
      summary: string;
    }
  | {
      ok: false;
      reason_kind: PlanToolRefusal;
      detail: string;
      question?: { text: string; options: RefOption[] };
    };

class OpRefusal extends Error {
  constructor(
    readonly kind: PlanToolRefusal,
    detail: string,
    readonly question?: { text: string; options: RefOption[] },
  ) {
    super(detail);
  }
}

// ---------------------------------------------------------------------------------------------
// Words

/** "the store", "the living room", but "Bedroom 2" (a name ending in a number keeps its case). */
export function roomWords(room: Pick<PlanRoom, 'name'>): string {
  const name = room.name.trim().replace(/\s+/g, ' ');
  return /\d$/.test(name) ? name : `the ${name.toLowerCase()}`;
}

const cap1 = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const typeWords = (t: RoomType) => (t === 'other' ? 'room' : ROOM_TYPE_WORDS[t]);
const aWord = (w: string) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;

function lengthWords(mm: number, units: SimpleUnits): string {
  return units === 'metric' ? metres(mm) : feetInches(mm);
}

const ZONE_WORDS: Record<PlanZone, string> = {
  ne: 'the north-east',
  se: 'the south-east',
  sw: 'the south-west',
  nw: 'the north-west',
  centre: 'the centre',
};

const DIRECTION_WORDS: Record<PlanDirection, string> = {
  north: 'the north',
  east: 'the east',
  south: 'the south',
  west: 'the west',
  front: 'the front',
  back: 'the back',
  left: 'the left',
  right: 'the right',
};

// ---------------------------------------------------------------------------------------------
// Geometry helpers (axis-aligned rectangles on wall centre lines)

export interface AxisRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const rw = (r: AxisRect) => r.x1 - r.x0;
const rh = (r: AxisRect) => r.y1 - r.y0;
const round50 = (v: number) => Math.round(v / 50) * 50;
const ceil50 = (v: number) => Math.ceil(v / 50) * 50;

/** The room's outline as an axis rectangle, or null when it is not closed or not a rectangle. */
export function roomRect(an: PlanAnalysis, roomId: string): AxisRect | null {
  const g = an.rooms.find((r) => r.room.id === roomId);
  if (!g?.polygon) return null;
  return polygonRect(g.polygon);
}

function polygonRect(poly: readonly Point[]): AxisRect | null {
  const c = simplify([...poly]);
  if (c.length !== 4) return null;
  const axis = c.every((a, i) => {
    const b = c[(i + 1) % 4]!;
    return Math.abs(a.x - b.x) <= 1 || Math.abs(a.y - b.y) <= 1;
  });
  if (!axis) return null;
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Rooms sharing a wall with this room, with the shared length, longest first (ties by id). */
export function roomNeighbours(
  an: PlanAnalysis,
  roomId: string,
): { id: string; shared_mm: number }[] {
  const face = an.rooms.find((r) => r.room.id === roomId)?.face;
  if (face === null || face === undefined) return [];
  const byFace = new Map<number, number>();
  for (const e of an.edges) {
    if (!e.faces.includes(face)) continue;
    const other: number = e.faces[0] === face ? e.faces[1] : e.faces[0];
    if (other < 0 || other === face) continue;
    byFace.set(other, (byFace.get(other) ?? 0) + (e.t1 - e.t0));
  }
  return [...byFace]
    .flatMap(([f, len]) => {
      const id = an.roomOfFace.get(f);
      return id ? [{ id, shared_mm: Math.round(len) }] : [];
    })
    .sort((a, b) => b.shared_mm - a.shared_mm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The level a room is on (the analysis is per floor). */
function roomLevel(plan: PlanScene, roomId: string): string {
  return plan.rooms.find((r) => r.id === roomId)!.level_id;
}

function apply(plan: PlanScene, cmds: readonly PlanCommand[]): PlanScene | null {
  try {
    return applyPlanCommands(plan, cmds);
  } catch (err) {
    if (err instanceof PlanCommandError) return null;
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Sizes from the generator's room table (never new numbers)

const TYPE_KEY: Record<RoomType, PlanRoomKey> = {
  living: 'living',
  bedroom: 'bedroom',
  master_bedroom: 'master_bedroom',
  kids_bedroom: 'kids_bedroom',
  kitchen: 'kitchen',
  dining: 'dining',
  bathroom: 'bath_common',
  balcony: 'balcony',
  study: 'study',
  pooja: 'pooja',
  foyer: 'foyer',
  utility: 'utility',
  other: 'store',
};

/** The minimum a room keeps (the area inside its walls and its least width): the regulation rule
 * the checks use when there is one, else the generator's room table row (D-BF-0714). */
export function roomMinimum(
  plan: PlanScene,
  room: Pick<PlanRoom, 'type' | 'name' | 'id'>,
): { min_area_mm2: number; min_width_mm: number } {
  const reg = roomMinimumFor(room.type, planCityId(plan));
  if (reg) return { min_area_mm2: reg.min_area_mm2, min_width_mm: reg.min_width_mm };
  if (isCarPorchRoom(room)) return ROOM_TABLE.parking;
  if (room.type === 'other' && !/store/i.test(room.name)) return ROOM_TABLE.passage;
  return ROOM_TABLE[TYPE_KEY[room.type]];
}

/**
 * The generator's target size for a room type as width by depth on wall centre lines (a Tatva
 * estimate; spec `03` section 10 targets): the clear size inside the walls meets the target area
 * and the type's minimum width, and one inner wall's thickness is added, rounded up to 50 mm.
 */
export function targetSize(key: PlanRoomKey): { w: number; d: number } {
  const row = ROOM_TABLE[key];
  const w0 = Math.max(row.min_width_mm, ceil50(Math.sqrt(row.target_area_mm2)));
  const d0 = Math.max(row.min_width_mm, ceil50(row.target_area_mm2 / w0));
  return { w: ceil50(w0 + INTERIOR_WALL_MM), d: ceil50(d0 + INTERIOR_WALL_MM) };
}

/** A stated size (centre lines) whose clear size inside inner walls is under the type's minimum. */
function statedTooSmall(
  plan: PlanScene,
  type: RoomType,
  name: string,
  w: number,
  d: number,
): boolean {
  const min = roomMinimum(plan, { type, name, id: '' });
  const cw = w - INTERIOR_WALL_MM;
  const cd = d - INTERIOR_WALL_MM;
  return cw * cd < min.min_area_mm2 || Math.min(cw, cd) < min.min_width_mm;
}

/** The first free name: "Study", then "Study 2"; numbered types ("Bedroom") start after the
 * highest number in use. */
function nextRoomName(plan: PlanScene, base: string): string {
  const taken = new Set(plan.rooms.map((r) => r.name.trim().toLowerCase()));
  const numbered = plan.rooms
    .map((r) => new RegExp(`^${base}\\s+(\\d+)$`, 'i').exec(r.name.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]));
  if (numbered.length) return `${base} ${Math.max(...numbered) + 1}`;
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

const NEW_NAME: Record<RoomType, string> = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Master bedroom',
  kids_bedroom: "Children's bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  bathroom: 'Bathroom',
  balcony: 'Balcony',
  study: 'Study',
  pooja: 'Pooja',
  foyer: 'Foyer',
  utility: 'Utility',
  other: 'Store',
};

// ---------------------------------------------------------------------------------------------
// Checks used while searching for a placement (the full order runs again in `checkToolStep`)

const findingKey = (f: PlanFinding) =>
  `${f.rule_id}|${[...f.element_ids].sort().join(',')}|${f.level_id ?? ''}`;

function hardKeys(plan: PlanScene): Set<string> {
  return new Set(
    [...validatePlan(plan), ...engineFindings(plan)].filter(isHardFinding).map(findingKey),
  );
}

/**
 * Rooms that are new or became smaller and are now under their minimum. Rooms that did not
 * shrink are not judged here (an earlier problem never blocks an unrelated change).
 */
export function roomsBelowMinimum(before: PlanScene, after: PlanScene): PlanRoom[] {
  const out: PlanRoom[] = [];
  const levels = new Set(after.rooms.map((r) => r.level_id));
  for (const level of levels) {
    if (!after.levels.some((l) => l.id === level)) continue;
    const a1 = analysePlan(after, level);
    const a0 = before.levels.some((l) => l.id === level) ? analysePlan(before, level) : null;
    for (const g of a1.rooms) {
      if (!g.polygon) continue;
      const g0 = a0?.rooms.find((r) => r.room.id === g.room.id);
      // Unchanged or larger rooms are not judged (an earlier problem never blocks a change).
      if (g0?.polygon && g.net_area_mm2 > g0.net_area_mm2 - 1) continue;
      const min = roomMinimum(after, g.room);
      if (g.net_area_mm2 < min.min_area_mm2 || g.least_width_mm < min.min_width_mm)
        out.push(g.room);
    }
  }
  return out;
}

/** A placement candidate is acceptable: it applies, adds no hard finding, keeps every changed room
 * at or above its minimum, and breaks no lock. */
function acceptable(
  plan: PlanScene,
  cmds: readonly PlanCommand[],
  locks: readonly Lock[],
  baseHard: Set<string>,
): PlanScene | null {
  const after = apply(plan, cmds);
  if (!after) return null;
  if (roomsBelowMinimum(plan, after).length) return null;
  if (
    locks.length &&
    (plotLockBreaches(cmds, locks).length || checkLocks(plan, after, locks).length)
  )
    return null;
  for (const k of hardKeys(after)) if (!baseHard.has(k)) return null;
  return after;
}

// ---------------------------------------------------------------------------------------------
// The mapper

export function roomOpCommands(
  call: RoomOpCall,
  plan: PlanScene,
  said: string,
  opts: RoomOpOptions = {},
): RoomOpResult {
  const units = opts.units ?? simpleUnits(plan.display_units);
  const ctx: Ctx = {
    plan,
    said,
    units,
    selection: opts.selection ?? [],
    level_id: opts.level_id ?? null,
    locks: opts.locks ?? [],
    numbers: [],
    rooms: [],
  };
  try {
    const done = run(call, ctx);
    return {
      ok: true,
      commands: done.commands,
      numbers: ctx.numbers,
      rooms: [...new Set(ctx.rooms)],
      summary: done.summary.slice(0, 300),
    };
  } catch (err) {
    if (err instanceof OpRefusal)
      return {
        ok: false,
        reason_kind: err.kind,
        detail: err.message,
        ...(err.question ? { question: err.question } : {}),
      };
    if (err instanceof PlanCommandError)
      return { ok: false, reason_kind: 'would_break_check', detail: err.message };
    throw err;
  }
}

interface Ctx {
  plan: PlanScene;
  said: string;
  units: SimpleUnits;
  selection: readonly string[];
  level_id: string | null;
  locks: readonly Lock[];
  numbers: PlanToolNumber[];
  rooms: string[];
}

interface Done {
  commands: PlanCommand[];
  summary: string;
}

function resolve(ctx: Ctx, plan: PlanScene, ref: RoomRef): PlanRoom {
  const r = resolveRoomRef(plan, ref, ctx.selection, { level_id: ctx.level_id });
  if (r.ok) {
    ctx.rooms.push(r.room_id);
    return plan.rooms.find((x) => x.id === r.room_id)!;
  }
  if (r.kind === 'question')
    throw new OpRefusal('ambiguous', r.question, { text: r.question, options: r.options });
  throw new OpRefusal('unknown_room', r.message);
}

function stated(ctx: Ctx, l: PlanStatedLength, what: string): number {
  if (!quoteStatesLength(ctx.said, l))
    throw new OpRefusal('invented_number', `${what} is not stated in the request`);
  const mm = statedLengthMm(l);
  ctx.numbers.push({ value: mm, unit: 'mm', source: `${what} as stated`, provenance: 'user' });
  return mm;
}

function run(call: RoomOpCall, ctx: Ctx): Done {
  switch (call.name) {
    case 'add_room':
      return addRoomOp(call.args, ctx);
    case 'remove_room':
      return removeRoomOp(call.args, ctx);
    case 'move_room':
      return moveRoomOp(call.args, ctx);
    case 'resize_room_by':
      return resizeRoomByOp(call.args, ctx);
    case 'add_bathroom_to':
      return addBathroomOp(call.args, ctx);
    case 'set_kitchen_open':
      return kitchenOpenOp(call.args, ctx);
    case 'add_parking':
      return addParkingOp(call.args, ctx);
    case 'set_room_finish':
      return roomFinishOp(call.args, ctx);
  }
}

// ---------------------------------------------------------------------------------------------
// Placement: carving a rectangle out of a host room (or an open area)

type Target =
  | { kind: 'room'; id: string }
  | { kind: 'zone'; zone: PlanZone }
  | { kind: 'side'; dir: PlanDirection };

interface Carve {
  /** The new room's rectangle (centre lines). */
  rect: AxisRect;
  /** The room it is cut from, or null for an open area. */
  host: string | null;
  hostRect: AxisRect;
}

/** Does a room's position match a zone or a direction? Needs the facing for compass words. */
function inPlace(plan: PlanScene, roomId: string, an: PlanAnalysis, t: Target): boolean {
  if (t.kind === 'room') return false;
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return false;
  const p = roomPosition(plan, room, an);
  if (!p) return false;
  if (t.kind === 'zone') {
    if (t.zone === 'centre') return p.u > 1 / 3 && p.u < 2 / 3 && p.v > 1 / 3 && p.v < 2 / 3;
    return roomZone(plan, roomId, an) === t.zone;
  }
  switch (t.dir) {
    case 'front':
      return p.v < 0.5;
    case 'back':
      return p.v > 0.5;
    case 'left':
      return p.u < 0.5;
    case 'right':
      return p.u > 0.5;
    default: {
      if (!plan.facing) return false;
      const z = compassZone(plan.facing, p.u, p.v);
      return t.dir === 'north'
        ? z.startsWith('n')
        : t.dir === 'south'
          ? z.startsWith('s')
          : t.dir === 'east'
            ? z.endsWith('e')
            : z.endsWith('w');
    }
  }
}

function needsFacing(t: Target): boolean {
  return (
    (t.kind === 'zone' && t.zone !== 'centre') ||
    (t.kind === 'side' && ['north', 'east', 'south', 'west'].includes(t.dir))
  );
}

const FACING_QUESTION = {
  text: 'Which way does the front of the house face?',
  options: (['north', 'east', 'south', 'west'] as const).map((f) => ({
    id: f,
    label: cap1(f),
  })),
};

/** Rectangles of size w by d (either way round) in each corner of a host, and full-width strips
 * when one side matches. Fixed order: corners NW, NE, SE, SW; w by d before d by w. */
function cornerRects(h: AxisRect, w: number, d: number): AxisRect[] {
  const out: AxisRect[] = [];
  const seen = new Set<string>();
  for (const [a, b] of [
    [w, d],
    [d, w],
  ] as const) {
    if (a > rw(h) + 1 || b > rh(h) + 1) continue;
    const aa = Math.min(a, rw(h));
    const bb = Math.min(b, rh(h));
    for (const r of [
      { x0: h.x0, y0: h.y0, x1: h.x0 + aa, y1: h.y0 + bb },
      { x0: h.x1 - aa, y0: h.y0, x1: h.x1, y1: h.y0 + bb },
      { x0: h.x1 - aa, y0: h.y1 - bb, x1: h.x1, y1: h.y1 },
      { x0: h.x0, y0: h.y1 - bb, x1: h.x0 + aa, y1: h.y1 },
    ]) {
      const k = `${r.x0},${r.y0},${r.x1},${r.y1}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(r);
      }
    }
  }
  return out;
}

/** Strips across the full side of a host, `t` thick, on each of its four sides. */
function stripRects(h: AxisRect, area: number, minW: number): AxisRect[] {
  const out: AxisRect[] = [];
  const tx = Math.max(minW, round50(area / rh(h)));
  const ty = Math.max(minW, round50(area / rw(h)));
  if (tx < rw(h)) {
    out.push({ x0: h.x0, y0: h.y0, x1: h.x0 + tx, y1: h.y1 });
    out.push({ x0: h.x1 - tx, y0: h.y0, x1: h.x1, y1: h.y1 });
  }
  if (ty < rh(h)) {
    out.push({ x0: h.x0, y0: h.y0, x1: h.x1, y1: h.y0 + ty });
    out.push({ x0: h.x0, y0: h.y1 - ty, x1: h.x1, y1: h.y1 });
  }
  return out;
}

/**
 * The commands that cut `c.rect` out of its host and make it a room: `add_rect_room` (walls only
 * on the sides not already walled, so the host's own walls are reused), the host's label moved
 * into what is left when it fell inside the cut, and a door to the first of `doorTo` that shares
 * a wall with it.
 */
function carveCommands(
  plan: PlanScene,
  c: Carve,
  levelId: string,
  room: { name: string; type: RoomType },
  source: 'user' | 'ai_estimate',
  doorTo: readonly string[],
): { cmds: PlanCommand[]; id: string } | null {
  const { rect: n, hostRect: h } = c;
  if (rw(n) < 600 || rh(n) < 600) return null;
  const cmds: PlanCommand[] = [
    {
      type: 'add_rect_room',
      x_mm: Math.round(n.x0),
      y_mm: Math.round(n.y0),
      w_mm: Math.round(rw(n)),
      h_mm: Math.round(rh(n)),
      name: room.name,
      room_type: room.type,
      source,
      level_id: levelId,
    },
  ];
  const withRoom = apply(plan, cmds);
  if (!withRoom) return null;
  const added = withRoom.rooms.find((r) => !plan.rooms.some((x) => x.id === r.id));
  if (!added) return null;
  // The host's label moves out of the cut when it was inside it.
  if (c.host) {
    const host = plan.rooms.find((r) => r.id === c.host)!;
    const inside =
      host.anchor.x_mm >= n.x0 - 1 &&
      host.anchor.x_mm <= n.x1 + 1 &&
      host.anchor.y_mm >= n.y0 - 1 &&
      host.anchor.y_mm <= n.y1 + 1;
    if (inside) {
      const a = analysePlan(withRoom, levelId);
      const face = a.faces
        .filter((f) => {
          const p = interiorPoint(f.polygon);
          return (
            p.x >= h.x0 &&
            p.x <= h.x1 &&
            p.y >= h.y0 &&
            p.y <= h.y1 &&
            !(p.x > n.x0 && p.x < n.x1 && p.y > n.y0 && p.y < n.y1)
          );
        })
        .sort((p, q) => q.area_mm2 - p.area_mm2)[0];
      if (!face) return null;
      const p = interiorPoint(face.polygon);
      cmds.push({
        type: 'move_room_anchor',
        id: host.id,
        x_mm: Math.round(p.x),
        y_mm: Math.round(p.y),
      });
    }
  }
  const ready = apply(plan, cmds);
  if (!ready) return null;
  const an = analysePlan(ready, levelId);
  for (const other of doorTo) {
    const o = ready.rooms.find((r) => r.id === other);
    if (!o) continue;
    const placed = placeDoorBetween(ready, an, added, o, 'door');
    if (placed.ok) {
      cmds.push(placed.command);
      return { cmds, id: added.id };
    }
  }
  return null;
}

interface PlaceRequest {
  type: RoomType;
  name: string;
  /** Stated or derived size (width by depth, either way round). */
  size: { w: number; d: number };
  stated: boolean;
  target: Target;
  levelId: string;
  /** Rooms never cut (the room being moved, a room the person named as the place). */
  exclude: readonly string[];
}

/**
 * Where a new room goes (D-BF-0714): first an open area on the floor (a closed area with no
 * room), then space taken from the target's neighbours, largest first, then from the target room
 * itself; for a zone or a direction, from the rooms there, largest first. Corners before strips.
 * The first candidate that passes the plan checks and the locks wins.
 */
function placeRoom(
  plan: PlanScene,
  req: PlaceRequest,
  locks: readonly Lock[],
): { cmds: PlanCommand[]; id: string; after: PlanScene; host: string | null } | null {
  const an = analysePlan(plan, req.levelId);
  const baseHard = hardKeys(plan);
  const min = roomMinimum(plan, { type: req.type, name: req.name, id: '' });
  const area = req.size.w * req.size.d;
  const hosts: { id: string | null; rect: AxisRect }[] = [];
  // Open areas first.
  for (const f of an.faces) {
    if (an.roomOfFace.has(f.index) || f.holes.length) continue;
    const rect = polygonRect(f.polygon);
    if (rect) hosts.push({ id: null, rect });
  }
  const roomsHere = plan.rooms.filter((r) => r.level_id === req.levelId);
  const byArea = (ids: string[]) =>
    ids
      .map((id) => ({ id, a: an.rooms.find((g) => g.room.id === id)?.net_area_mm2 ?? 0 }))
      .sort((p, q) => q.a - p.a || (p.id < q.id ? -1 : 1))
      .map((x) => x.id);
  let hostIds: string[];
  if (req.target.kind === 'room') {
    hostIds = [...byArea(roomNeighbours(an, req.target.id).map((n) => n.id)), req.target.id];
  } else {
    const t = req.target;
    hostIds = byArea(roomsHere.filter((r) => inPlace(plan, r.id, an, t)).map((r) => r.id));
  }
  for (const id of hostIds) {
    if (req.exclude.includes(id)) continue;
    const room = plan.rooms.find((r) => r.id === id);
    if (!room || isCarPorchRoom(room)) continue;
    const rect = roomRect(an, id);
    if (rect) hosts.push({ id, rect });
  }
  for (const host of hosts) {
    const rects = [
      ...cornerRects(host.rect, req.size.w, req.size.d),
      ...(req.stated ? [] : stripRects(host.rect, area, min.min_width_mm)),
    ];
    // An open area the room fills whole is a candidate too (no walls needed).
    const fill =
      host.id === null && !req.stated && rw(host.rect) * rh(host.rect) >= min.min_area_mm2;
    if (fill) rects.unshift(host.rect);
    for (const rect of rects) {
      const doorTo: string[] = [];
      if (req.target.kind === 'room') doorTo.push(req.target.id);
      if (host.id && !doorTo.includes(host.id)) doorTo.push(host.id);
      const sameAsHost =
        Math.abs(rect.x0 - host.rect.x0) <= 1 &&
        Math.abs(rect.x1 - host.rect.x1) <= 1 &&
        Math.abs(rect.y0 - host.rect.y0) <= 1 &&
        Math.abs(rect.y1 - host.rect.y1) <= 1;
      let made: { cmds: PlanCommand[]; id: string } | null;
      if (sameAsHost && host.id === null) {
        // Fill an open area: a label and a door to a neighbour.
        made = fillOpenArea(plan, host.rect, req, doorTo);
      } else if (sameAsHost) continue;
      else
        made = carveCommands(
          plan,
          { rect, host: host.id, hostRect: host.rect },
          req.levelId,
          { name: req.name, type: req.type },
          req.stated ? 'user' : 'ai_estimate',
          doorTo,
        );
      if (!made) continue;
      const after = acceptable(plan, made.cmds, locks, baseHard);
      if (!after) continue;
      // The new room must be where it was asked for.
      const a1 = analysePlan(after, req.levelId);
      if (req.target.kind === 'room') {
        if (!roomNeighbours(a1, made.id).some((n) => n.id === (req.target as { id: string }).id))
          continue;
      } else if (!inPlace(after, made.id, a1, req.target)) continue;
      return { ...made, after, host: host.id };
    }
  }
  return null;
}

function fillOpenArea(
  plan: PlanScene,
  rect: AxisRect,
  req: PlaceRequest,
  doorTo: readonly string[],
): { cmds: PlanCommand[]; id: string } | null {
  const cmds: PlanCommand[] = [
    {
      type: 'add_room',
      name: req.name,
      room_type: req.type,
      x_mm: Math.round((rect.x0 + rect.x1) / 2),
      y_mm: Math.round((rect.y0 + rect.y1) / 2),
      level_id: req.levelId,
    },
  ];
  const withRoom = apply(plan, cmds);
  if (!withRoom) return null;
  const added = withRoom.rooms.find((r) => !plan.rooms.some((x) => x.id === r.id))!;
  const an = analysePlan(withRoom, req.levelId);
  const others = [...doorTo, ...roomNeighbours(an, added.id).map((n) => n.id)];
  for (const other of others) {
    const o = withRoom.rooms.find((r) => r.id === other);
    if (!o) continue;
    const placed = placeDoorBetween(withRoom, an, added, o, 'door');
    if (placed.ok) return { cmds: [...cmds, placed.command], id: added.id };
  }
  return null;
}

function targetWords(plan: PlanScene, t: Target, zoneWord: 'in' | 'to' = 'in'): string {
  if (t.kind === 'room') return `next to ${roomWords(plan.rooms.find((r) => r.id === t.id)!)}`;
  if (t.kind === 'zone') return `${zoneWord} ${ZONE_WORDS[t.zone]}`;
  return `towards ${DIRECTION_WORDS[t.dir]}`;
}

function sizeWords(w: number, d: number, units: SimpleUnits): string {
  return `${lengthWords(w, units)} x ${lengthWords(d, units)}`;
}

const GUESS = " (Tatva's guess, please check)";

// ---------------------------------------------------------------------------------------------
// add_room

function addRoomOp(args: Extract<RoomOpCall, { name: 'add_room' }>['args'], ctx: Ctx): Done {
  const { plan } = ctx;
  let size: { w: number; d: number };
  const statedSize = Boolean(args.size);
  if (args.size) {
    size = {
      w: stated(ctx, args.size.width, 'the width'),
      d: stated(ctx, args.size.depth, 'the depth'),
    };
  } else {
    size = targetSize(TYPE_KEY[args.type]);
    ctx.numbers.push(
      { value: size.w, unit: 'mm', source: 'the target width', provenance: 'ai_estimate' },
      { value: size.d, unit: 'mm', source: 'the target depth', provenance: 'ai_estimate' },
    );
  }
  let target: Target;
  let levelId: string;
  if (typeof args.near === 'string') {
    target = { kind: 'zone', zone: args.near };
    if (needsFacing(target))
      throw new OpRefusal('ambiguous', FACING_QUESTION.text, FACING_QUESTION);
    levelId = levelOf(plan, args.level ?? ctx.level_id);
  } else {
    const near = resolve(ctx, plan, args.near);
    target = { kind: 'room', id: near.id };
    levelId = args.level ? levelOf(plan, args.level) : near.level_id;
    if (near.level_id !== levelId)
      throw new OpRefusal('unsupported', `${cap1(roomWords(near))} is on another floor.`);
  }
  const name = nextRoomName(plan, NEW_NAME[args.type]);
  if (statedSize && statedTooSmall(plan, args.type, name, size.w, size.d))
    throw new OpRefusal(
      'would_break_check',
      `${cap1(aWord(typeWords(args.type)))} of ${sizeWords(size.w, size.d, ctx.units)} is smaller than the minimum size the checks use.`,
    );
  const placed = placeRoom(
    plan,
    { type: args.type, name, size, stated: statedSize, target, levelId, exclude: [] },
    ctx.locks,
  );
  const what = typeWords(args.type);
  if (!placed)
    throw new OpRefusal(
      'no_space',
      `There is no space for ${aWord(what)} ${targetWords(plan, target)} without making another room too small.`,
    );
  ctx.rooms.push(...(placed.host ? [placed.host] : []));
  const r = roomRect(analysePlan(placed.after, levelId), placed.id);
  const shown = r ? sizeWords(rw(r), rh(r), ctx.units) : sizeWords(size.w, size.d, ctx.units);
  return {
    commands: placed.cmds,
    summary: `Added ${aWord(what)} ${targetWords(plan, target)}, ${shown}${statedSize ? '' : GUESS}.`,
  };
}

function levelOf(plan: PlanScene, id: string | null | undefined): string {
  try {
    return planLevel(plan, id ?? undefined).id;
  } catch {
    throw new OpRefusal('unsupported', 'I could not find that floor.');
  }
}

// ---------------------------------------------------------------------------------------------
// remove_room

/**
 * Commands that take out the wall pieces between two rooms (splitting a longer wall first, so
 * the rest of it stays), applied one by one on a copy so every id is the one the engine will use.
 */
function removeSharedWall(
  plan: PlanScene,
  a: string,
  b: string,
): { cmds: PlanCommand[]; after: PlanScene } | null {
  const levelId = roomLevel(plan, a);
  let work = plan;
  const cmds: PlanCommand[] = [];
  const push = (c: PlanCommand) => {
    const next = apply(work, [c]);
    if (!next) return false;
    work = next;
    cmds.push(c);
    return true;
  };
  for (let guard = 0; guard < 20; guard++) {
    const an = analysePlan(work, levelId);
    const fa = an.rooms.find((r) => r.room.id === a)?.face;
    const fb = an.rooms.find((r) => r.room.id === b)?.face;
    if (fa === null || fa === undefined || fb === null || fb === undefined) break;
    const e = an.edges.find((x) => x.faces.includes(fa) && x.faces.includes(fb));
    if (!e) return guard === 0 ? null : { cmds, after: work };
    const w = an.walls.get(e.wall_id)!;
    if (e.t0 > 1) {
      if (e.t0 < 100 || !push({ type: 'split_wall', id: w.wall.id, at_mm: Math.round(e.t0) }))
        return null;
      continue;
    }
    if (e.t1 < w.length_mm - 1) {
      if (
        w.length_mm - e.t1 < 100 ||
        !push({ type: 'split_wall', id: w.wall.id, at_mm: Math.round(e.t1) })
      )
        return null;
      continue;
    }
    if (!push({ type: 'remove_wall', id: w.wall.id })) return null;
  }
  return { cmds, after: work };
}

function mergeTarget(
  ctx: Ctx,
  plan: PlanScene,
  room: PlanRoom,
  mergeInto: RoomRef | undefined,
  pickOnTie: boolean,
  skip: readonly string[] = [],
): PlanRoom | null {
  const an = analysePlan(plan, room.level_id);
  const nbs = roomNeighbours(an, room.id).filter((n) => {
    const r = plan.rooms.find((x) => x.id === n.id);
    return r && !isCarPorchRoom(r) && !skip.includes(r.id);
  });
  if (mergeInto) {
    const t = resolve(ctx, plan, mergeInto);
    if (t.id === room.id) throw new OpRefusal('unsupported', 'A room cannot be joined to itself.');
    if (!nbs.some((n) => n.id === t.id))
      throw new OpRefusal(
        'would_break_check',
        `${cap1(roomWords(room))} and ${roomWords(t)} do not share a wall.`,
      );
    return t;
  }
  if (!nbs.length) return null;
  const top = nbs.filter((n) => Math.abs(n.shared_mm - nbs[0]!.shared_mm) <= 1);
  if (top.length > 1 && !pickOnTie) {
    const rooms = top.map((n) => plan.rooms.find((r) => r.id === n.id)!);
    const names = rooms.map((r) => r.name);
    const text = `Join the space of ${roomWords(room)} to which room: ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}?`;
    throw new OpRefusal('ambiguous', text.slice(0, 200), {
      text: text.slice(0, 200),
      options: rooms.map((r) => ({ id: r.id, label: r.name })),
    });
  }
  return plan.rooms.find((r) => r.id === nbs[0]!.id)!;
}

function removeCore(
  ctx: Ctx,
  plan: PlanScene,
  room: PlanRoom,
  mergeInto: RoomRef | undefined,
  pickOnTie: boolean,
  skip: readonly string[] = [],
): { cmds: PlanCommand[]; after: PlanScene; into: PlanRoom | null } {
  const into = mergeTarget(ctx, plan, room, mergeInto, pickOnTie, skip);
  if (!into) {
    const cmds: PlanCommand[] = [{ type: 'remove_room', id: room.id }];
    return { cmds, after: apply(plan, cmds)!, into: null };
  }
  ctx.rooms.push(into.id);
  const walls = removeSharedWall(plan, room.id, into.id);
  if (!walls)
    throw new OpRefusal(
      'would_break_check',
      `The wall between ${roomWords(room)} and ${roomWords(into)} cannot be taken out cleanly.`,
    );
  const cmds: PlanCommand[] = [...walls.cmds, { type: 'remove_room', id: room.id }];
  const after = apply(plan, cmds);
  if (!after)
    throw new OpRefusal(
      'would_break_check',
      `The wall between ${roomWords(room)} and ${roomWords(into)} cannot be taken out cleanly.`,
    );
  return { cmds, after, into };
}

function removeRoomOp(args: Extract<RoomOpCall, { name: 'remove_room' }>['args'], ctx: Ctx): Done {
  const room = resolve(ctx, ctx.plan, args.room);
  const { cmds, into } = removeCore(ctx, ctx.plan, room, args.merge_into, false);
  return {
    commands: cmds,
    summary: into
      ? `Removed ${roomWords(room)} and joined its space to ${roomWords(into)}.`
      : `Removed ${roomWords(room)} and left its space as an open area.`,
  };
}

// ---------------------------------------------------------------------------------------------
// move_room

function moveRoomOp(args: Extract<RoomOpCall, { name: 'move_room' }>['args'], ctx: Ctx): Done {
  const { plan } = ctx;
  const room = resolve(ctx, plan, args.room);
  const an = analysePlan(plan, room.level_id);
  const g = an.rooms.find((r) => r.room.id === room.id);
  if (!g?.polygon)
    throw new OpRefusal(
      'would_break_check',
      `${cap1(roomWords(room))} is not closed by walls yet.`,
    );
  let target: Target;
  if (typeof args.to === 'string') target = { kind: 'zone', zone: args.to };
  else if ('next_to' in args.to) {
    const n = resolve(ctx, plan, args.to.next_to);
    if (n.id === room.id) throw new OpRefusal('unsupported', 'A room cannot move next to itself.');
    target = { kind: 'room', id: n.id };
  } else target = { kind: 'side', dir: args.to.towards };
  if (needsFacing(target) && !plan.facing)
    throw new OpRefusal('ambiguous', FACING_QUESTION.text, FACING_QUESTION);
  // A room the person asked to keep does not move (D-BF-0701: a `room` lock keeps the outline).
  if (ctx.locks.some((l) => l.kind === 'room' && l.room_id === room.id))
    throw new OpRefusal('lock', `This would move ${theRoom(room)}, which you asked to keep.`);
  const where = targetWords(plan, target, 'to');
  const isThere = targetWords(plan, target, 'in');
  const already =
    target.kind === 'room'
      ? roomNeighbours(an, room.id).some((n) => n.id === (target as { id: string }).id)
      : inPlace(plan, room.id, an, target);
  if (already)
    throw new OpRefusal('unsupported', `${cap1(roomWords(room))} is already ${isThere}.`);

  // 1. Swap with a room of similar size there (area within 10 per cent).
  const area = g.net_area_mm2;
  const there =
    target.kind === 'room'
      ? roomNeighbours(an, target.id).map((n) => n.id)
      : plan.rooms
          .filter((r) => r.level_id === room.level_id && inPlace(plan, r.id, an, target))
          .map((r) => r.id);
  const similar = there
    .filter((id) => id !== room.id && (target.kind !== 'room' || id !== target.id))
    .map((id) => ({ id, a: an.rooms.find((x) => x.room.id === id)?.net_area_mm2 ?? 0 }))
    .filter((x) => x.a > 0 && Math.abs(x.a - area) <= area * 0.1)
    .filter((x) => !isCarPorchRoom(plan.rooms.find((r) => r.id === x.id)!))
    .sort((p, q) => Math.abs(p.a - area) - Math.abs(q.a - area) || (p.id < q.id ? -1 : 1));
  const baseHard = hardKeys(plan);
  for (const s of similar) {
    const cmds: PlanCommand[] = [{ type: 'swap_rooms', a: room.id, b: s.id }];
    if (!acceptable(plan, cmds, ctx.locks, baseHard)) continue;
    const other = plan.rooms.find((r) => r.id === s.id)!;
    ctx.rooms.push(other.id);
    return {
      commands: cmds,
      summary: `Moved ${roomWords(room)} ${where}, swapping places with ${roomWords(other)}.`,
    };
  }

  // 2. Re-slice: place the room there at its own size (taken from the rooms there), then take
  // the old one out, its space joining a neighbour; the area is kept within 10 per cent.
  const noSpace = new OpRefusal(
    'no_space',
    `There is no room of a similar size ${isThere} to swap with, and no space to move ${roomWords(room)} without making another room too small.`,
  );
  const rect = roomRect(an, room.id);
  const size = rect
    ? { w: rw(rect), d: rh(rect) }
    : { w: round50(Math.sqrt(g.area_mm2)), d: round50(Math.sqrt(g.area_mm2)) };
  ctx.numbers.push(
    { value: size.w, unit: 'mm', source: 'the room width kept', provenance: 'ai_estimate' },
    { value: size.d, unit: 'mm', source: 'the room depth kept', provenance: 'ai_estimate' },
  );
  const placed = placeRoom(
    plan,
    {
      type: room.type,
      name: room.name,
      size,
      stated: true,
      target,
      levelId: room.level_id,
      exclude: [room.id],
    },
    ctx.locks.filter((l) => l.room_id !== room.id),
  );
  if (!placed) throw noSpace;
  let removed: ReturnType<typeof removeCore>;
  try {
    removed = removeCore(ctx, placed.after, room, undefined, true, [placed.id]);
  } catch (err) {
    if (err instanceof OpRefusal) throw noSpace;
    throw err;
  }
  const commands = [...placed.cmds, ...removed.cmds];
  const after = acceptable(plan, commands, ctx.locks, baseHard);
  if (!after) throw noSpace;
  const a1 = analysePlan(after, room.level_id);
  const newArea = a1.rooms.find((r) => r.room.id === placed.id)?.net_area_mm2 ?? 0;
  if (Math.abs(newArea - area) > area * 0.1) throw noSpace;
  if (placed.host) ctx.rooms.push(placed.host);
  return {
    commands,
    summary: `Moved ${roomWords(room)} ${where}${removed.into ? `; its old space joins ${roomWords(removed.into)}` : ''}.`,
  };
}

// ---------------------------------------------------------------------------------------------
// resize_room_by

function resizeRoomByOp(
  args: Extract<RoomOpCall, { name: 'resize_room_by' }>['args'],
  ctx: Ctx,
): Done {
  const room = resolve(ctx, ctx.plan, args.room);
  const d = stated(ctx, args.by, 'the change');
  const sign = args.change === 'grow' ? 1 : -1;
  const by = lengthWords(d, ctx.units);
  const verb = args.change === 'grow' ? 'grows' : 'shrinks';
  if (args.side === 'both') {
    const half = Math.round(d / 2);
    ctx.numbers.push({
      value: half,
      unit: 'mm',
      source: 'half the change on each side',
      provenance: 'ai_estimate',
    });
    return {
      commands: [
        { type: 'move_room_side', id: room.id, side: 'east', delta_mm: sign * half },
        { type: 'move_room_side', id: room.id, side: 'west', delta_mm: sign * (d - half) },
      ],
      summary: `${cap1(room.name)} ${verb} by ${by} in width, half on its east side and half on its west side.`,
    };
  }
  return {
    commands: [{ type: 'move_room_side', id: room.id, side: args.side, delta_mm: sign * d }],
    summary: `${cap1(room.name)} ${verb} by ${by} on its ${args.side} side.`,
  };
}

// ---------------------------------------------------------------------------------------------
// add_bathroom_to

function addBathroomOp(
  args: Extract<RoomOpCall, { name: 'add_bathroom_to' }>['args'],
  ctx: Ctx,
): Done {
  const { plan } = ctx;
  const room = resolve(ctx, plan, args.room);
  const an = analysePlan(plan, room.level_id);
  const size = targetSize('bath_attached');
  ctx.numbers.push(
    { value: size.w, unit: 'mm', source: 'the bathroom width', provenance: 'ai_estimate' },
    { value: size.d, unit: 'mm', source: 'the bathroom depth', provenance: 'ai_estimate' },
  );
  const name = nextRoomName(plan, 'Bathroom');
  const baseHard = hardKeys(plan);
  const hosts = [
    room.id,
    ...roomNeighbours(an, room.id)
      .map((n) => n.id)
      .filter((id) => !isCarPorchRoom(plan.rooms.find((r) => r.id === id)!)),
  ];
  const outer = outerSides(an);
  for (const hostId of hosts) {
    const rect = roomRect(an, hostId);
    if (!rect) continue;
    // Corners on outside walls first (a bathroom needs air), in the fixed corner order.
    const rects = cornerRects(rect, size.w, size.d)
      .map((r, i) => ({ r, i, s: outerScore(r, outer) }))
      .sort((p, q) => q.s - p.s || p.i - q.i)
      .map((x) => x.r);
    for (const r of rects) {
      const made = carveCommands(
        plan,
        { rect: r, host: hostId, hostRect: rect },
        room.level_id,
        { name, type: 'bathroom' },
        'ai_estimate',
        [room.id],
      );
      if (!made) continue;
      const after = acceptable(plan, made.cmds, ctx.locks, baseHard);
      if (!after) continue;
      const host = plan.rooms.find((x) => x.id === hostId)!;
      if (hostId !== room.id) ctx.rooms.push(hostId);
      return {
        commands: made.cmds,
        summary: `Added an attached bathroom to ${roomWords(room)}, ${sizeWords(size.w, size.d, ctx.units)}${GUESS}${hostId === room.id ? '' : `, taking space from ${roomWords(host)}`}.`,
      };
    }
  }
  throw new OpRefusal(
    'no_space',
    `There is no space for an attached bathroom to ${roomWords(room)} without making a room smaller than the minimum size the checks use.`,
  );
}

/** Wall pieces on the outside of the floor, as segments. */
function outerSides(an: PlanAnalysis): [Point, Point][] {
  return an.edges.filter((e) => e.faces.includes(-1)).map((e) => [e.p, e.q]);
}

/** How many sides of a rectangle lie along an outside wall. */
function outerScore(r: AxisRect, outer: readonly [Point, Point][]): number {
  const sides: [Point, Point][] = [
    [
      { x: r.x0, y: r.y0 },
      { x: r.x1, y: r.y0 },
    ],
    [
      { x: r.x1, y: r.y0 },
      { x: r.x1, y: r.y1 },
    ],
    [
      { x: r.x0, y: r.y1 },
      { x: r.x1, y: r.y1 },
    ],
    [
      { x: r.x0, y: r.y0 },
      { x: r.x0, y: r.y1 },
    ],
  ];
  return sides.filter(([a, b]) =>
    outer.some(([p, q]) => {
      if (Math.abs(a.y - b.y) <= 1)
        return (
          Math.abs(p.y - a.y) <= 1 &&
          Math.abs(q.y - a.y) <= 1 &&
          Math.min(p.x, q.x) < Math.max(a.x, b.x) - 1 &&
          Math.max(p.x, q.x) > Math.min(a.x, b.x) + 1
        );
      return (
        Math.abs(p.x - a.x) <= 1 &&
        Math.abs(q.x - a.x) <= 1 &&
        Math.min(p.y, q.y) < Math.max(a.y, b.y) - 1 &&
        Math.max(p.y, q.y) > Math.min(a.y, b.y) + 1
      );
    }),
  ).length;
}

// ---------------------------------------------------------------------------------------------
// set_kitchen_open

/** The opening between kitchen and dining, as wide as the shared wall allows less 100 mm at each
 * end, up to the contract's 6,000 mm (D-BF-0717). */
function kitchenOpenOp(
  args: Extract<RoomOpCall, { name: 'set_kitchen_open' }>['args'],
  ctx: Ctx,
): Done {
  const { plan } = ctx;
  if (!isQuoteOf(ctx.said, args.quote))
    throw new OpRefusal('ungrounded', 'the words are not in the request');
  const kitchen = resolve(ctx, plan, { type: 'kitchen' });
  const dining = resolve(ctx, plan, { type: 'dining' });
  if (kitchen.level_id !== dining.level_id)
    throw new OpRefusal('would_break_check', 'The kitchen and dining do not share a wall.');
  const an = analysePlan(plan, kitchen.level_id);
  const fk = an.rooms.find((r) => r.room.id === kitchen.id)?.face;
  const fd = an.rooms.find((r) => r.room.id === dining.id)?.face;
  const edge =
    fk === null || fk === undefined || fd === null || fd === undefined
      ? undefined
      : an.edges
          .filter((e) => e.faces.includes(fk) && e.faces.includes(fd))
          .sort((x, y) => y.t1 - y.t0 - (x.t1 - x.t0))[0];
  if (!edge)
    throw new OpRefusal('would_break_check', 'The kitchen and dining do not share a wall.');
  const between = (kind: 'door' | 'opening') => openingIdsIn(an, kind, kitchen.id, dining.id);
  const width = Math.min(6_000, Math.floor(edge.t1 - edge.t0 - 200));
  if (args.open) {
    const wide = an.openings.find(
      (o) =>
        o.opening.kind === 'opening' &&
        o.sides.includes(kitchen.id) &&
        o.sides.includes(dining.id) &&
        o.opening.width_mm >= width - 1,
    );
    if (wide) throw new OpRefusal('unsupported', 'The kitchen is already open to the dining.');
    if (width < 600)
      throw new OpRefusal('would_break_check', 'The shared wall is too short to open up.');
    const placed = placeDoorBetween(plan, an, kitchen, dining, 'opening');
    if (!placed.ok) throw new OpRefusal('would_break_check', placed.reason);
    ctx.numbers.push({
      value: width,
      unit: 'mm',
      source: 'the opening width (the shared wall less 100 mm at each end)',
      provenance: 'ai_estimate',
    });
    return {
      commands: [
        ...[...between('door'), ...between('opening')].map((id) => ({
          type: 'remove_opening' as const,
          id,
        })),
        {
          type: 'add_opening',
          opening: {
            ...placed.command.opening,
            wall_id: edge.wall_id,
            offset_mm: Math.round((edge.t0 + edge.t1) / 2),
            width_mm: width,
          },
        },
      ],
      summary: 'Kitchen is now open to the dining.',
    };
  }
  const open = between('opening');
  if (!open.length) throw new OpRefusal('unsupported', 'The kitchen is not open to the dining.');
  const cmds: PlanCommand[] = open.map((id) => ({ type: 'remove_opening' as const, id }));
  const closed = apply(plan, cmds)!;
  const a1 = analysePlan(closed, kitchen.level_id);
  if (!openingIdsIn(a1, 'door', kitchen.id, dining.id).length) {
    const door = placeDoorBetween(closed, a1, kitchen, dining, 'door');
    if (!door.ok) throw new OpRefusal('would_break_check', door.reason);
    cmds.push(door.command);
    ctx.numbers.push({
      value: door.width_mm,
      unit: 'mm',
      source: 'the engine default door width',
      provenance: 'ai_estimate',
    });
  }
  return {
    commands: cmds,
    summary: 'Kitchen is now closed off from the dining, with a door between them.',
  };
}

// ---------------------------------------------------------------------------------------------
// add_parking

const CAR_WORD = /car|cars|parking|porch|gaadi|gadi|गाड़ी|गाडी|कार|पार्किंग/i;
const ONE_CAR = /\b(a|an|one|single|ek)\b|एक/i;

/** The quote is the person's words and states the number of cars (a digit, a number word, or
 * "a car" for one). */
export function quoteStatesCars(said: string, cars: number, quote: string): boolean {
  if (!isQuoteOf(said, quote) || !CAR_WORD.test(quote)) return false;
  const nums = numbersIn(quote);
  if (nums.length) return nums.includes(cars);
  return cars === 1 && ONE_CAR.test(quote);
}

/**
 * BF-071 (D-BF-0716): a car porch at the road edge where BF-044's `parkingFit` finds the open
 * space, sized with `porchCellSize` from `india/parking.ts` only, its back against the house and
 * a wide opening on the road side. When it does not fit, `parkingFit`'s reason and numbers.
 */
function addParkingOp(args: Extract<RoomOpCall, { name: 'add_parking' }>['args'], ctx: Ctx): Done {
  const { plan } = ctx;
  if (!quoteStatesCars(ctx.said, args.cars, args.quote))
    throw new OpRefusal('invented_number', 'the number of cars is not stated in the request');
  ctx.numbers.push({ value: args.cars, unit: 'nos', source: 'cars as stated', provenance: 'user' });
  if (plan.rooms.some(isCarPorchRoom))
    throw new OpRefusal('unsupported', 'The plan already has a car porch.');
  const fit = parkingFit(plan, args.cars);
  if (!fit.fits) throw new OpRefusal('no_space', fit.reason);
  const site = plan.site!;
  const idx = site.entrance_edge ?? classifyEdges(site).find((e) => e.main_road)?.edge_index ?? 0;
  const P = site.plot.map((p) => ({ x: p.x_mm, y: p.y_mm }));
  const a = P[idx]!;
  const b = P[(idx + 1) % P.length]!;
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  if (Math.abs(d.x) > 1e-6 && Math.abs(d.y) > 1e-6)
    throw new OpRefusal(
      'no_space',
      'The road side of the plot is at an angle, so Tatva cannot place a porch there yet.',
    );
  const c = P.reduce((s, p) => ({ x: s.x + p.x / P.length, y: s.y + p.y / P.length }), {
    x: 0,
    y: 0,
  });
  let n = { x: -d.y, y: d.x };
  if ((c.x - a.x) * n.x + (c.y - a.y) * n.y < 0) n = { x: -n.x, y: -n.y };
  const { w, h } = porchCellSize(args.cars, EXTERIOR_WALL_MM, INTERIOR_WALL_MM);
  ctx.numbers.push(
    {
      value: w,
      unit: 'mm',
      source: 'the porch width (HBC 2017 garage bay)',
      provenance: 'ai_estimate',
    },
    {
      value: h,
      unit: 'mm',
      source: 'the porch depth (HBC 2017 garage bay)',
      provenance: 'ai_estimate',
    },
  );
  const local = (p: Point) => ({
    u: (p.x - a.x) * d.x + (p.y - a.y) * d.y,
    v: (p.x - a.x) * n.x + (p.y - a.y) * n.y,
  });
  // Inside the buildable area after setbacks, with the porch's own wall faces inside it.
  const pad = Math.ceil(INTERIOR_WALL_MM / 2) + 1;
  const env = siteScreening(plan)?.envelope;
  let uMin = 0;
  let uMax = L;
  let vMin = 0;
  if (env?.ok) {
    const ring = env.polygon.map((p) => local({ x: p.x, y: p.y }));
    uMin = Math.max(0, Math.min(...ring.map((p) => p.u)) + pad);
    uMax = Math.min(L, Math.max(...ring.map((p) => p.u)) - pad);
    vMin = Math.min(...ring.map((p) => p.v)) + pad;
  }
  if (uMax - uMin < w)
    throw new OpRefusal(
      'no_space',
      `The car porch needs about ${lengthWords(w, ctx.units)} of width inside the setbacks; there is about ${lengthWords(Math.max(0, uMax - uMin), ctx.units)}.`,
    );
  const ground = planLevel(plan).id;
  const outlines = analysePlan(plan, ground).outlines;
  let u0 = Math.max(uMin, Math.min(fit.along_mm[0], uMax - w));
  // Line a porch side up with a house corner close by, so no wall end stands in the bay.
  const cornerUs = outlines
    .flatMap((o) => o.polygon.map((p) => local(p).u))
    .flatMap((u) => [u, u - w])
    .filter((u) => u >= uMin - 1 && u <= uMax - w + 1 && Math.abs(u - u0) <= 600)
    .sort((x, y) => Math.abs(x - u0) - Math.abs(y - u0));
  if (cornerUs.length) u0 = cornerUs[0]!;
  const u1 = u0 + w;
  // The back of the porch: the house's nearest outer wall centre line over the porch, else the
  // porch depth from the front of the buildable area.
  let back = Infinity;
  for (const o of outlines) {
    const ring = o.polygon.map(local);
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k]!;
      const q = ring[(k + 1) % ring.length]!;
      if (Math.max(p.u, q.u) <= u0 || Math.min(p.u, q.u) >= u1) continue;
      back = Math.min(back, Math.min(p.v, q.v));
    }
  }
  const v1 = Number.isFinite(back) ? back : Math.max(0, vMin) + h;
  const v0 = v1 - h;
  if (v0 < Math.max(0, vMin) - 1)
    throw new OpRefusal(
      'no_space',
      `A car porch needs about ${lengthWords(h, ctx.units)} of depth in front of the house inside the setbacks; there is about ${lengthWords(Math.max(0, v1 - Math.max(0, vMin)), ctx.units)}.`,
    );
  const world = (u: number, v: number) => ({
    x: a.x + d.x * u + n.x * v,
    y: a.y + d.y * u + n.y * v,
  });
  const corners = [world(u0, v0), world(u1, v1)];
  const x0 = Math.round(Math.min(corners[0]!.x, corners[1]!.x));
  const y0 = Math.round(Math.min(corners[0]!.y, corners[1]!.y));
  const x1 = Math.round(Math.max(corners[0]!.x, corners[1]!.x));
  const y1 = Math.round(Math.max(corners[0]!.y, corners[1]!.y));
  const cmds: PlanCommand[] = [
    {
      type: 'add_rect_room',
      x_mm: x0,
      y_mm: y0,
      w_mm: x1 - x0,
      h_mm: y1 - y0,
      name: PARKING_ROOM_NAME,
      room_type: 'other',
      source: 'ai_estimate',
      level_id: ground,
    },
  ];
  const withPorch = apply(plan, cmds);
  if (!withPorch) throw new OpRefusal('no_space', 'The car porch does not fit there.');
  // The wide opening on the road side.
  const roadA = world(u0, v0);
  const roadB = world(u1, v0);
  const an = analysePlan(withPorch, ground);
  const road = [...an.walls.values()].find((wg) => {
    const pa = projectOnWall(wg, roadA);
    const pb = projectOnWall(wg, roadB);
    return Math.abs(pa.off) <= 2 && Math.abs(pb.off) <= 2 && wg.length_mm >= w - 2;
  });
  if (!road) throw new OpRefusal('no_space', 'The car porch does not fit there.');
  const mid = projectOnWall(road, { x: (roadA.x + roadB.x) / 2, y: (roadA.y + roadB.y) / 2 }).t;
  const width = Math.min(6_000, Math.floor(w - 200));
  ctx.numbers.push({
    value: width,
    unit: 'mm',
    source: 'the road side opening (the porch width less 100 mm at each end)',
    provenance: 'ai_estimate',
  });
  cmds.push({
    type: 'add_opening',
    opening: {
      wall_id: road.wall.id,
      kind: 'opening',
      offset_mm: Math.round(mid),
      width_mm: width,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'none',
      side: 1,
      source: 'ai_estimate',
    },
  });
  return {
    commands: cmds,
    summary: `Added a car porch for ${args.cars === 1 ? 'one car' : 'two cars'} at the road side, ${parkingSizeWords(args.cars, ctx.units === 'metric' ? 'm' : 'ft')} inside.`,
  };
}

// ---------------------------------------------------------------------------------------------
// set_room_finish

function roomFinishOp(
  args: Extract<RoomOpCall, { name: 'set_room_finish' }>['args'],
  ctx: Ctx,
): Done {
  const room = resolve(ctx, ctx.plan, args.room);
  const mat = PLAN_MATERIALS.find((m) => m.id === args.material_id && m.surface === args.surface);
  if (!mat) throw new OpRefusal('unsupported', "That finish is not in Tatva's list.");
  return {
    commands: [{ type: 'update_room', id: room.id, finishes: { [args.surface]: mat.id } }],
    summary: `${cap1(room.name)} ${args.surface === 'floor' ? 'floor' : 'walls'}: ${mat.label}. Other rooms and sizes do not change.`,
  };
}
