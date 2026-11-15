import type { PlanFinding, PlanScene, RoomType } from '@tatva/contracts';
import type { Point } from '../geometry';
import type { PlanAnalysis, RoomGeom } from './analyse';
import {
  isHabitable,
  isWet,
  KITCHEN_FIGURES,
  sourceLine,
  WET_FIGURES,
  WET_RULE_BASES,
} from './india';
import { levelsByElevation } from './levels';
import { polygonOverlapArea, ringArea } from './offset';

/**
 * Wet areas (DS-052 sub-tasks 2 to 4): which wet rooms (bathrooms, kitchen, utility) are grouped
 * on a floor, which walls they share (the likely service walls), and how wet rooms stack over the
 * floor below. Layout facts only: no pipe is sized, routed or sloped here, and every finding
 * sends the person to a plumber or an engineer.
 */

/** The plain pointer every wet-area finding ends with (sub-task 11). */
export const PLUMBER_POINTER = 'Layout guidance only: ask a plumber or engineer.';

/** Terms a wet-area finding must never use: they belong to plumbing design (sub-task 11). */
export const BANNED_PLUMBING_TERMS = [
  'pipe size',
  'slope',
  'gradient',
  'trap',
  'drain design',
] as const;

/**
 * The DS-052 rules, for the checks list ("Water and air"), the rule-id tests and DS-046's rule
 * catalogue (sub-task 8: `PLAN_RULE_CATALOGUE` does not exist yet, so the record lists them).
 * `severity` is the usual one; PL-WET-03 is a warning over a habitable room and info when stacked.
 */
export interface WetAreaRule {
  id: string;
  title: string;
  severity: 'warning' | 'info';
  basis: 'regulation' | 'guideline' | 'assumption' | 'geometric';
  /** The source line, or null for a geometric fact. */
  source: string | null;
}

export const WET_AREA_RULES: readonly WetAreaRule[] = [
  {
    id: 'PL-WET-01',
    title: 'Wet room not grouped with another',
    severity: 'warning',
    basis: 'assumption',
    source: sourceLine(WET_FIGURES.cluster_gap_mm.basis),
  },
  {
    id: 'PL-WET-02',
    title: 'Walls shared by wet rooms (likely service walls)',
    severity: 'info',
    basis: 'geometric',
    source: null,
  },
  {
    id: 'PL-WET-03',
    title: 'Wet room over a room on the floor below',
    severity: 'warning',
    basis: 'regulation',
    source: sourceLine(WET_RULE_BASES.bath_over_room),
  },
  {
    id: 'PL-KIT-01',
    title: 'Kitchen work triangle',
    severity: 'warning',
    basis: 'guideline',
    source: sourceLine(KITCHEN_FIGURES.triangle_leg_min_mm.basis),
  },
  {
    id: 'PL-KIT-02',
    title: 'Kitchen counter run',
    severity: 'warning',
    basis: 'assumption',
    source: sourceLine(KITCHEN_FIGURES.counter_run_min_mm.basis),
  },
  {
    id: 'PL-VENT-01',
    title: 'Bathroom outside air and opening size',
    severity: 'warning',
    basis: 'regulation',
    source: sourceLine(WET_RULE_BASES.bath_outside_air),
  },
  {
    id: 'PL-VENT-02',
    title: 'Kitchen outside air',
    severity: 'warning',
    basis: 'regulation',
    source: sourceLine(WET_RULE_BASES.kitchen_outside_air),
  },
];

/** True for a DS-052 rule id (the checks list groups these under "Water and air"). */
export function isWaterAndAirRule(ruleId: string): boolean {
  return /^PL-(WET|KIT|VENT)-\d\d$/.test(ruleId);
}

export interface SharedWetWall {
  wall_id: string;
  /** The two wet rooms, in id order. */
  rooms: [string, string];
  /** Length of wall the two rooms share along this wall, in mm. */
  length_mm: number;
}

export interface WetClusters {
  /** The closed wet rooms considered (PL-GEO-01 rooms left out). */
  rooms: RoomGeom[];
  /** Groups of room ids (each sorted; groups sorted by their first id). Single rooms included. */
  clusters: string[][];
  /** Walls shared by two wet rooms for at least the least shared length. */
  shared: SharedWetWall[];
  /** Room pairs that count as grouped (shared wall or within the gap), `a|b` with a < b. */
  links: Set<string>;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function segDist(a: Point, b: Point, c: Point, d: Point): number {
  const pd = (p: Point, s: Point, e: Point) => {
    const dx = e.x - s.x;
    const dy = e.y - s.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - s.x) * dx + (p.y - s.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (s.x + t * dx), p.y - (s.y + t * dy));
  };
  const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
}

