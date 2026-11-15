import type { PlanBrief, PlanOpening, PlanScene, PlanWall, RoomType } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis, projectOnWall } from './analyse';
import {
  createBlankPlan,
  DEFAULT_LEVEL_ID,
  EXTERIOR_WALL_MM,
  INTERIOR_WALL_MM,
  planLength,
  provenance,
} from './model';
import {
  DOOR_HEIGHT,
  DOOR_WIDTH,
  isHabitable,
  PARKING_BAY,
  PARKING_ROOM_ID,
  PARKING_ROOM_NAME,
  parkingClearWidth,
  PASSAGE_MM,
  type PlanRoomKey,
  ROOM_TABLE,
  typologyTargetMm2,
  VENTILATOR,
  WINDOW_DEFAULT,
  WINDOW_FLOOR_RATIO,
} from './india';

/**
 * Deterministic plan generator (spec §8.2). Not a learned model and not a language model: the
 * brief is turned into a room list from the India room table, rooms are zoned into bands (public
 * at the entrance side, service, then private), each band is sliced in proportion to target
 * areas on a 50 mm step, walls are built from the room rectangles (a shared edge is one interior
 * wall), and doors and windows are placed by fixed rules. The same brief always gives the same
 * plans. Each stage reports itself so the editor can show real progress (spec §12).
 *
 * The entrance side is y = 0 (the top of the plan). `facing` in the brief says which compass
 * direction that side faces; when it is null nothing is assumed about orientation.
 */

export type GenerationStage =
  | 'reading_brief'
  | 'zoning'
  | 'sizing_rooms'
  | 'building_walls'
  | 'placing_doors_windows'
  | 'checking';

export interface GeneratedVariant {
  key: 'A' | 'B' | 'C';
  title: string;
  description: string;
  scene: PlanScene;
}

export type GenerateResult =
  { ok: true; variants: GeneratedVariant[] } | { ok: false; reason: string; suggestion: string };

interface Cell {
  key: PlanRoomKey;
  /** Room instance id: cells with the same id are one room (the passage is two rectangles). */
  room: string;
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
}

const STEP = 50;
const snap = (v: number) => Math.round(v / STEP) * STEP;

export interface RoomReq {
  key: PlanRoomKey;
  id: string;
  name: string;
  attachedTo?: string;
  /** BF-044: the elders' bedroom. */
  elders?: true;
}

/** BF-044: the elders' bedroom name (UX words). */
export const ELDERS_BEDROOM_NAME = "Elders' bedroom";

/**
 * BF-044: the bedroom ids that get an attached bathroom, in order. Absent `attached`: the fixed
 * rule (bedrooms in order while more than one bathroom remains; the last is common), unchanged.
 * With `attached`: exactly that many, master bedroom first, then the elders' bedroom, then the
 * rest in order (D-BF-0444).
 */
export function attachOrder(
  bedIds: readonly string[],
  bathrooms: number,
  attached: number | undefined,
  eldersId: string | null,
): string[] {
  if (attached === undefined) {
    const n = bathrooms >= 2 ? Math.min(bedIds.length, bathrooms - 1) : 0;
    return bedIds.slice(0, n);
  }
  const order = [
    ...bedIds.slice(0, 1),
    ...(eldersId && bedIds.indexOf(eldersId) > 0 ? [eldersId] : []),
    ...bedIds.slice(1).filter((id) => id !== eldersId),
  ];
  return order.slice(0, Math.max(0, Math.min(attached, bathrooms, bedIds.length)));
}

/** BF-044: which bedroom is the elders' (the first after the master; the master only when it is
 * the only bedroom), or null without the `elders` priority or bedrooms. */
export function eldersBedroomIndex(bedrooms: number, elders: boolean): number | null {
  if (!elders || bedrooms < 1) return null;
  return bedrooms === 1 ? 1 : 2;
}

