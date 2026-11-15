import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { ELDERS_BATH_PATH_MM } from '../india';
import { type AdjacencyEdge, ENTRANCE, ENTRANCE_ROAD, OUTSIDE } from './adjacency';
import { bbox, centroid, polyArea } from './geom';
import type { Programme } from './programme';

/**
 * The score of a layout (DS-019 sub-task 10). Six components, each 0 to 100, joined by the
 * weights below. The weights, bands and formulas are Tatva ASSUMPTIONS (D-DS-157), never a
 * regulation or a measure of what a homeowner will like. The same scorer reads a layout during
 * the search (from its cells) and a finished plan (from `analysePlan`), so the reported score is
 * the finished plan's.
 */

export type ScoreComponentKey =
  'area_fit' | 'adjacency' | 'daylight' | 'circulation' | 'compactness' | 'wet_clustering';

/** Weights per component (Tatva assumption, D-DS-157). */
export const SCORE_WEIGHTS: Record<ScoreComponentKey, number> = {
  area_fit: 25,
  adjacency: 25,
  daylight: 20,
  circulation: 10,
  compactness: 10,
  wet_clustering: 10,
};

export const SCORE_LABELS: Record<ScoreComponentKey, string> = {
  area_fit: 'Room sizes against the brief',
  adjacency: 'Rooms that should touch',
  daylight: 'Outside walls for daylight',
  circulation: 'Passage space',
  compactness: 'Room shapes',
  wet_clustering: 'Plumbing rooms together',
};

/** Bands used by the formulas (Tatva assumptions, D-DS-157). */
export const SCORE_BANDS = {
  /** Mean area error at which area fit reaches 0 (per cent). */
  area_error_zero_pct: 50,
  /** Passage share of the floor at or under which circulation scores 100, and where it is 0. */
  circulation_full: 0.1,
  circulation_zero: 0.25,
  /** A dead end longer than this costs circulation points (DS-019 proposal, assumption). */
  dead_end_mm: 3_000,
  dead_end_penalty: 15,
  /** Aspect ratio (long over short side of the room's box) scoring 100, and 0. */
  aspect_full: 1.6,
  aspect_zero: 3.5,
  /** Share of the room's box the room fills, scoring 100 and 0 (L-shaped rooms fill less). */
  fill_full: 0.85,
  fill_zero: 0.5,
  /** Least shared wall for two rooms to count as touching (a door width plus clearance). */
  touch_mm: 900,
  /** Least outside wall for a room to count as having daylight (a window width). */
  daylight_mm: 900,
  /** Least shared wall for two wet rooms to count as clustered. */
  wet_touch_mm: 600,
  /** A common bathroom farther than this from the kitchen gets a reason (centre to centre). */
  far_plumbing_mm: 6_000,
  /** Points off adjacency when some room is reached only through another room. */
  relaxed_penalty: 15,
} as const;

export interface RoomStat {
  area: number;
  w: number;
  h: number;
  fill: number;
  exterior: number;
  centre: Point;
}

export interface LayoutStats {
  rooms: Map<string, RoomStat>;
  /** Shared wall length per room pair, keyed `a|b` with a < b. */
  shared: Map<string, number>;
  /** Outside wall length on the entrance side per room. */
  entrance: Map<string, number>;
  /** Room pairs joined by a door or opening (`outside` for an entrance door). */
  doors: [string, string][];
  passageArea: number;
  deadEndsMm: number[];
  /** True when some room is reached only through a room that is not a hall, passage or living. */
  relaxed: boolean;
  /** BF-044: where each door sits, by room pair (finished plans only; the search has no doors
   * yet, so a walk between doors is checked once they are placed). */
  doorAt?: Map<string, Point>;
}

export interface ScoreComponent {
  /** BF-192: `vastu` is present only when Vastu is followed or considered (D-BF-1920). */
  key: ScoreComponentKey | 'vastu';
  label: string;
  value: number;
  weight: number;
}

export interface ScoreReason {
  tone: 'good' | 'bad';
  text: string;
}

export interface ScoreMetrics {
  area_error_mean_pct: number;
  area_error_max_pct: number;
  must_met: number;
  must_of: number;
  should_met: number;
  should_of: number;
  circulation_ratio: number;
  room_minimum_misses: number;
}

