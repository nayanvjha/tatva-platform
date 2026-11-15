import type { PlanBrief, PlanOpening, PlanScene } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan, type PlanAnalysis, projectOnWall } from '../analyse';
import {
  DOOR_HEIGHT,
  DOOR_WIDTH,
  isHabitable,
  parkingCarsOf,
  parkingClearWidth,
  type PlanRoomKey,
  VENTILATOR,
  WINDOW_DEFAULT,
  WINDOW_FLOOR_RATIO,
} from '../india';
import { provenance } from '../model';
import type { ProgrammeRoom } from './programme';

/**
 * Access and openings for generator v2 (DS-019 sub-task 8).
 *
 * `planAccess` decides which room is entered from which, before any wall exists, so the search
 * can drop layouts where a room cannot be reached. Strict access goes only through the foyer,
 * living, dining or a passage (a kitchen may lead to its utility or store, a bedroom only to its
 * own bathroom). When that leaves a room out, a relaxed pass lets any room that is not a bathroom
 * lead on, and the score says so.
 *
 * `placeOpenings` then puts a door or opening on the longest shared wall of every link, the main
 * door on the entrance side of the entry room, windows on outside walls of habitable rooms and the
 * kitchen (sized to one eighth of the floor, HBC 2017), and ventilators in bathrooms, utility and
 * store, as v1 does.
 */

export const PASSAGE_ID = 'passage';
/** The widest opening a plan may hold (`PlanOpening.width_mm` in the contract). */
const OPENING_MAX_MM = 6_000;

export interface AccessRoom {
  id: string;
  key: PlanRoomKey;
  attachedTo: string | null;
  habitable: boolean;
}

export interface AccessPlan {
  entry: string | null;
  /** [child, parent]: the child is entered from the parent. */
  links: [string, string][];
  relaxed: boolean;
  unreachable: string[];
}

/** Which parent a room prefers to be entered from, best first (Tatva assumption, as v1's ACCESS). */
const PARENT_RANK: Partial<Record<PlanRoomKey, PlanRoomKey[]>> = {
  living: ['foyer'],
  dining: ['living', 'foyer', 'passage'],
  kitchen: ['dining', 'living', 'passage', 'foyer'],
  utility: ['kitchen', 'passage', 'dining'],
  store: ['kitchen', 'passage', 'dining', 'living'],
  pooja: ['living', 'dining', 'foyer', 'passage'],
  balcony: ['living', 'dining', 'passage'],
  bath_common: ['passage', 'foyer', 'living', 'dining'],
  master_bedroom: ['passage', 'living', 'dining', 'foyer'],
  bedroom: ['passage', 'living', 'dining', 'foyer'],
  kids_bedroom: ['passage', 'living', 'dining', 'foyer'],
  study: ['passage', 'living', 'foyer', 'dining'],
  passage: ['living', 'dining', 'foyer'],
};

const HALLS: PlanRoomKey[] = ['foyer', 'living', 'dining', 'passage'];
const isBath = (r: AccessRoom) => r.key === 'bath_attached' || r.key === 'bath_common';

function strictExpands(parent: AccessRoom, child: AccessRoom): boolean {
  if (child.attachedTo) return child.attachedTo === parent.id;
  if (HALLS.includes(parent.key)) return true;
  if (parent.key === 'kitchen') return child.key === 'utility' || child.key === 'store';
  return false;
}

function relaxedExpands(parent: AccessRoom, child: AccessRoom): boolean {
  if (child.attachedTo) return child.attachedTo === parent.id;
  // BF-044: the car porch never leads into the home's rooms.
  return !isBath(parent) && parent.key !== 'parking';
}

/** BF-044: the halls a car porch may have a door into, best first (Tatva assumption). */
const PORCH_PARENTS: PlanRoomKey[] = ['foyer', 'living', 'dining', 'passage'];

/** Least shared wall for a door between two rooms: the door width and 200 mm of wall. */
export function doorNeed(a: AccessRoom, b: AccessRoom | null, elders: boolean): number {
  if (!b) return DOOR_WIDTH.main + 300;
  // A corridor opens to a hall room through a plain opening (no door leaf): 800 mm and walls.
  if (
    (a.key === 'passage' && HALLS.includes(b.key)) ||
    (b.key === 'passage' && HALLS.includes(a.key))
  )
    return 1_000;
  const habitable = a.habitable || b.habitable;
  return (habitable ? DOOR_WIDTH.habitable : DOOR_WIDTH.wet) + 200 + (elders ? 100 : 0);
}

/**
 * `entryId` (DS-021): the room the floor is entered from when it is not a main door (an upper
 * floor is entered from its stair hall); absent, the foyer or living room on the entrance side.
 */