/** The rooms a brief asks for, in a fixed order. */
export function roomsForBrief(brief: PlanBrief): RoomReq[] {
  const out: RoomReq[] = [];
  // BF-044: the car porch first (it sits on the road side); absent or 0 cars, no porch.
  const cars = brief.parking_cars ?? 0;
  if (cars > 0)
    out.push({
      key: 'parking',
      id: PARKING_ROOM_ID,
      name: cars === 2 ? `${PARKING_ROOM_NAME} (2 cars)` : PARKING_ROOM_NAME,
    });
  if (brief.extras.includes('foyer')) out.push({ key: 'foyer', id: 'foyer', name: 'Foyer' });
  out.push({ key: 'living', id: 'living', name: 'Living room' });
  out.push({ key: 'dining', id: 'dining', name: 'Dining' });
  out.push({
    key: 'kitchen',
    id: 'kitchen',
    name: brief.kitchen === 'open' ? 'Kitchen (open)' : 'Kitchen',
  });
  if (brief.extras.includes('utility'))
    out.push({ key: 'utility', id: 'utility', name: 'Utility' });
  if (brief.extras.includes('pooja')) out.push({ key: 'pooja', id: 'pooja', name: 'Pooja' });
  if (brief.extras.includes('store')) out.push({ key: 'store', id: 'store', name: 'Store' });
  if (brief.extras.includes('balcony'))
    out.push({ key: 'balcony', id: 'balcony', name: 'Balcony' });
  const elders = eldersBedroomIndex(brief.bedrooms, brief.priorities.includes('elders'));
  const bedIds: string[] = [];
  for (let i = 1; i <= brief.bedrooms; i++) {
    const key: PlanRoomKey =
      i === 1
        ? 'master_bedroom'
        : brief.priorities.includes('children') && i === (elders === 2 ? 3 : 2)
          ? 'kids_bedroom'
          : 'bedroom';
    out.push({
      key,
      id: `bed${i}`,
      ...(i === elders ? { elders: true as const } : {}),
      name:
        i === elders
          ? ELDERS_BEDROOM_NAME
          : i === 1
            ? 'Master bedroom'
            : key === 'kids_bedroom'
              ? "Children's bedroom"
              : `Bedroom ${i}`,
    });
    bedIds.push(`bed${i}`);
  }
  if (brief.extras.includes('study')) out.push({ key: 'study', id: 'study', name: 'Study' });
  // Bathrooms: attached to bedrooms in order while more than one remains, the last is common
  // (BF-044: or exactly `attached_baths`, master first, then the elders' bedroom).
  let baths = brief.bathrooms;
  let n = 1;
  const attachTo = attachOrder(
    bedIds,
    brief.bathrooms,
    brief.attached_baths,
    elders ? `bed${elders}` : null,
  );
  for (const bed of attachTo) {
    out.push({
      key: 'bath_attached',
      id: `bath${n}`,
      name: bed === 'bed1' ? 'Master bathroom' : `Bathroom ${n}`,
      attachedTo: bed,
    });
    baths--;
    n++;
  }
  for (; baths > 0; baths--, n++)
    out.push({
      key: 'bath_common',
      id: `bath${n}`,
      name:
        n === 1
          ? 'Bathroom'
          : baths === 1 && !out.some((r) => r.key === 'bath_common')
            ? 'Common bathroom'
            : `Common bathroom ${n}`,
      attachedTo: undefined,
    });
  return out;
}

/** A room's target area for this brief, with the priority adjustments (DS-019 reuses it). */
export function roomTargetArea(key: PlanRoomKey, brief: PlanBrief): number {
  return target(key, brief);
}

function target(key: PlanRoomKey, brief: PlanBrief): number {
  // DS-051: a typology may set its own target (a labelled Tatva assumption; villa only today).
  // Minimums never change, so the apartment and independent house outputs are unchanged.
  const base = typologyTargetMm2(brief.home, key) ?? ROOM_TABLE[key].target_area_mm2;
  if (key === 'living' && brief.priorities.includes('large_living')) return base * 1.25;
  if (
    (key === 'master_bedroom' || key === 'bedroom') &&
    brief.priorities.includes('large_bedrooms')
  )
    return base * 1.15;
  if (key === 'study' && brief.priorities.includes('work_from_home')) return base * 1.1;
  if (key === 'store' && brief.priorities.includes('storage')) return base * 1.4;
  return base;
}

/** Splits `length` among weights on a 50 mm step; the last part takes the remainder. */
function slice(length: number, weights: number[], minPart: number[]): number[] | null {
  const total = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w, i) => Math.max(minPart[i]!, snap((length * w) / total)));
  let over = parts.reduce((a, b) => a + b, 0) - length;
  // Take any excess from the parts with the most room above their minimum.
  while (over > 0) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (
        parts[i]! - STEP >= minPart[i]! &&
        (best < 0 || parts[i]! - minPart[i]! > parts[best]! - minPart[best]!)
      )
        best = i;
    }
    if (best < 0) return null;
    parts[best] = parts[best]! - STEP;
    over -= STEP;
  }
  parts[parts.length - 1] = parts[parts.length - 1]! - over;
  return parts;
}

interface Bands {
  front: RoomReq[];
  middle: RoomReq[];
  back: RoomReq[];
}