/** Least distance between two polygon outlines (0 when they cross; containment not tested). */
export function polygonGap(p: readonly Point[], q: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < p.length; i++)
    for (let j = 0; j < q.length; j++)
      best = Math.min(best, segDist(p[i]!, p[(i + 1) % p.length]!, q[j]!, q[(j + 1) % q.length]!));
  return best;
}

/** A room's floor outline: inside the wall faces when known, else the centre-line face. */
export function floorOutline(g: RoomGeom): Point[] {
  return g.inner_polygon.length >= 3 ? g.inner_polygon : (g.polygon ?? []);
}

/** The closed wet rooms of one level's analysis. */
export function wetRooms(analysis: PlanAnalysis): RoomGeom[] {
  return analysis.rooms.filter((g) => g.face !== null && g.polygon && isWet(g.room.type));
}

/** Walls shared by two closed wet rooms, per wall, at least `shared_wall_min_mm` long. */
export function sharedWetWalls(analysis: PlanAnalysis): SharedWetWall[] {
  const wet = new Set(wetRooms(analysis).map((g) => g.room.id));
  const acc = new Map<string, SharedWetWall>();
  for (const e of analysis.edges) {
    const [fa, fb] = e.faces;
    if (fa < 0 || fb < 0) continue;
    const ra = analysis.roomOfFace.get(fa);
    const rb = analysis.roomOfFace.get(fb);
    if (!ra || !rb || ra === rb || !wet.has(ra) || !wet.has(rb)) continue;
    const rooms: [string, string] = ra < rb ? [ra, rb] : [rb, ra];
    const key = `${e.wall_id}|${rooms[0]}|${rooms[1]}`;
    const cur = acc.get(key) ?? { wall_id: e.wall_id, rooms, length_mm: 0 };
    cur.length_mm += e.t1 - e.t0;
    acc.set(key, cur);
  }
  return [...acc.values()]
    .filter((s) => s.length_mm >= WET_FIGURES.shared_wall_min_mm.value)
    .map((s) => ({ ...s, length_mm: Math.round(s.length_mm) }))
    .sort(
      (a, b) =>
        (a.rooms[0] < b.rooms[0] ? -1 : a.rooms[0] > b.rooms[0] ? 1 : 0) ||
        (a.rooms[1] < b.rooms[1] ? -1 : a.rooms[1] > b.rooms[1] ? 1 : 0) ||
        (a.wall_id < b.wall_id ? -1 : a.wall_id > b.wall_id ? 1 : 0),
    );
}

/**
 * Wet clusters on one level (sub-task 2): two wet rooms are grouped when they share a wall (at
 * least `shared_wall_min_mm`) or their floor outlines are within `cluster_gap_mm` (one passage
 * between them). Groups are joined transitively.
 */