export function planAccess(
  rooms: readonly AccessRoom[],
  touch: (a: string, b: string) => number,
  entrance: (a: string) => number,
  elders: boolean,
  entryId?: string,
): AccessPlan {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const entry =
    entryId !== undefined
      ? byId.get(entryId)
      : (rooms.find((r) => r.key === 'foyer' && entrance(r.id) >= doorNeed(r, null, elders)) ??
        rooms.find((r) => r.key === 'living' && entrance(r.id) >= doorNeed(r, null, elders)));
  if (!entry)
    return { entry: null, links: [], relaxed: false, unreachable: rooms.map((r) => r.id) };
  const seen = new Set([entry.id]);
  // BF-044: the car porch is reached from the road through its own opening.
  const porches = rooms.filter((r) => r.key === 'parking');
  for (const r of porches) seen.add(r.id);
  const links: [string, string][] = [];
  let relaxed = false;
  const pass = (
    expands: (p: AccessRoom, c: AccessRoom) => boolean,
    only?: (c: AccessRoom) => boolean,
  ): boolean => {
    let added = false;
    let changed = true;
    while (changed) {
      changed = false;
      for (const child of rooms) {
        if (seen.has(child.id) || (only && !only(child))) continue;
        const rank = PARENT_RANK[child.key] ?? [];
        let best: { id: string; r: number; len: number } | null = null;
        for (const pid of seen) {
          const parent = byId.get(pid)!;
          if (!expands(parent, child)) continue;
          const len = touch(child.id, pid);
          if (len < doorNeed(child, parent, elders)) continue;
          const ri = rank.indexOf(parent.key);
          const r = ri < 0 ? 50 : ri;
          if (
            !best ||
            r < best.r ||
            (r === best.r &&
              (len > best.len + 1 || (Math.abs(len - best.len) <= 1 && pid < best.id)))
          )
            best = { id: pid, r, len };
        }
        if (best) {
          seen.add(child.id);
          links.push([child.id, best.id]);
          changed = true;
          added = true;
        }
      }
    }
    return added;
  };
  // Halls first (foyer, living, dining, corridor), so rooms prefer the corridor when it is there.
  pass(strictExpands, (c) => HALLS.includes(c.key));
  pass(strictExpands);
  if (seen.size < rooms.length) {
    if (pass(relaxedExpands)) relaxed = true;
  }
  // BF-044: a door from the porch into the foyer, living room, dining or passage when it shares
  // a wall long enough for one (`doorNeed`); otherwise the porch opens only to the road.
  for (const porch of porches) {
    let best: { id: string; r: number; len: number } | null = null;
    for (const pid of seen) {
      const parent = byId.get(pid)!;
      const r = PORCH_PARENTS.indexOf(parent.key);
      if (r < 0) continue;
      const len = touch(porch.id, pid);
      if (len < doorNeed(porch, parent, elders)) continue;
      if (!best || r < best.r || (r === best.r && (len > best.len + 1 || pid < best.id)))
        best = { id: pid, r, len };
    }
    if (best) links.push([porch.id, best.id]);
  }
  return {
    entry: entry.id,
    links,
    relaxed,
    unreachable: rooms.filter((r) => !seen.has(r.id)).map((r) => r.id),
  };
}

export interface Shared {
  wall_id: string;
  t0: number;
  t1: number;
  p: Point;
  q: Point;
}

export function sharedEdges(an: PlanAnalysis, roomA: string, roomB: string | null): Shared[] {
  const fa = an.rooms.find((r) => r.room.id === roomA)?.face;
  if (fa === null || fa === undefined) return [];
  const fb = roomB === null ? -1 : an.rooms.find((r) => r.room.id === roomB)?.face;
  if (fb === null || fb === undefined) return [];
  return an.edges
    .filter(
      (e) => (e.faces[0] === fa && e.faces[1] === fb) || (e.faces[1] === fa && e.faces[0] === fb),
    )
    .map((e) => ({ wall_id: e.wall_id, t0: e.t0, t1: e.t1, p: e.p, q: e.q }))
    .sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0) || (a.wall_id < b.wall_id ? -1 : 1) || a.t0 - b.t0);
}

export interface OpeningsResult {
  scene: PlanScene;
  /** Links that could not get a door (the layout is then not returned). */
  failed: string[];
}

/** DS-021 options; absent, DS-019's behaviour. */
export interface OpeningOptions {
  /** False on an upper floor: its entry room (the stair hall) has no outside door. */
  mainDoor?: boolean;
  /** Where a room's doors may go (the stair hall's landing edges): a link that involves the room
   * gets its door only on the parts of the shared wall along these segments. */
  doorSegs?: ReadonlyMap<string, readonly [Point, Point][]>;
}