function zone(rooms: RoomReq[], layout: 'three_band' | 'two_band'): Bands {
  const front: RoomReq[] = [];
  const middle: RoomReq[] = [];
  const back: RoomReq[] = [];
  for (const r of rooms) {
    if (r.attachedTo) continue;
    if (['foyer', 'living', 'dining', 'balcony'].includes(r.key)) front.push(r);
    else if (['kitchen', 'utility', 'pooja', 'store', 'bath_common'].includes(r.key)) {
      if (layout === 'two_band' && (r.key === 'kitchen' || r.key === 'utility')) front.push(r);
      else if (layout === 'two_band') back.push(r);
      else middle.push(r);
    } else back.push(r);
  }
  // Front order: foyer, living, dining, kitchen, utility, balcony (kitchen next to dining).
  const order: PlanRoomKey[] = ['foyer', 'living', 'dining', 'kitchen', 'utility', 'balcony'];
  front.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  // Middle: kitchen first (so it touches an outside wall), then utility, pooja, baths, store.
  const mid: PlanRoomKey[] = ['kitchen', 'utility', 'pooja', 'bath_common', 'store'];
  middle.sort((a, b) => mid.indexOf(a.key) - mid.indexOf(b.key));
  // Back: bedrooms in order, the common bathroom and pooja (two-band) in the middle, study last.
  const rank = (r: RoomReq) =>
    r.key === 'master_bedroom'
      ? 0
      : r.key === 'bath_common' || r.key === 'pooja' || r.key === 'store'
        ? 2
        : r.key === 'study'
          ? 4
          : 3;
  back.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  return { front, middle, back };
}

function bandDemand(list: RoomReq[], all: RoomReq[], brief: PlanBrief): number {
  return list.reduce((s, r) => {
    const attached = all.filter((x) => x.attachedTo === r.id);
    return s + target(r.key, brief) + attached.reduce((a, x) => a + target(x.key, brief), 0);
  }, 0);
}

function minWidthOf(r: RoomReq, all: RoomReq[]): number {
  const own = ROOM_TABLE[r.key].min_width_mm;
  // A bedroom with an attached bathroom beside it needs its own width plus the bathroom's.
  return all.some((x) => x.attachedTo === r.id) ? own + 300 : own;
}