export function wetClusters(_plan: PlanScene, analysis: PlanAnalysis): WetClusters {
  const rooms = wetRooms(analysis).sort((a, b) =>
    a.room.id < b.room.id ? -1 : a.room.id > b.room.id ? 1 : 0,
  );
  const shared = sharedWetWalls(analysis);
  const links = new Set(shared.map((s) => pairKey(s.rooms[0], s.rooms[1])));
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i]!;
      const b = rooms[j]!;
      const k = pairKey(a.room.id, b.room.id);
      if (links.has(k)) continue;
      if (polygonGap(floorOutline(a), floorOutline(b)) <= WET_FIGURES.cluster_gap_mm.value)
        links.add(k);
    }
  const parent = new Map(rooms.map((g) => [g.room.id, g.room.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (const k of links) {
    const [a, b] = k.split('|') as [string, string];
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const groups = new Map<string, string[]>();
  for (const g of rooms) {
    const r = find(g.room.id);
    groups.set(r, [...(groups.get(r) ?? []), g.room.id]);
  }
  const clusters = [...groups.values()]
    .map((l) => l.sort())
    .sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
  return { rooms, clusters, shared, links };
}

const WET_NOUN: Partial<Record<RoomType, string>> = {
  bathroom: 'bathroom',
  kitchen: 'kitchen',
  utility: 'utility',
};

/** PL-WET-01 and PL-WET-02 on one level (sub-tasks 2 and 3). */
export function wetClusterFindings(plan: PlanScene, analysis: PlanAnalysis): PlanFinding[] {
  const c = wetClusters(plan, analysis);
  const out: PlanFinding[] = [];
  if (c.rooms.length < 2) return out;
  const grouped = new Set<string>();
  for (const k of c.links) for (const id of k.split('|')) grouped.add(id);
  for (const g of c.rooms) {
    if (grouped.has(g.room.id)) continue;
    out.push({
      rule_id: 'PL-WET-01',
      severity: 'warning',
      basis: 'assumption',
      message: `${g.room.name} does not share a wall with, or sit next to, another wet area (bathroom, kitchen or utility). Pipe runs may be longer. ${PLUMBER_POINTER}`,
      element_ids: [g.room.id],
      source: sourceLine(WET_FIGURES.cluster_gap_mm.basis),
    });
  }
  if (c.shared.length) {
    const name = (id: string) => c.rooms.find((g) => g.room.id === id)?.room.name ?? id;
    const pairs = [...new Set(c.shared.map((s) => `${name(s.rooms[0])} and ${name(s.rooms[1])}`))];
    out.push({
      rule_id: 'PL-WET-02',
      severity: 'info',
      basis: 'geometric',
      message: `Likely service walls: the wall${c.shared.length === 1 ? '' : 's'} between ${pairs.join('; ')}. ${PLUMBER_POINTER}`,
      element_ids: [...new Set(c.shared.map((s) => s.wall_id))],
      source: null,
    });
  }
  return out;
}

export interface StackPair {
  upper_level: string;
  lower_level: string;
  room: string;
  /** Share of the upper wet room's floor over wet rooms below, and over habitable rooms below. */
  over_wet: number;
  over_habitable: number;
  habitable_rooms: string[];
}

/** For each wet room on each upper level, what it sits over on the level directly below. */
export function wetStackPairs(
  plan: PlanScene,
  analyses: ReadonlyMap<string, PlanAnalysis>,
): StackPair[] {
  const list = levelsByElevation(plan);
  const out: StackPair[] = [];
  for (let i = 1; i < list.length; i++) {
    const lo = analyses.get(list[i - 1]!.id);
    const up = analyses.get(list[i]!.id);
    if (!lo || !up) continue;
    const below = lo.rooms.filter((g) => g.face !== null && g.polygon);
    for (const g of wetRooms(up)) {
      const poly = floorOutline(g);
      const area = Math.abs(ringArea(poly));
      if (area <= 0) continue;
      let wet = 0;
      let hab = 0;
      const habRooms: string[] = [];
      for (const b of below) {
        const o = polygonOverlapArea(poly, floorOutline(b));
        if (o <= 0) continue;
        if (isWet(b.room.type)) wet += o;
        else if (isHabitable(b.room.type) && o / area >= WET_FIGURES.over_room_min_share.value) {
          hab += o;
          habRooms.push(b.room.id);
        }
      }
      out.push({
        upper_level: list[i]!.id,
        lower_level: list[i - 1]!.id,
        room: g.room.id,
        over_wet: Math.min(1, wet / area),
        over_habitable: Math.min(1, hab / area),
        habitable_rooms: habRooms.sort(),
      });
    }
  }
  return out;
}

/**
 * PL-WET-03 (sub-task 4), plans with more than one level only: a wet room over a habitable room
 * on the floor below is a warning (a bathroom: Haryana Building Code 7.4(4)(i)(b); a kitchen or
 * utility: Tatva assumption); a wet room mostly over wet rooms is noted as stacked (info). On a
 * one-level plan nothing runs (the record says so).
 */
export function wetStackFindings(
  plan: PlanScene,
  analyses: ReadonlyMap<string, PlanAnalysis>,
): PlanFinding[] {
  if (plan.levels.length < 2) return [];
  const out: PlanFinding[] = [];
  const roomName = (id: string) => plan.rooms.find((r) => r.id === id)?.name ?? id;
  const levelName = (id: string) => plan.levels.find((l) => l.id === id)?.name ?? id;
  for (const s of wetStackPairs(plan, analyses)) {
    const room = plan.rooms.find((r) => r.id === s.room);
    if (!room) continue;
    const noun = WET_NOUN[room.type] ?? 'wet room';
    if (s.habitable_rooms.length) {
      const bath = room.type === 'bathroom';
      out.push({
        rule_id: 'PL-WET-03',
        severity: 'warning',
        basis: bath ? 'regulation' : 'assumption',
        message: `${room.name} sits over ${s.habitable_rooms.map(roomName).join(' and ')} on the ${levelName(s.lower_level)}. ${
          bath
            ? 'The Haryana code allows a bathroom over a room only with a watertight (sunken) floor. Flag for professional review.'
            : `Water from a ${noun} over a room below is a common leak risk.`
        } ${PLUMBER_POINTER}`,
        element_ids: [s.room, ...s.habitable_rooms],
        source: bath
          ? sourceLine(WET_RULE_BASES.bath_over_room)
          : sourceLine(WET_FIGURES.over_room_min_share.basis),
        level_id: s.upper_level,
      });
    } else if (s.over_wet >= WET_FIGURES.stacked_share.value) {
      out.push({
        rule_id: 'PL-WET-03',
        severity: 'info',
        basis: 'geometric',
        message: `${room.name} is stacked over wet rooms on the ${levelName(s.lower_level)} (about ${Math.round(s.over_wet * 100)} per cent of its floor), so vertical runs can stay short. ${PLUMBER_POINTER}`,
        element_ids: [s.room],
        source: null,
        level_id: s.upper_level,
      });
    }
  }
  return out;
}