/** The parts of a shared wall piece that lie along any of `segs` (2 mm slack). */
export function restrictShared(s: Shared, segs: readonly [Point, Point][]): Shared[] {
  const dx = s.q.x - s.p.x;
  const dy = s.q.y - s.p.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return [];
  const ux = dx / len;
  const uy = dy / len;
  const out: Shared[] = [];
  for (const [a, b] of segs) {
    const off = (pt: Point) => Math.abs((pt.x - s.p.x) * uy - (pt.y - s.p.y) * ux);
    if (off(a) > 2 || off(b) > 2) continue;
    const ta = (a.x - s.p.x) * ux + (a.y - s.p.y) * uy;
    const tb = (b.x - s.p.x) * ux + (b.y - s.p.y) * uy;
    const lo = Math.max(0, Math.min(ta, tb));
    const hi = Math.min(len, Math.max(ta, tb));
    if (hi - lo < 1) continue;
    const k = (s.t1 - s.t0) / len;
    out.push({
      wall_id: s.wall_id,
      t0: s.t0 + lo * k,
      t1: s.t0 + hi * k,
      p: { x: s.p.x + ux * lo, y: s.p.y + uy * lo },
      q: { x: s.p.x + ux * hi, y: s.p.y + uy * hi },
    });
  }
  return out.sort((x, y) => y.t1 - y.t0 - (x.t1 - x.t0) || x.t0 - y.t0);
}