function layoutCells(
  brief: PlanBrief,
  W: number,
  D: number,
  layout: 'three_band' | 'two_band',
): Cell[] | string {
  const all = roomsForBrief(brief);
  const bands = zone(all, layout);
  // A crowded private band spills its last rooms (study first, then bedrooms without their own
  // bathroom) into the band before the passage, at an outside end so they keep a window.
  const widthOf = (list: RoomReq[]) => list.reduce((s, r) => s + minWidthOf(r, all), 0);
  const spilled: RoomReq[] = [];
  while (widthOf(bands.back) > W && bands.back.length > 1) {
    const order = [...bands.back].reverse();
    const pick =
      order.find((r) => r.key === 'study') ??
      order.find((r) => !all.some((x) => x.attachedTo === r.id) && r.key !== 'master_bedroom') ??
      order[0]!;
    bands.back.splice(bands.back.indexOf(pick), 1);
    spilled.push(pick);
  }
  if (layout === 'two_band') bands.front.push(...spilled);
  else bands.middle.unshift(...spilled);
  const cells: Cell[] = [];
  const P = PASSAGE_MM;
  const demand = {
    front: bandDemand(bands.front, all, brief),
    middle: bandDemand(bands.middle, all, brief),
    back: bandDemand(bands.back, all, brief),
  };
  const usable = D - P;
  const minDepth = {
    front: 3_000,
    middle: spilled.length ? 3_000 : bands.middle.length ? 1_800 : 0,
    back: 3_000,
  };
  const weights =
    layout === 'three_band'
      ? [demand.front, demand.middle, demand.back]
      : [demand.front, 0, demand.back];
  const depths = slice(
    usable,
    weights.map((w) => w || 1),
    [minDepth.front, layout === 'three_band' ? minDepth.middle : 0, minDepth.back],
  );
  if (!depths) return 'depth';
  const dF = depths[0]!;
  let dM = depths[1]!;
  let dB = depths[2]!;
  if (layout === 'two_band') {
    dB += dM;
    dM = 0;
  }
  const passageX = (w: number) => snap(w / 2 - P / 2);
  // Front band.
  const put = (list: RoomReq[], y: number, h: number, x0: number, w: number): boolean => {
    if (!list.length) return true;
    const ws = slice(
      w,
      list.map((r) => bandDemand([r], all, brief) / Math.max(1, h)),
      list.map((r) => minWidthOf(r, all)),
    );
    if (!ws) return false;
    let x = x0;
    list.forEach((r, i) => {
      const cw = ws[i]!;
      cells.push({
        key: r.key,
        room: r.id,
        name: r.name,
        type: ROOM_TABLE[r.key].type,
        x,
        y,
        w: cw,
        h,
      });
      // Attached bathroom: in the corner of the bedroom away from the passage, on the outside wall.
      const bath = all.find((b) => b.attachedTo === r.id);
      if (bath) {
        const bw = Math.min(1_800, Math.max(1_200, snap(cw * 0.45)));
        const bh = Math.min(h - 1_200, 2_400);
        const awayFromPassage = y > 0;
        cells.push({
          key: bath.key,
          room: bath.id,
          name: bath.name,
          type: 'bathroom',
          x: x + cw - bw,
          y: awayFromPassage ? y + h - bh : y,
          w: bw,
          h: bh,
        });
      }
      x += cw;
    });
    return true;
  };
  if (!put(bands.front, 0, dF, 0, W)) return 'width_front';
  const yMid = dF;
  const yPass = dF + dM;
  const yBack = yPass + P;
  if (layout === 'three_band') {
    // Middle band with a connector cell of the passage in the middle of it.
    const cx = Math.max(0, Math.min(W - P, passageX(W)));
    const rest = bands.middle.filter((r) => !spilled.includes(r));
    const leftRooms = [
      ...spilled.filter((_, i) => i % 2 === 0),
      ...rest.filter((_, i) => i % 2 === 0),
    ];
    const rightRooms = [
      ...rest.filter((_, i) => i % 2 === 1),
      ...spilled.filter((_, i) => i % 2 === 1).reverse(),
    ];
    if (!put(leftRooms, yMid, dM, 0, cx)) return 'width_middle';
    if (!put(rightRooms, yMid, dM, cx + P, W - cx - P)) return 'width_middle';
    if (rightRooms.length === 0 && cx + P < W) {
      cells.push({
        key: 'store',
        room: 'store_gap',
        name: 'Store',
        type: 'other',
        x: cx + P,
        y: yMid,
        w: W - cx - P,
        h: dM,
      });
    }
    if (leftRooms.length === 0 && cx > 0) {
      cells.push({
        key: 'store',
        room: 'store_gap2',
        name: 'Store',
        type: 'other',
        x: 0,
        y: yMid,
        w: cx,
        h: dM,
      });
    }
    cells.push({
      key: 'passage',
      room: 'passage',
      name: 'Passage',
      type: 'other',
      x: cx,
      y: yMid,
      w: P,
      h: dM,
    });
  }
  cells.push({
    key: 'passage',
    room: 'passage',
    name: 'Passage',
    type: 'other',
    x: 0,
    y: yPass,
    w: W,
    h: P,
  });
  if (!put(bands.back, yBack, dB, 0, W)) return 'width_back';
  return cells;
}

interface Seg {
  horizontal: boolean;
  at: number;
  lo: number;
  hi: number;
}

function cellEdges(c: Cell): Seg[] {
  return [
    { horizontal: true, at: c.y, lo: c.x, hi: c.x + c.w },
    { horizontal: true, at: c.y + c.h, lo: c.x, hi: c.x + c.w },
    { horizontal: false, at: c.x, lo: c.y, hi: c.y + c.h },
    { horizontal: false, at: c.x + c.w, lo: c.y, hi: c.y + c.h },
  ];
}

function subtract(list: [number, number][], [a, b]: [number, number]): [number, number][] {
  const out: [number, number][] = [];
  for (const [lo, hi] of list) {
    if (b <= lo || a >= hi) out.push([lo, hi]);
    else {
      if (a > lo) out.push([lo, a]);
      if (b < hi) out.push([b, hi]);
    }
  }
  return out;
}

