import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import { bounds, overlaps, type Point, pointInPolygon, rotatePoint } from '../../geometry';
import { analysePlan, type PlanAnalysis, signedArea } from '../analyse';
import { PlanCommandError } from '../errors';
import { nextPlanId } from '../model';
import { PartSpecError } from '../parts/errors';
import {
  furnitureBlocksFloor,
  doorSweeps,
  furnitureFootprint,
  pieceHasClearanceShortfall,
  insideRoom,
  roomAt,
} from './clearance';
import {
  CATALOGUE_COPY,
  type CatalogueFurnitureEntry,
  catalogueItem,
  cataloguePiece,
  type OwnFurnitureInput,
  ownItemProblem,
  ownPiece,
} from './catalogue';
import { genericFurniture, type GenericFurnitureItem } from './generic';

type Position = { x_mm: number; y_mm: number; rotation_deg: number };

/**
 * BF-090 furniture commands (D-BF-0904; REVIEW). Each runs through `applyPlanCommand`, so it is
 * one undo step and the furniture layer's lock applies. Locks: only a furniture lock refuses, that
 * is the piece's own `locked` flag (BF-070 has no furniture lock kind; a room lock never blocks
 * furniture inside that room). A refused command throws `FurnitureCommandError` with a reason and
 * leaves the plan unchanged.
 */
export type FurnitureCommand =
  | {
      type: 'add_furniture';
      /**
       * What to add: exactly one of a `GENERIC_FURNITURE` key, a verified catalogue product
       * (BF-092 / DS-035, D-BF-0921: the same command, so there is one placement path) or the
       * person's own item (a typed size, BF-092 D-BF-0924).
       */
      key?: string;
      catalogue?: CatalogueFurnitureEntry;
      own?: OwnFurnitureInput;
      room_id: string;
      id?: string;
      /** A position the engine worked out before (a preview); otherwise the engine places it. */
      at?: { x_mm: number; y_mm: number; rotation_deg: number };
    }
  | {
      type: 'move_furniture';
      id: string;
      /** An absolute centre, or a relative step (`by`). */
      to?: { x_mm: number; y_mm: number };
      by?: { dx_mm: number; dy_mm: number };
    }
  | { type: 'rotate_furniture'; id: string; rotation_deg: 0 | 90 | 180 | 270 }
  /**
   * MVP-T20: a new width and depth (mm) about the same centre, within `FURNITURE_RESIZE_MIN_MM` to
   * `FURNITURE_RESIZE_MAX_MM`. A catalogue product or a site-measured piece keeps its size.
   */
  | { type: 'resize_furniture'; id: string; width_mm: number; depth_mm: number }
  | { type: 'remove_furniture'; id: string }
  /** Lock or unlock one piece (never refused by its own lock: this is how it is unlocked). */
  | { type: 'set_furniture_lock'; id: string; locked: boolean };

export const FURNITURE_COMMAND_TYPES = [
  'add_furniture',
  'move_furniture',
  'rotate_furniture',
  'resize_furniture',
  'remove_furniture',
  'set_furniture_lock',
] as const;

export type FurnitureFailReason = 'no_space' | 'no_room' | 'locked' | 'unknown';

/** The words shown when a piece is locked. */
export const FURNITURE_LOCKED_MESSAGE = 'This piece is locked. Unlock it first.';

export interface FurnitureFailDetails {
  room_name?: string;
  label?: string;
  width_mm?: number;
  depth_mm?: number;
}

export class FurnitureCommandError extends PlanCommandError {
  readonly reason: FurnitureFailReason;
  readonly details: FurnitureFailDetails;
  constructor(reason: FurnitureFailReason, message: string, details: FurnitureFailDetails = {}) {
    super(message);
    this.name = 'FurnitureCommandError';
    this.reason = reason;
    this.details = details;
  }
}

/** The step a keyboard arrow moves a piece (the plan's snap step, 50 mm; a Tatva choice). */
export const FURNITURE_SNAP_MM = 50;

const RIGHT_ANGLES = [0, 90, 180, 270] as const;