export function placeOpenings(
  plan: PlanScene,
  rooms: readonly (ProgrammeRoom | AccessRoom)[],
  access: AccessPlan,
  brief: PlanBrief,
  entranceDir: Point,
  options: OpeningOptions = {},
): OpeningsResult {
  const an = analysePlan(plan);
  const keyOf = new Map(rooms.map((r) => [r.id, r.key]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const openings: PlanOpening[] = [];
  const failed: string[] = [];
  let n = 1;
  const elders = brief.priorities.includes('elders');
  const anchor = (id: string) => {
    const r = plan.rooms.find((x) => x.id === id)!;
    return { x: r.anchor.x_mm, y: r.anchor.y_mm };
  };
  const overlapsExisting = (wall: string, lo: number, hi: number) =>
    openings.some(
      (o) =>
        o.wall_id === wall &&
        o.offset_mm + o.width_mm / 2 + 100 > lo &&
        o.offset_mm - o.width_mm / 2 - 100 < hi,
    );
  const add = (
    roomId: string,
    s: Shared,
    kind: PlanOpening['kind'],
    width: number,
    height: number,
    sill: number,
    swing: PlanOpening['swing'],
    minWidth = Math.min(width, 600),
  ): boolean => {
    const len = s.t1 - s.t0;
    // Never wider than the contract allows: a large room's window area is split across walls
    // (int-7: a 6400 mm upper-floor window made the chosen design fail to save).
    const wdt = Math.floor(Math.min(width, len - 200, OPENING_MAX_MM) / 10) * 10;
    if (wdt < minWidth) return false;
    // Centre on the shared piece; slide along it when another opening is in the way.
    const centres = [0, -0.25, 0.25, -0.4, 0.4].map((f) => Math.round((s.t0 + s.t1) / 2 + f * len));
    for (const off of centres) {
      if (off - wdt / 2 < s.t0 + 100 || off + wdt / 2 > s.t1 - 100) continue;
      if (overlapsExisting(s.wall_id, off - wdt / 2, off + wdt / 2)) continue;
      const w = an.walls.get(s.wall_id)!;
      openings.push({
        id: `${kind === 'window' ? 'win' : 'door'}${n++}`,
        wall_id: s.wall_id,
        kind,
        offset_mm: off,
        width_mm: wdt,
        height_mm: height,
        sill_mm: sill,
        swing,
        side: projectOnWall(w, anchor(roomId)).off >= 0 ? 1 : -1,
        provenance: provenance('ai_estimate', wdt, { confidence: 0.5 }),
      });
      return true;
    }
    return false;
  };

  const facesEntrance = (s: Shared, c: Point) => {
    const dx = s.q.x - s.p.x;
    const dy = s.q.y - s.p.y;
    const l = Math.hypot(dx, dy) || 1;
    const nrm = { x: dy / l, y: -dx / l };
    const mid = { x: (s.p.x + s.q.x) / 2, y: (s.p.y + s.q.y) / 2 };
    const out = (mid.x - c.x) * nrm.x + (mid.y - c.y) * nrm.y >= 0 ? nrm : { x: -nrm.x, y: -nrm.y };
    return out.x * entranceDir.x + out.y * entranceDir.y >= 0.7;
  };
  // Main door on the entrance side of the entry room.
  if (access.entry && options.mainDoor !== false) {
    const outside = sharedEdges(an, access.entry, null).filter((s) =>
      facesEntrance(s, anchor(access.entry!)),
    );
    if (
      !outside.some((s) =>
        add(access.entry!, s, 'door', DOOR_WIDTH.main, DOOR_HEIGHT.habitable, 0, 'left', 900),
      )
    )
      failed.push(`main door into ${access.entry}`);
  }

  // BF-044: the car porch's road side is a wide opening (no door leaf, no swing), at least the
  // bay width for its cars, on its outside wall facing the entrance side.
  const cars = Math.max(1, parkingCarsOf(brief));
  for (const r of rooms.filter((x) => x.key === 'parking')) {
    const need = parkingClearWidth(cars);
    const road = sharedEdges(an, r.id, null).filter((s) => facesEntrance(s, anchor(r.id)));
    if (!road.some((s) => add(r.id, s, 'opening', need, DOOR_HEIGHT.habitable, 0, 'none', need)))
      failed.push(`road opening of ${r.id}`);
  }

  // A door or opening for every access link.
  const linked = new Set<string>();
  for (const [child, parent] of access.links) {
    linked.add([child, parent].sort().join('|'));
    const ck = keyOf.get(child)!;
    const pk = keyOf.get(parent)!;
    const c = roomById.get(child)!;
    const p = roomById.get(parent)!;
    const segs = options.doorSegs?.get(child) ?? options.doorSegs?.get(parent);
    const shared = segs
      ? sharedEdges(an, child, parent).flatMap((x) => restrictShared(x, segs))
      : sharedEdges(an, child, parent);
    const pair = new Set([ck, pk]);
    const habitable = c.habitable || p.habitable;
    const doorW = (habitable ? DOOR_WIDTH.habitable : DOOR_WIDTH.wet) + (elders ? 100 : 0);
    const doorH = habitable ? DOOR_HEIGHT.habitable : DOOR_HEIGHT.wet;
    let ok = false;
    for (const s of shared) {
      if (pair.has('passage') && (pair.has('living') || pair.has('dining') || pair.has('foyer')))
        ok = add(child, s, 'opening', 1_000, DOOR_HEIGHT.habitable, 0, 'none', 800);
      else if (pair.has('living') && pair.has('dining'))
        ok = add(child, s, 'opening', 1_500, DOOR_HEIGHT.habitable, 0, 'none', 900);
      else if (pair.has('kitchen') && pair.has('dining') && brief.kitchen === 'open')
        ok = add(child, s, 'opening', 1_800, DOOR_HEIGHT.habitable, 0, 'none', 900);
      else if (ck === 'balcony')
        ok = add(child, s, 'door', 1_500, DOOR_HEIGHT.habitable, 0, 'sliding', 900);
      if (!ok) ok = add(child, s, 'door', doorW, doorH, 0, 'left', doorW);
      if (ok) break;
    }
    if (!ok) failed.push(`${child} from ${parent}`);
  }
  // An open kitchen also opens wide to the dining area when they touch.
  const kitchen = rooms.find((r) => r.key === 'kitchen');
  const dining = rooms.find((r) => r.key === 'dining');
  if (
    brief.kitchen === 'open' &&
    kitchen &&
    dining &&
    !linked.has([kitchen.id, dining.id].sort().join('|'))
  ) {
    const s = sharedEdges(an, kitchen.id, dining.id)[0];
    if (s) add(kitchen.id, s, 'opening', 1_800, DOOR_HEIGHT.habitable, 0, 'none', 900);
  }

  // Windows and ventilators on outside walls.
  for (const g of an.rooms) {
    const k = keyOf.get(g.room.id);
    if (!k || k === 'passage' || k === 'balcony' || !g.polygon) continue;
    const outside = sharedEdges(an, g.room.id, null);
    if (!outside.length) continue;
    if (isHabitable(g.room.type) || g.room.type === 'kitchen') {
      const need = (g.net_area_mm2 * WINDOW_FLOOR_RATIO) / WINDOW_DEFAULT.height_mm;
      let left = Math.max(900, Math.ceil(need / 50) * 50);
      const sill =
        g.room.type === 'kitchen' ? WINDOW_DEFAULT.kitchen_sill_mm : WINDOW_DEFAULT.sill_mm;
      for (const s of outside) {
        if (left <= 0) break;
        const before = openings.length;
        if (add(g.room.id, s, 'window', left, WINDOW_DEFAULT.height_mm, sill, 'none', 600))
          left -= openings[before]!.width_mm;
      }
    } else if (g.room.type === 'bathroom' || g.room.type === 'utility' || k === 'store') {
      outside.some((s) =>
        add(
          g.room.id,
          s,
          'window',
          VENTILATOR.width_mm,
          VENTILATOR.height_mm,
          VENTILATOR.sill_mm,
          'none',
          VENTILATOR.width_mm,
        ),
      );
    }
  }
  return { scene: { ...plan, openings }, failed };
}