function buildPlan(
  name: string,
  brief: PlanBrief,
  cells: Cell[],
  W: number,
  D: number,
  variant: string,
  seed: number,
): PlanScene {
  const segs = new Map<string, [number, number][]>();
  const keyOf = (s: Seg) => `${s.horizontal ? 'h' : 'v'}:${s.at}`;
  const edgesByCell = cells.map(cellEdges);
  cells.forEach((c, i) => {
    edgesByCell[i]!.forEach((e) => {
      let parts: [number, number][] = [[e.lo, e.hi]];
      cells.forEach((o, j) => {
        if (j === i || o.room !== c.room) return;
        for (const f of edgesByCell[j]!) {
          if (f.horizontal === e.horizontal && f.at === e.at) parts = subtract(parts, [f.lo, f.hi]);
        }
      });
      const k = keyOf(e);
      segs.set(k, [...(segs.get(k) ?? []), ...parts]);
    });
  });
  // Edges shared with a same-room cell were removed from both sides above; but the other side of
  // that shared edge may belong to a different room's cell, whose edge still draws the wall.
  const nodes = new Map<string, PlanScene['nodes'][number]>();
  const nodeAt = (x: number, y: number) => {
    const k = `${x},${y}`;
    let n = nodes.get(k);
    if (!n) {
      n = { id: `n${nodes.size + 1}`, level_id: DEFAULT_LEVEL_ID, x_mm: x, y_mm: y };
      nodes.set(k, n);
    }
    return n.id;
  };
  const walls: PlanWall[] = [];
  const sorted = [...segs.entries()].sort(([a], [b]) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  for (const [k, parts] of sorted) {
    const horizontal = k.startsWith('h');
    const at = Number(k.slice(2));
    parts.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const p of parts) {
      const last = merged[merged.length - 1];
      if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]);
      else merged.push([p[0], p[1]]);
    }
    for (const [lo, hi] of merged) {
      if (hi - lo < 1) continue;
      const exterior = horizontal ? at === 0 || at === D : at === 0 || at === W;
      const a = horizontal ? nodeAt(lo, at) : nodeAt(at, lo);
      const b = horizontal ? nodeAt(hi, at) : nodeAt(at, hi);
      walls.push({
        id: `w${walls.length + 1}`,
        a,
        b,
        thickness_mm: exterior ? EXTERIOR_WALL_MM : INTERIOR_WALL_MM,
        kind: exterior ? 'exterior' : 'interior',
        // The plot size is the person's; every interior position is the generator's estimate.
        length: provenance(exterior ? 'user' : 'ai_estimate', hi - lo, {
          confidence: exterior ? null : 0.5,
        }),
      });
    }
  }
  // Wall nodes also include T-junction points that fall inside other walls; analysis splits them.
  const plan: PlanScene = {
    ...createBlankPlan(name, { width_mm: W, depth_mm: D, source: 'user' }),
    facing: brief.facing,
    brief,
    origin: { kind: 'generated', variant, seed, edited: false },
    nodes: [...nodes.values()],
    walls,
  };
  // Rooms: one anchor per room, inside its first cell clear of any attached bathroom.
  const seen = new Set<string>();
  const rooms: PlanScene['rooms'] = [];
  for (const c of cells) {
    if (seen.has(c.room)) continue;
    seen.add(c.room);
    const inner = cells.filter(
      (b) =>
        b.room !== c.room &&
        b.x >= c.x &&
        b.x + b.w <= c.x + c.w &&
        b.y >= c.y &&
        b.y + b.h <= c.y + c.h,
    );
    let ax = c.x + c.w / 2;
    let ay = c.y + c.h / 2;
    if (inner.length) {
      const b = inner[0]!;
      ax = b.x > c.x + 1 ? c.x + (b.x - c.x) / 2 : b.x + b.w + (c.x + c.w - b.x - b.w) / 2;
      ay = c.y + c.h / 2;
    }
    rooms.push({
      id: c.room,
      level_id: DEFAULT_LEVEL_ID,
      name: c.name,
      type: c.type,
      anchor: { x_mm: Math.round(ax), y_mm: Math.round(ay) },
      finishes: null,
    });
  }
  return { ...plan, rooms };
}

/** Access preferences: which rooms a room's door should open onto, in order (spec §8.2). */
const ACCESS: Partial<Record<PlanRoomKey, PlanRoomKey[]>> = {
  living: ['passage', 'foyer'],
  dining: ['living', 'passage'],
  kitchen: ['dining', 'passage', 'living'],
  utility: ['kitchen', 'passage'],
  pooja: ['living', 'dining', 'passage', 'foyer'],
  store: ['kitchen', 'passage', 'dining'],
  bath_common: ['passage'],
  master_bedroom: ['passage'],
  bedroom: ['passage'],
  kids_bedroom: ['passage'],
  study: ['passage', 'living'],
  balcony: ['living', 'dining', 'master_bedroom'],
  foyer: [],
};

interface Shared {
  wall_id: string;
  t0: number;
  t1: number;
}

function sharedEdges(an: PlanAnalysis, roomA: string, roomB: string | null): Shared[] {
  const fa = an.rooms.find((r) => r.room.id === roomA)?.face;
  if (fa === null || fa === undefined) return [];
  const fb = roomB === null ? -1 : an.rooms.find((r) => r.room.id === roomB)?.face;
  if (fb === null || fb === undefined) return [];
  return an.edges
    .filter(
      (e) => (e.faces[0] === fa && e.faces[1] === fb) || (e.faces[1] === fa && e.faces[0] === fb),
    )
    .map((e) => ({ wall_id: e.wall_id, t0: e.t0, t1: e.t1 }))
    .sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0));
}