export interface ScoreResult {
  score: number;
  components: ScoreComponent[];
  reasons: ScoreReason[];
  metrics: ScoreMetrics;
  /** The `must` edges not met (empty for a returnable layout). */
  mustMissing: string[];
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const clamp = (v: number) => Math.max(0, Math.min(100, v));
const lerpDown = (v: number, full: number, zero: number) =>
  clamp(((zero - v) / (zero - full)) * 100);
const m2 = (mm2: number) => (mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const metres = (mm: number) => (mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** Each room's share-of-area target: its target times the layout's room area over all targets. */
export function shareTargets(p: Programme, stats: LayoutStats): Map<string, number> {
  // BF-044: the car porch is a fixed size outside the home, so it takes no share.
  const rooms = p.rooms.filter((r) => r.key !== 'parking');
  const total = rooms.reduce((s, r) => s + (stats.rooms.get(r.id)?.area ?? 0), 0);
  const all = rooms.length === p.rooms.length ? p.target_mm2 : sumTargets(rooms);
  const out = new Map<string, number>();
  for (const r of rooms) out.set(r.id, (r.target_mm2 / all) * total);
  return out;
}

const sumTargets = (rooms: readonly { target_mm2: number }[]) =>
  rooms.reduce((s, r) => s + r.target_mm2, 0);

/** BF-192: the Vastu goal as a score component: its value (0 to 100) and its weight. */
export interface VastuComponentInput {
  value: number;
  weight: number;
  label: string;
}

export function scoreLayout(
  p: Programme,
  adj: AdjacencyEdge[],
  stats: LayoutStats,
  withReasons = true,
  vastu: VastuComponentInput | null = null,
): ScoreResult {
  const B = SCORE_BANDS;
  const touch = (a: string, b: string) => (stats.shared.get(pairKey(a, b)) ?? 0) >= B.touch_mm;
  const door = (a: string, b: string) =>
    stats.doors.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const name = (id: string) => p.rooms.find((r) => r.id === id)?.name ?? id;
  // BF-044: a common bathroom beside the elders' bedroom (a shared wall a door wide) whose door
  // is at most `ELDERS_BATH_PATH_MM` from the bedroom's door once doors are placed (D-BF-0442).
  const doorsOf = (id: string) =>
    [...(stats.doorAt ?? [])].filter(([k]) => k.split('|').includes(id)).map(([, pt]) => pt);
  const eldersBathNear = (bed: string, baths: readonly string[] = []) =>
    baths.some((c) => {
      if ((stats.shared.get(pairKey(bed, c)) ?? 0) < B.touch_mm) return false;
      if (!stats.doorAt) return true;
      const a = doorsOf(bed);
      const b = doorsOf(c);
      return a.some((p1) =>
        b.some((p2) => Math.hypot(p1.x - p2.x, p1.y - p2.y) <= ELDERS_BATH_PATH_MM),
      );
    });

  // Area fit against share-of-area targets.
  const targets = shareTargets(p, stats);
  const errors: { id: string; pct: number; area: number; target: number }[] = [];
  let minimumMisses = 0;
  for (const r of p.rooms) {
    if (r.key === 'parking') continue;
    const s = stats.rooms.get(r.id);
    const t = targets.get(r.id)!;
    const area = s?.area ?? 0;
    errors.push({ id: r.id, pct: t > 0 ? (Math.abs(area - t) / t) * 100 : 0, area, target: t });
    if (area < r.min_area_mm2) minimumMisses++;
  }
  const mae = errors.reduce((s, e) => s + e.pct, 0) / Math.max(1, errors.length);
  const maxErr = errors.reduce((m, e) => Math.max(m, e.pct), 0);
  const areaFit = clamp(100 - (100 / B.area_error_zero_pct) * mae);

  // Adjacency: must, should and avoid.
  const mustMissing: string[] = [];
  let mustMet = 0;
  let mustOf = 0;
  let shouldW = 0;
  let shouldMetW = 0;
  let shouldMet = 0;
  let shouldOf = 0;
  let avoidHit = 0;
  const met = new Map<string, boolean>();
  for (const e of adj) {
    let ok: boolean;
    if (e.b === ENTRANCE_ROAD)
      // BF-044: the porch's outside wall on the road side is at least its clear width, with its
      // road opening.
      ok =
        door(e.a, OUTSIDE) &&
        (stats.entrance.get(e.a) ?? 0) >=
          (p.rooms.find((r) => r.id === e.a)?.min_width_mm ?? Infinity);
    else if (e.b === 'hall') ok = (e.alternatives ?? []).some((x) => touch(e.a, x));
    else if (e.b === 'elders_bath') ok = p.bathOf.has(e.a) || eldersBathNear(e.a, e.alternatives);
    else if (e.b === ENTRANCE)
      ok = [e.a, ...(e.alternatives ?? [])].some(
        (x) => door(x, OUTSIDE) && (stats.entrance.get(x) ?? 0) >= 1_200,
      );
    else if (e.b === OUTSIDE) ok = (stats.rooms.get(e.a)?.exterior ?? 0) >= B.daylight_mm;
    else if (e.b === 'wet')
      ok = (e.alternatives ?? []).some(
        (x) => (stats.shared.get(pairKey(e.a, x)) ?? 0) >= B.wet_touch_mm,
      );
    else if (e.b === 'not_bedroom')
      ok = stats.doors.some(
        ([x, y]) =>
          (x === e.a || y === e.a) &&
          !['bedroom', 'master_bedroom', 'kids_bedroom'].includes(
            p.rooms.find((r) => r.id === (x === e.a ? y : x))?.type ?? 'bedroom',
          ),
      );
    else if (e.b === 'kitchen_or_dining') ok = (e.alternatives ?? []).some((x) => door(e.a, x));
    else if (e.kind === 'must') ok = touch(e.a, e.b) && door(e.a, e.b);
    else ok = touch(e.a, e.b);
    met.set(`${e.rule}:${e.a}`, ok);
    if (e.kind === 'must') {
      mustOf++;
      if (ok) mustMet++;
      else mustMissing.push(`${e.id} ${name(e.a)}`);
    } else if (e.kind === 'should') {
      shouldOf++;
      shouldW += e.weight;
      if (ok) {
        shouldMet++;
        shouldMetW += e.weight;
      }
    } else if (ok) avoidHit += e.weight;
  }
  const adjacency = clamp(
    (shouldW ? (shouldMetW / shouldW) * 100 : 100) -
      avoidHit * 10 -
      (stats.relaxed ? B.relaxed_penalty : 0),
  );

  // Daylight: habitable rooms and kitchens with an outside wall.
  const lit = p.rooms.filter((r) => r.habitable || r.type === 'kitchen');
  const dark = lit.filter((r) => (stats.rooms.get(r.id)?.exterior ?? 0) < B.daylight_mm);
  const daylight = lit.length ? ((lit.length - dark.length) / lit.length) * 100 : 100;

  // Circulation: passage share of the room floor, less dead ends.
  const carpet = [...stats.rooms.values()].reduce((s, r) => s + r.area, 0) + stats.passageArea;
  const ratio = carpet > 0 ? stats.passageArea / carpet : 0;
  const deadEnds = stats.deadEndsMm.filter((d) => d > B.dead_end_mm);
  const circulation = clamp(
    lerpDown(ratio, B.circulation_full, B.circulation_zero) - deadEnds.length * B.dead_end_penalty,
  );

  // Compactness: aspect and fill of each room's box.
  const shapes = p.rooms
    .filter((r) => r.key !== 'parking')
    .map((r) => {
      const s = stats.rooms.get(r.id);
      if (!s || s.w <= 0 || s.h <= 0) return 0;
      const aspect = Math.max(s.w, s.h) / Math.min(s.w, s.h);
      return Math.min(
        lerpDown(aspect, B.aspect_full, B.aspect_zero),
        clamp(((s.fill - B.fill_zero) / (B.fill_full - B.fill_zero)) * 100),
      );
    });
  const compactness = shapes.reduce((a, b) => a + b, 0) / Math.max(1, shapes.length);

  // Wet clustering.
  const wet = p.rooms.filter((r) => r.wet);
  const clustered = wet.filter((w) =>
    wet.some(
      (x) => x.id !== w.id && (stats.shared.get(pairKey(w.id, x.id)) ?? 0) >= B.wet_touch_mm,
    ),
  );
  const wetScore = wet.length > 1 ? (clustered.length / wet.length) * 100 : 100;

  const values: Record<ScoreComponentKey, number> = {
    area_fit: areaFit,
    adjacency,
    daylight,
    circulation,
    compactness,
    wet_clustering: wetScore,
  };
  const components: ScoreComponent[] = (Object.keys(SCORE_WEIGHTS) as ScoreComponentKey[]).map(
    (key) => ({
      key,
      label: SCORE_LABELS[key],
      value: Math.round(values[key]),
      weight: SCORE_WEIGHTS[key],
    }),
  );
  // BF-192: the priority order where the score is combined (`10` section 8):
  //   1. hard checks (room minimums, coverage, FAR, setbacks, doors, stairs) remove a layout before
  //      it is ever scored, and Vastu never re-admits one (`generateHome`);
  //   2. locks the person set are never moved;
  //   3. the brief's own goals (the six components above);
  //   4. Vastu, a weighted goal only in follow (25) or practical (10) mode, absent when off or
  //      when no active rule can be evaluated (never a zero).
  if (vastu)
    components.push({
      key: 'vastu',
      label: vastu.label,
      value: Math.round(vastu.value),
      weight: vastu.weight,
    });
  const wsum = components.reduce((s, c) => s + c.weight, 0);
  const score = Math.round(
    ((Object.keys(SCORE_WEIGHTS) as ScoreComponentKey[]).reduce(
      (s, k) => s + values[k] * SCORE_WEIGHTS[k],
      0,
    ) +
      (vastu ? vastu.value * vastu.weight : 0)) /
      wsum,
  );

  const metrics: ScoreMetrics = {
    area_error_mean_pct: Math.round(mae * 10) / 10,
    area_error_max_pct: Math.round(maxErr * 10) / 10,
    must_met: mustMet,
    must_of: mustOf,
    should_met: shouldMet,
    should_of: shouldOf,
    circulation_ratio: Math.round(ratio * 1000) / 1000,
    room_minimum_misses: minimumMisses,
  };
  if (!withReasons) return { score, components, reasons: [], metrics, mustMissing };

  // Plain reasons from the components (up to 5 good, 3 to improve).
  const good: string[] = [];
  const bad: string[] = [];
  const bedrooms = p.rooms.filter((r) => r.zone === 'private' && r.habitable && r.key !== 'study');
  const darkBeds = bedrooms.filter((r) => dark.includes(r));
  if (bedrooms.length && !darkBeds.length)
    good.push(
      bedrooms.length === 1
        ? 'The bedroom has an outside wall'
        : `All ${bedrooms.length} bedrooms have an outside wall`,
    );
  const entry = adj.find((e) => e.b === ENTRANCE);
  if (entry && met.get(`${entry.rule}:${entry.a}`)) {
    const into = [entry.a, ...(entry.alternatives ?? [])].find((x) => door(x, OUTSIDE))!;
    good.push(`The main door opens into the ${name(into).toLowerCase()}`);
  }
  const kd = adj.find((e) => e.rule === 'kitchen_dining');
  if (kd && met.get(`${kd.rule}:${kd.a}`)) good.push('The kitchen sits beside the dining area');
  if (wet.length > 1 && clustered.length === wet.length)
    good.push('Bathrooms and the kitchen share walls, so plumbing runs stay short');
  if (stats.passageArea > 0 && ratio <= B.circulation_full)
    good.push(`Passages take about ${Math.round(ratio * 100)} per cent of the floor`);
  if (stats.passageArea === 0) good.push('No space is lost to passages');
  if (mae <= 15) good.push('Room sizes follow the brief closely');
  if (
    p.bathOf.size &&
    adj.filter((e) => e.rule === 'attached_bath').every((e) => met.get(`${e.rule}:${e.a}`))
  )
    good.push(
      p.bathOf.size === 1
        ? 'The attached bathroom opens from its own bedroom'
        : 'Each attached bathroom opens from its own bedroom',
    );

  for (const r of darkBeds) bad.push(`${r.name} has no outside wall`);
  const kitchen = p.rooms.find((r) => r.key === 'kitchen');
  const commons = p.rooms.filter((r) => r.key === 'bath_common');
  if (kitchen && commons.length) {
    const kc = stats.rooms.get(kitchen.id)?.centre;
    for (const c of commons) {
      const cc = stats.rooms.get(c.id)?.centre;
      if (!kc || !cc) continue;
      const d = Math.hypot(kc.x - cc.x, kc.y - cc.y);
      if (d > B.far_plumbing_mm)
        bad.push(
          `The ${c.name.toLowerCase()} is about ${metres(d)} m from the kitchen: plumbing runs are longer`,
        );
    }
  }
  if (kd && !met.get(`${kd.rule}:${kd.a}`)) bad.push('The kitchen does not touch the dining area');
  for (const d of deadEnds) bad.push(`The passage has a dead end of about ${metres(d)} m`);
  if (stats.relaxed) bad.push('Some rooms are reached through another room');
  if (avoidHit) bad.push('A bathroom door opens into the kitchen or dining area');
  if (mae > 25) {
    const worst = [...errors].sort((a, b) => b.pct - a.pct || (a.id < b.id ? -1 : 1))[0]!;
    bad.push(
      `${name(worst.id)} is about ${m2(worst.area)} m² against about ${m2(worst.target)} m² for its share of the brief`,
    );
  }
  if (ratio > B.circulation_zero)
    bad.push(`Passages take about ${Math.round(ratio * 100)} per cent of the floor`);
  const reasons: ScoreReason[] = [
    ...good.slice(0, 5).map((text) => ({ tone: 'good' as const, text })),
    ...bad.slice(0, 3).map((text) => ({ tone: 'bad' as const, text })),
  ];

  return { score, components, reasons, metrics, mustMissing };
}

/**
 * Stats of a finished plan (any engine), read from `analysePlan`: room floor areas inside the wall
 * faces, shared and outside wall lengths per wall piece, doors from the openings. The entrance
 * side is the outward direction `entranceDir` (v1 plans: the top, `{ x: 0, y: -1 }`).
 */
export function statsFromPlan(
  scene: PlanScene,
  entranceDir: Point = { x: 0, y: -1 },
  extra: { deadEndsMm?: number[]; relaxed?: boolean } = {},
  analysis?: PlanAnalysis,
): LayoutStats {
  const an = analysis ?? analysePlan(scene);
  const roomOfFace = an.roomOfFace;
  const rooms = new Map<string, RoomStat>();
  let passageArea = 0;
  for (const g of an.rooms) {
    if (!g.polygon) continue;
    const b = bbox(g.polygon);
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    const stat: RoomStat = {
      area: g.net_area_mm2,
      w,
      h,
      fill: w * h > 0 ? polyArea(g.polygon) / (w * h) : 0,
      exterior: 0,
      centre: centroid(g.polygon),
    };
    if (g.room.id === 'passage' || g.room.name === 'Passage') passageArea += g.net_area_mm2;
    else rooms.set(g.room.id, stat);
  }
  const shared = new Map<string, number>();
  const entrance = new Map<string, number>();
  for (const e of an.edges) {
    const len = e.t1 - e.t0;
    const [fa, fb] = e.faces;
    const ra = fa >= 0 ? roomOfFace.get(fa) : null;
    const rb = fb >= 0 ? roomOfFace.get(fb) : null;
    if (ra && rb) shared.set(pairKey(ra, rb), (shared.get(pairKey(ra, rb)) ?? 0) + len);
    else if (ra || rb) {
      const r = (ra ?? rb)!;
      const s = rooms.get(r);
      if (s) s.exterior += len;
      // Outward normal of the piece seen from the room: towards the room's outside.
      const dx = e.q.x - e.p.x;
      const dy = e.q.y - e.p.y;
      const l = Math.hypot(dx, dy) || 1;
      const nrm = { x: dy / l, y: -dx / l };
      const c = s?.centre ?? { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 };
      const mid = { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 };
      const outward =
        (mid.x - c.x) * nrm.x + (mid.y - c.y) * nrm.y >= 0 ? nrm : { x: -nrm.x, y: -nrm.y };
      if (outward.x * entranceDir.x + outward.y * entranceDir.y >= 0.7)
        entrance.set(r, (entrance.get(r) ?? 0) + len);
    }
  }
  const doors: [string, string][] = [];
  const doorAt = new Map<string, Point>();
  for (const o of an.openings) {
    if (o.opening.kind === 'window' || !o.wall) continue;
    const [l, r] = o.sides;
    if (l && r) doors.push([l, r]);
    else if (l || r) doors.push([(l ?? r)!, OUTSIDE]);
    if (o.centre && (l || r)) doorAt.set(pairKey(l ?? OUTSIDE, r ?? OUTSIDE), o.centre);
  }
  return {
    rooms,
    shared,
    entrance,
    doors,
    passageArea,
    deadEndsMm: extra.deadEndsMm ?? [],
    relaxed: extra.relaxed ?? false,
    doorAt,
  };
}