/**
 * MVP-T20: the smallest and largest width or depth a piece can be resized to on the plan (mm). A
 * Tatva choice, not a cited standard: 100 mm is a small side table, 6000 mm a long sectional.
 */
export const FURNITURE_RESIZE_MIN_MM = 100;
export const FURNITURE_RESIZE_MAX_MM = 6000;

/** The size sources whose size is a fact the plan must not change (a product, a measurement). */
const FIXED_SIZE_SOURCES = new Set(['catalogue_listed', 'site_verified']);

/** The words when a resize is refused because the size is a fact. */
export const FURNITURE_FIXED_SIZE_MESSAGE =
  'This piece keeps its listed or measured size. Add your own item to use a different size.';

function needPiece(plan: PlanScene, id: string): PlanFurniture {
  const f = plan.furniture.find((x) => x.id === id);
  if (!f) throw new FurnitureCommandError('unknown', `No piece ${id}.`);
  if (f.locked) throw new FurnitureCommandError('locked', FURNITURE_LOCKED_MESSAGE);
  return f;
}

/** The plain message for a room with no free floor for a piece (mm; the screen uses the
 * person's units from the details). */
export function noSpaceMessage(
  roomName: string,
  item: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>,
) {
  return `There is not enough free floor in ${roomName} for a ${item.label}. It needs ${item.width_mm} x ${item.depth_mm} mm plus walking space.`;
}