function sideOf(an: PlanAnalysis, wallId: string, p: Point): 1 | -1 {
  const w = an.walls.get(wallId)!;
  return projectOnWall(w, p).off >= 0 ? 1 : -1;
}

function placeOpenings(plan: PlanScene, cells: Cell[]): PlanScene {
  const an = analysePlan(plan);
  const keyOfRoom = new Map(cells.map((c) => [c.room, c.key]));
  const roomsOfKey = (k: PlanRoomKey) => [
    ...new Set(cells.filter((c) => c.key === k).map((c) => c.room)),
  ];
  const openings: PlanOpening[] = [];
  let n = 1;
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
  ): boolean => {
    const len = s.t1 - s.t0;
    const wdt = Math.min(width, len - 200);
    if (wdt < Math.min(width, 600)) return false;
    const off = Math.round((s.t0 + s.t1) / 2);
    if (overlapsExisting(s.wall_id, off - wdt / 2, off + wdt / 2)) return false;
    openings.push({
      id: `${kind === 'window' ? 'win' : 'door'}${n++}`,
      wall_id: s.wall_id,
      kind,
      offset_mm: off,
      width_mm: wdt,
      height_mm: height,
      sill_mm: sill,
      swing,
      side: sideOf(an, s.wall_id, anchor(roomId)),
      provenance: provenance('ai_estimate', wdt, { confidence: 0.5 }),
    });
    return true;
  };

  // Main door: on the entrance side (y = 0) of the foyer, else the living room.
  const entry = roomsOfKey('foyer')[0] ?? roomsOfKey('living')[0];
  if (entry) {
    const outside = sharedEdges(an, entry, null);
    const front = outside.filter((s) => {
      const w = an.walls.get(s.wall_id)!;
      return Math.abs(w.a.y) < 1 && Math.abs(w.b.y) < 1;
    });
    const pick = front[0] ?? outside[0];
    if (pick) add(entry, pick, 'door', DOOR_WIDTH.main, DOOR_HEIGHT.habitable, 0, 'left');
  }

  // Inner doors by access preference; open kitchens get a wide opening to dining.
  const open = plan.brief?.kitchen === 'open';
  for (const room of plan.rooms) {
    const k = keyOfRoom.get(room.id);
    if (!k || k === 'passage') continue;
    const attachedTo = roomsForBrief(plan.brief!).find((r) => r.id === room.id)?.attachedTo;
    const preferred = attachedTo ? [attachedTo] : (ACCESS[k] ?? []).flatMap((p) => roomsOfKey(p));
    // Then any neighbour, the passage and living first, so no room is left without a way in.
    const others = plan.rooms
      .map((x) => x.id)
      .filter((id) => id !== room.id && !preferred.includes(id) && !attachedTo)
      .sort(
        (a, b) => Number(keyOfRoom.get(b) === 'passage') - Number(keyOfRoom.get(a) === 'passage'),
      );
    const prefs = [...preferred, ...others];
    const wet =
      room.type === 'bathroom' ||
      room.type === 'kitchen' ||
      room.type === 'utility' ||
      room.type === 'other';
    for (const other of prefs) {
      const shared = sharedEdges(an, room.id, other);
      if (!shared.length) continue;
      const s = shared[0]!;
      if (k === 'kitchen' && open && keyOfRoom.get(other) === 'dining') {
        if (add(room.id, s, 'opening', 1_800, DOOR_HEIGHT.habitable, 0, 'none')) break;
      }
      if (k === 'living' && keyOfRoom.get(other) === 'passage') {
        if (add(room.id, s, 'opening', 1_000, DOOR_HEIGHT.habitable, 0, 'none')) break;
      }
      if (k === 'dining' && keyOfRoom.get(other) === 'living') {
        if (add(room.id, s, 'opening', 1_500, DOOR_HEIGHT.habitable, 0, 'none')) break;
      }
      if (k === 'balcony') {
        if (add(room.id, s, 'door', 1_500, DOOR_HEIGHT.habitable, 0, 'sliding')) break;
      }
      // Elders at home: 100 mm wider inner doors for a walker or a helper (Tatva ASSUMPTION).
      const elders = plan.brief?.priorities.includes('elders') ? 100 : 0;
      const width = (wet ? DOOR_WIDTH.wet : DOOR_WIDTH.habitable) + elders;
      const height = wet ? DOOR_HEIGHT.wet : DOOR_HEIGHT.habitable;
      if (add(room.id, s, 'door', width, height, 0, 'left')) break;
    }
  }

  // Windows on outside walls: habitable rooms and kitchens sized to 1/8 of the floor area;
  // bathrooms, utility and store get a ventilator.
  for (const g of an.rooms) {
    const k = keyOfRoom.get(g.room.id);
    if (!k || k === 'passage' || k === 'balcony' || !g.polygon) continue;
    const outside = sharedEdges(an, g.room.id, null);
    if (!outside.length) continue;
    if (isHabitable(g.room.type) || g.room.type === 'kitchen') {
      const need = (g.area_mm2 * WINDOW_FLOOR_RATIO) / WINDOW_DEFAULT.height_mm;
      const width = Math.max(900, Math.ceil(need / STEP) * STEP);
      const sill =
        g.room.type === 'kitchen' ? WINDOW_DEFAULT.kitchen_sill_mm : WINDOW_DEFAULT.sill_mm;
      let placed = false;
      for (const s of outside) {
        if (add(g.room.id, s, 'window', width, WINDOW_DEFAULT.height_mm, sill, 'none')) {
          placed = true;
          break;
        }
      }
      // A second window on another outside wall when one is not enough.
      if (placed) {
        const got = openings
          .filter((o) => o.kind === 'window' && outside.some((s) => s.wall_id === o.wall_id))
          .reduce((a, o) => a + o.width_mm, 0);
        if (got < width && outside.length > 1) {
          for (const s of outside.slice(1)) {
            if (add(g.room.id, s, 'window', width - got, WINDOW_DEFAULT.height_mm, sill, 'none'))
              break;
          }
        }
      }
    } else if (g.room.type === 'bathroom' || g.room.type === 'utility' || k === 'store') {
      for (const s of outside) {
        if (
          add(
            g.room.id,
            s,
            'window',
            VENTILATOR.width_mm,
            VENTILATOR.height_mm,
            VENTILATOR.sill_mm,
            'none',
          )
        )
          break;
      }
    }
  }
  return { ...plan, openings };
}

function transpose(plan: PlanScene): PlanScene {
  // Swap x and y, then mirror so the band order runs left to right with the entrance at y = 0.
  return {
    ...plan,
    plot: plan.plot ? { ...plan.plot, width: plan.plot.depth, depth: plan.plot.width } : null,
    nodes: plan.nodes.map((n) => ({ ...n, x_mm: n.y_mm, y_mm: n.x_mm })),
    rooms: plan.rooms.map((r) => ({ ...r, anchor: { x_mm: r.anchor.y_mm, y_mm: r.anchor.x_mm } })),
  };
}

function minimumDemand(brief: PlanBrief): number {
  // BF-044: the car porch counts at its clear size for its cars (it is in the footprint).
  const porch = parkingClearWidth(Math.max(1, brief.parking_cars ?? 0)) * PARKING_BAY.depth_mm;
  return roomsForBrief(brief).reduce(
    (s, r) => s + (r.key === 'parking' ? porch : ROOM_TABLE[r.key].min_area_mm2),
    0,
  );
}

/** BF-044: v1 draws no car porch; the new engine does (`generateHome` routes there). */
export const V1_NO_PARKING =
  "Tatva's first layout engine does not draw a car porch; the new layout engine does.";

/** DS-018: the floor area a brief needs at its rooms' minimum sizes plus passages, for an area
 * whose longer side is `longSideMm` (the same sum `checkBrief` uses). */
export function briefAreaNeed(brief: PlanBrief, longSideMm: number): number {
  return minimumDemand(brief) + PASSAGE_MM * longSideMm * 1.5;
}

/** Refuses a brief that cannot fit, with the reason and the smallest change (spec §3.1). */
export function checkBrief(
  brief: PlanBrief,
): { ok: true } | { ok: false; reason: string; suggestion: string } {
  const W = brief.plot_width_mm;
  const D = brief.plot_depth_mm;
  if (W < 6_000 || D < 6_000) {
    return {
      ok: false,
      reason: `The outer size ${fmtM(W)} by ${fmtM(D)} is too small for a home layout here.`,
      suggestion: 'Use at least 6 m by 6 m (about 20 ft by 20 ft).',
    };
  }
  const area = W * D;
  const need = briefAreaNeed(brief, Math.max(W, D));
  if (need > area * 0.95) {
    const depth = Math.ceil(need / 0.95 / W / 500) * 500;
    return {
      ok: false,
      reason: `These rooms need at least about ${fmtM2(need)} at their minimum sizes, and the outer size gives ${fmtM2(area)}.`,
      suggestion:
        brief.bedrooms > 1
          ? `Remove a bedroom, or make the depth about ${fmtM(depth)}.`
          : `Make the depth about ${fmtM(depth)}.`,
    };
  }
  return { ok: true };
}