/** A new placement record for a generic piece. */
export function genericPiece(
  item: GenericFurnitureItem,
  id: string,
  levelId: string,
  at: { x_mm: number; y_mm: number; rotation_deg: number },
): PlanFurniture {
  return {
    id,
    level_id: levelId,
    item: { kind: 'generic', ref: item.key, variant_ref: null, label: item.label },
    category: item.category,
    x_mm: Math.round(at.x_mm),
    y_mm: Math.round(at.y_mm),
    rotation_deg: at.rotation_deg,
    size: {
      width_mm: item.width_mm,
      depth_mm: item.depth_mm,
      height_mm: item.height_mm,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: item.front_access,
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
}

export type FurniturePlacement =
  | { ok: true; x_mm: number; y_mm: number; rotation_deg: number }
  | { ok: false; reason: 'no_space' | 'no_room'; message: string; details: FurnitureFailDetails };

/**
 * BF-091 (D-BF-0914): placement choices for words. `against` keeps only walls whose outward
 * direction (from the room into the wall) is this unit vector; `near` takes the free spot closest
 * to a point (beside another piece) instead of the first along the wall; `ignore` leaves one piece
 * out of the obstacles (the piece being moved or replaced).
 */
export interface PlaceOptions {
  against?: Point;
  near?: Point;
  ignore?: string;
  /**
   * IE-M1c (opt-in, off unless set): build the piece that would stand at a candidate spot, so the
   * search can prefer the first spot with no walking-space shortfall (PL-FURN-04) on that piece.
   * When no such spot exists, the first spot that passes the hard checks is returned as before.
   * Shortfalls stay warnings (D-BF-0901); this only changes which valid spot is chosen first.
   */
  preferClearance?: (at: { x_mm: number; y_mm: number; rotation_deg: number }) => PlanFurniture;
  /**
   * IE-M1d (opt-in, off unless set, and only with `preferClearance`): when no wall spot leaves
   * enough walking space, try spots away from the walls (a dining table in the middle of the
   * room), nearest the middle first, on a `FREE_STANDING_STEP_MM` grid in all four turns. The
   * first such spot with no shortfall wins; otherwise the wall result stands.
   */
  freeStanding?: boolean;
}

/** IE-M1d: grid step of the free-standing search. */
export const FREE_STANDING_STEP_MM = 100;
/** IE-M1d: most free-standing spots checked for walking space, so one search stays bounded. */
export const FREE_STANDING_MAX_CHECKS = 400;

/** IE-M1c: true when the piece, added to the plan, has no walking-space shortfall of its own. */
function clearAround(plan: PlanScene, piece: PlanFurniture, an: PlanAnalysis): boolean {
  // Only this piece's own walking space is checked (not every piece on the level).
  return !pieceHasClearanceShortfall(plan, piece, an);
}

/**
 * Where a piece goes in a room (sub-task 9): against the longest free wall first (the room's floor
 * edges that run along the plan axes, longest first), its back to the wall and its front facing
 * into the room, at the first position along the wall (in 50 mm steps) where the footprint is
 * inside the room and clear of other floor-standing pieces and of door sweeps.
 */
export function placeFurniture(
  plan: PlanScene,
  item: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>,
  roomId: string,
  analysis?: PlanAnalysis,
  opts: PlaceOptions = {},
): FurniturePlacement {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room)
    return {
      ok: false,
      reason: 'no_room',
      message: 'Choose a room first.',
      details: { label: item.label },
    };
  const an = analysis ?? analysePlan(plan, room.level_id);
  const g = an.rooms.find((x) => x.room.id === roomId);
  const floor = g && (g.inner_polygon.length >= 3 ? g.inner_polygon : g.polygon);
  const details = {
    room_name: room.name,
    label: item.label,
    width_mm: item.width_mm,
    depth_mm: item.depth_mm,
  };
  if (!g || !floor || floor.length < 3)
    return {
      ok: false,
      reason: 'no_room',
      message: `${room.name} is not closed by walls, so Tatva cannot place furniture in it yet.`,
      details,
    };
  const others = plan.furniture
    .filter((f) => f.level_id === room.level_id && furnitureBlocksFloor(f) && f.id !== opts.ignore)
    .map(furnitureFootprint);
  const sweeps = doorSweeps(an).map((s) => s.poly);
  const ccw = signedArea(floor) > 0;
  let best: { x_mm: number; y_mm: number; rotation_deg: number; dist: number } | null = null;
  let firstValid: { x_mm: number; y_mm: number; rotation_deg: number } | null = null;
  const edges = floor
    .map((p, i) => {
      const q = floor[(i + 1) % floor.length]!;
      return { p, q, len: Math.hypot(q.x - p.x, q.y - p.y), i };
    })
    .filter((e) => e.len >= item.width_mm)
    .sort((a, b) => b.len - a.len || a.i - b.i);
  for (const e of edges) {
    const u = { x: (e.q.x - e.p.x) / e.len, y: (e.q.y - e.p.y) / e.len };
    // Inward normal: left of the edge on a counter-clockwise ring (y down flips the sense).
    let n: Point = ccw ? { x: -u.y, y: u.x } : { x: u.y, y: -u.x };
    const mid = { x: (e.p.x + e.q.x) / 2 + n.x * 5, y: (e.p.y + e.q.y) / 2 + n.y * 5 };
    if (!pointInPolygon(mid, floor)) n = { x: -n.x, y: -n.y };
    const rot = RIGHT_ANGLES.find((a) => {
      const front = rotatePoint({ x: 0, y: 1 }, a);
      return Math.abs(front.x - n.x) < 1e-6 && Math.abs(front.y - n.y) < 1e-6;
    });
    if (rot === undefined) continue;
    if (opts.against && Math.abs(-n.x - opts.against.x) + Math.abs(-n.y - opts.against.y) > 1e-6)
      continue;
    for (let t = item.width_mm / 2; t <= e.len - item.width_mm / 2 + 0.5; t += FURNITURE_SNAP_MM) {
      const c = {
        x_mm: e.p.x + u.x * t + n.x * (item.depth_mm / 2),
        y_mm: e.p.y + u.y * t + n.y * (item.depth_mm / 2),
        rotation_deg: rot,
      };
      const poly = furnitureFootprint({
        ...c,
        size: { width_mm: item.width_mm, depth_mm: item.depth_mm },
      });
      if (!insideRoom(poly, g)) continue;
      if (others.some((o) => overlaps(poly, o))) continue;
      if (sweeps.some((s) => overlaps(poly, s))) continue;
      const spot = { x_mm: Math.round(c.x_mm), y_mm: Math.round(c.y_mm), rotation_deg: rot };
      if (opts.preferClearance && !opts.near) {
        if (clearAround(plan, opts.preferClearance(spot), an)) return { ok: true, ...spot };
        firstValid ??= spot;
        continue;
      }
      if (!opts.near) return { ok: true, ...spot };
      const dist = Math.hypot(spot.x_mm - opts.near.x, spot.y_mm - opts.near.y);
      if (!best || dist < best.dist - 1e-6) best = { ...spot, dist };
    }
  }
  if (best) return { ok: true, x_mm: best.x_mm, y_mm: best.y_mm, rotation_deg: best.rotation_deg };
  if (opts.freeStanding && opts.preferClearance && !opts.near) {
    const free = freeStandingSpot(item, floor, g, others, sweeps, (spot) =>
      clearAround(plan, opts.preferClearance!(spot), an),
    );
    if (free) return { ok: true, ...free };
  }
  if (firstValid) return { ok: true, ...firstValid };
  return { ok: false, reason: 'no_space', message: noSpaceMessage(room.name, item), details };
}

/**
 * IE-M1d: the first spot away from the walls with no walking-space shortfall, nearest the middle
 * of the room's box first (then by turn), or null. Same hard checks as the wall search.
 */
function freeStandingSpot(
  item: Pick<GenericFurnitureItem, 'width_mm' | 'depth_mm'>,
  floor: readonly Point[],
  g: Parameters<typeof insideRoom>[1],
  others: readonly ReturnType<typeof furnitureFootprint>[],
  sweeps: readonly ReturnType<typeof furnitureFootprint>[],
  clear: (spot: { x_mm: number; y_mm: number; rotation_deg: number }) => boolean,
): { x_mm: number; y_mm: number; rotation_deg: number } | null {
  const b = bounds(floor);
  const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const spots: { x_mm: number; y_mm: number; rotation_deg: number; d: number }[] = [];
  const step = FREE_STANDING_STEP_MM;
  for (let x = Math.ceil(b.minX / step) * step; x <= b.maxX; x += step)
    for (let y = Math.ceil(b.minY / step) * step; y <= b.maxY; y += step)
      for (const rotation_deg of RIGHT_ANGLES)
        spots.push({ x_mm: x, y_mm: y, rotation_deg, d: Math.hypot(x - mid.x, y - mid.y) });
  spots.sort(
    (p, q) => p.d - q.d || p.rotation_deg - q.rotation_deg || p.x_mm - q.x_mm || p.y_mm - q.y_mm,
  );
  let checks = 0;
  for (const s of spots) {
    const spot = { x_mm: s.x_mm, y_mm: s.y_mm, rotation_deg: s.rotation_deg };
    const poly = furnitureFootprint({
      ...spot,
      size: { width_mm: item.width_mm, depth_mm: item.depth_mm },
    });
    if (!insideRoom(poly, g)) continue;
    if (others.some((o) => overlaps(poly, o))) continue;
    if (sweeps.some((sw) => overlaps(poly, sw))) continue;
    if (clear(spot)) return spot;
    if (++checks >= FREE_STANDING_MAX_CHECKS) return null;
  }
  return null;
}

/** True when the piece stands fully inside one room's floor. */
function insideSomeRoom(plan: PlanScene, f: PlanFurniture, an?: PlanAnalysis): boolean {
  const a = an ?? analysePlan(plan, f.level_id);
  const room = roomAt(a, { x: f.x_mm, y: f.y_mm });
  return room !== null && insideRoom(furnitureFootprint(f), room);
}

/**
 * Moving or turning a piece that stands inside a room may not take it through a wall or out of
 * the room (it stops at the wall, D-BF-0905). A piece that was already outside every room (an old
 * file) may still move, so it can be brought back in.
 */
function keepInside(plan: PlanScene, before: PlanFurniture, after: PlanFurniture): void {
  const an = analysePlan(plan, before.level_id);
  if (insideSomeRoom(plan, before, an) && !insideSomeRoom(plan, after, an))
    throw new FurnitureCommandError(
      'no_space',
      `The ${before.item.label} does not fit there. It would go through a wall.`,
      { label: before.item.label, width_mm: before.size.width_mm, depth_mm: before.size.depth_mm },
    );
}

/**
 * A turned piece that now pokes through a wall is slid back into its room by the overflow
 * (along x and y, against the room's outer box), so a bed turned beside a wall stays in the room.
 * Returns the piece unchanged when there is no room or the slide does not help.
 */
/**
 * AHS-P02.5: a piece whose footprint changed, nudged back inside its room as `resize_furniture`
 * does, or refused when it cannot fit. Shared so part commands place pieces the same way.
 */
export function fitChangedPiece(
  plan: PlanScene,
  before: PlanFurniture,
  after: PlanFurniture,
): PlanFurniture {
  const fitted = nudgeInside(plan, before, after);
  keepInside(plan, before, fitted);
  return fitted;
}

/** True when a piece's size is a maker's or a measured size that edits must keep. */
export const isFixedSize = (f: PlanFurniture) => FIXED_SIZE_SOURCES.has(f.size.source);

function nudgeInside(plan: PlanScene, before: PlanFurniture, after: PlanFurniture): PlanFurniture {
  const an = analysePlan(plan, before.level_id);
  const room = roomAt(an, { x: before.x_mm, y: before.y_mm });
  if (!room || insideRoom(furnitureFootprint(after), room)) return after;
  const floor = room.inner_polygon.length >= 3 ? room.inner_polygon : (room.polygon ?? []);
  if (floor.length < 3) return after;
  const fb = bounds(floor);
  const pb = bounds(furnitureFootprint(after));
  const dx = pb.minX < fb.minX ? fb.minX - pb.minX : pb.maxX > fb.maxX ? fb.maxX - pb.maxX : 0;
  const dy = pb.minY < fb.minY ? fb.minY - pb.minY : pb.maxY > fb.maxY ? fb.maxY - pb.maxY : 0;
  const slid = { ...after, x_mm: Math.round(after.x_mm + dx), y_mm: Math.round(after.y_mm + dy) };
  return insideRoom(furnitureFootprint(slid), room) ? slid : after;
}

export function applyFurnitureCommand(plan: PlanScene, c: FurnitureCommand): PlanScene {
  switch (c.type) {
    case 'add_furniture': {
      const asked = [c.key, c.catalogue, c.own].filter((x) => x !== undefined).length;
      if (asked !== 1)
        throw new FurnitureCommandError('unknown', 'Tatva does not know that piece.');
      let size: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>;
      let make: (id: string, levelId: string, at: Position) => PlanFurniture;
      if (c.catalogue) {
        const e = c.catalogue;
        if (!e.verified) throw new FurnitureCommandError('unknown', CATALOGUE_COPY.demo_only);
        if (![e.width_mm, e.depth_mm, e.height_mm].every((n) => n >= 10 && n <= 20_000))
          throw new FurnitureCommandError('unknown', CATALOGUE_COPY.unknown);
        size = catalogueItem(e);
        make = (id, levelId, at) => cataloguePiece(e, id, levelId, at);
      } else if (c.own) {
        const own = c.own;
        const problem = ownItemProblem(own);
        if (problem) throw new FurnitureCommandError('unknown', problem);
        size = { label: own.label.trim(), width_mm: own.width_mm, depth_mm: own.depth_mm };
        make = (id, levelId, at) => ownPiece(own, id, levelId, at);
      } else {
        const item = genericFurniture(c.key!);
        if (!item) throw new FurnitureCommandError('unknown', 'Tatva does not know that piece.');
        size = item;
        make = (id, levelId, at) => genericPiece(item, id, levelId, at);
      }
      const room = plan.rooms.find((r) => r.id === c.room_id);
      if (!room) throw new FurnitureCommandError('no_room', 'Choose a room first.');
      const at = c.at ?? placeFurniture(plan, size, c.room_id);
      if ('ok' in at && !at.ok) throw new FurnitureCommandError(at.reason, at.message, at.details);
      const pos = at as Position;
      const id = c.id ?? nextPlanId(plan, 'f');
      if (plan.furniture.some((f) => f.id === id))
        throw new FurnitureCommandError('unknown', `Duplicate id ${id}.`);
      return { ...plan, furniture: [...plan.furniture, make(id, room.level_id, pos)] };
    }
    case 'move_furniture': {
      const f = needPiece(plan, c.id);
      const x = c.to ? c.to.x_mm : f.x_mm + (c.by?.dx_mm ?? 0);
      const y = c.to ? c.to.y_mm : f.y_mm + (c.by?.dy_mm ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw new FurnitureCommandError('unknown', 'That is not a position on the plan.');
      if (Math.round(x) === f.x_mm && Math.round(y) === f.y_mm) return plan;
      const moved = { ...f, x_mm: Math.round(x), y_mm: Math.round(y) };
      keepInside(plan, f, moved);
      return { ...plan, furniture: plan.furniture.map((p) => (p.id === c.id ? moved : p)) };
    }
    case 'rotate_furniture': {
      const f = needPiece(plan, c.id);
      if (!RIGHT_ANGLES.includes(c.rotation_deg))
        throw new FurnitureCommandError('unknown', 'A piece turns in quarter turns only.');
      if (f.rotation_deg === c.rotation_deg) return plan;
      const turned = nudgeInside(plan, f, { ...f, rotation_deg: c.rotation_deg });
      keepInside(plan, f, turned);
      return { ...plan, furniture: plan.furniture.map((p) => (p.id === c.id ? turned : p)) };
    }
    case 'resize_furniture': {
      const f = needPiece(plan, c.id);
      const ok = (n: number) =>
        Number.isInteger(n) && n >= FURNITURE_RESIZE_MIN_MM && n <= FURNITURE_RESIZE_MAX_MM;
      if (!ok(c.width_mm) || !ok(c.depth_mm))
        throw new FurnitureCommandError(
          'unknown',
          `Width and depth go from ${FURNITURE_RESIZE_MIN_MM} to ${FURNITURE_RESIZE_MAX_MM} mm, in whole millimetres.`,
        );
      if (FIXED_SIZE_SOURCES.has(f.size.source))
        throw new FurnitureCommandError('unknown', FURNITURE_FIXED_SIZE_MESSAGE);
      // AHS-P02.5: a piece with a part spec changes size through its params, never a stretch.
      if (f.part_spec)
        throw new PartSpecError(
          'part.use_edit_params',
          'This piece is made of parts. Change its sizes with edit_part_params.',
        );
      if (f.size.width_mm === c.width_mm && f.size.depth_mm === c.depth_mm) return plan;
      const sized: PlanFurniture = {
        ...f,
        size: {
          ...f.size,
          width_mm: c.width_mm,
          depth_mm: c.depth_mm,
          // A standard or template size the person changed is now their own size.
          source: 'user',
          note: f.size.source === 'user' ? f.size.note : 'Resized on the plan',
        },
      };
      const fitted = nudgeInside(plan, f, sized);
      keepInside(plan, f, fitted);
      return { ...plan, furniture: plan.furniture.map((p) => (p.id === c.id ? fitted : p)) };
    }
    case 'set_furniture_lock': {
      const f = plan.furniture.find((x) => x.id === c.id);
      if (!f) throw new FurnitureCommandError('unknown', `No piece ${c.id}.`);
      if (f.locked === c.locked) return plan;
      return {
        ...plan,
        furniture: plan.furniture.map((p) => (p.id === c.id ? { ...p, locked: c.locked } : p)),
      };
    }
    case 'remove_furniture': {
      needPiece(plan, c.id);
      return { ...plan, furniture: plan.furniture.filter((p) => p.id !== c.id) };
    }
  }
}

/** The next quarter turn clockwise from a piece's rotation. */
export function nextQuarterTurn(rotation: number): 0 | 90 | 180 | 270 {
  const r = (((Math.round(rotation / 90) * 90 + 90) % 360) + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}