const fmtM = (mm: number) =>
  `${(mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;
const fmtM2 = (mm2: number) =>
  `${(mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`;

/** A short, readable plan name such as "3BHK, 9 m by 12 m". */
export function planNameForBrief(brief: PlanBrief): string {
  return `${brief.bedrooms}BHK, ${fmtM(brief.plot_width_mm)} by ${fmtM(brief.plot_depth_mm)}`;
}

/** Which variants could not be laid out on the last run, and why (for tests and the UI). */
export let lastGenerationProblems: string[] = [];

export function generatePlans(
  brief: PlanBrief,
  onStage: (stage: GenerationStage, variant: string | null) => void = () => {},
): GenerateResult {
  onStage('reading_brief', null);
  if ((brief.parking_cars ?? 0) > 0)
    return { ok: false, reason: V1_NO_PARKING, suggestion: 'Use the new layout engine.' };
  const check = checkBrief(brief);
  if (!check.ok) return check;
  const W = snap(brief.plot_width_mm);
  const D = snap(brief.plot_depth_mm);
  const base = planNameForBrief(brief);
  const specs: {
    key: 'A' | 'B' | 'C';
    title: string;
    description: string;
    layout: 'three_band' | 'two_band';
    turned: boolean;
  }[] = [
    {
      key: 'A',
      title: 'Living at the front',
      description:
        'Living and dining at the entrance, kitchen and services in the middle, bedrooms at the back off one passage.',
      layout: 'three_band',
      turned: false,
    },
    {
      key: 'B',
      title: 'Kitchen beside living',
      description:
        'Living, dining and kitchen together at the entrance; bedrooms, bathrooms and pooja behind one passage.',
      layout: 'two_band',
      turned: false,
    },
    {
      key: 'C',
      title: 'Side passage',
      description:
        'The same zones run left to right, with a passage from front to back: suits deep, narrow plots.',
      layout: 'three_band',
      turned: true,
    },
  ];
  const variants: GeneratedVariant[] = [];
  let lastProblem = '';
  const problems: string[] = [];
  specs.forEach((s, i) => {
    onStage('zoning', s.key);
    const w = s.turned ? D : W;
    const d = s.turned ? W : D;
    onStage('sizing_rooms', s.key);
    let cells = layoutCells(brief, w, d, s.layout);
    let title = s.title;
    let description = s.description;
    let mirrored = false;
    // A plot too shallow for three bands falls back to two for this variant; a two-band layout
    // that does not fit falls back to the three-band layout mirrored left to right.
    if (typeof cells === 'string' && s.layout === 'three_band')
      cells = layoutCells(brief, w, d, 'two_band');
    if (typeof cells === 'string' && s.layout === 'two_band') {
      const alt = layoutCells(brief, w, d, 'three_band');
      if (typeof alt !== 'string') {
        cells = alt.map((c) => ({ ...c, x: w - c.x - c.w }));
        mirrored = true;
        title = 'Living at the front, mirrored';
        description =
          'Option A turned left to right: the kitchen and services swap sides. Kitchen beside living did not fit this plot.';
      }
    }
    if (typeof cells === 'string') {
      lastProblem = cells;
      problems.push(`${s.key}:${cells}`);
      return;
    }
    onStage('building_walls', s.key);
    let plan = buildPlan(`${base} (${s.key})`, brief, cells, w, d, s.key, i + 1);
    onStage('placing_doors_windows', s.key);
    if (s.turned) {
      // Openings are placed after turning, so the entrance stays on y = 0.
      plan = transpose(plan);
      plan = {
        ...plan,
        plot: plan.plot && {
          ...plan.plot,
          width: planLength(W, 'user'),
          depth: planLength(D, 'user'),
        },
      };
      const turnedCells = cells.map((c) => ({ ...c, x: c.y, y: c.x, w: c.h, h: c.w }));
      plan = placeOpenings(plan, turnedCells);
    } else {
      plan = placeOpenings(plan, cells);
    }
    onStage('checking', s.key);
    variants.push({ key: s.key, title, description, scene: plan });
    void mirrored;
  });
  lastGenerationProblems = problems;
  if (!variants.length) {
    return {
      ok: false,
      reason: `The rooms do not fit across the ${lastProblem.startsWith('width') ? 'width' : 'depth'} at their minimum sizes.`,
      suggestion: 'Increase the plot size or remove a room.',
    };
  }
  return { ok: true, variants };
}
