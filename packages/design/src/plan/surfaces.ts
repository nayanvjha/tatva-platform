import type { PlanOpening, PlanRoom, PlanScene, PlanSource } from '@tatva/contracts';
import type { Point } from '../geometry';
import {
  analysePlan,
  type OpeningGeom,
  type PlanAnalysis,
  type PlanFace,
  type RoomGeom,
} from './analyse';
import { CODE_FINISHES, finishById, type FinishInfo } from './finishes';
import { levelsByElevation } from './levels';
import { levelWallHeight } from './model';

/**
 * Scenario 2 W2.08 (AD-S2-05): the area of every surface of every closed room, worked out from the
 * model at read time (nothing is stored). Quantities only, in millimetres.
 * - Floor: `RoomGeom.net_area_mm2` (inside the wall faces, less columns, free wall pieces and floor
 *   openings), with the skirting length (inside perimeter less door and passage widths).
 * - Ceiling: flat, equal to the floor area (W2.07 ceiling features are not in the scene yet).
 * - Each wall face round the room (and round free-standing walls inside it): face length times the
 *   room's clear height, less each opening on that face as width times (head less sill); a door's
 *   sill is the floor. With a dado the face splits into the dado band and the part above it.
 * Every surface has a stable reference: `room:<id>:floor`, `room:<id>:ceiling` and
 * `room:<id>:wall:<wallId>:<piece>` (`piece` counts that wall's faces round the room from 0;
 * `:dado` marks the band under a dado line).
 */

export type SurfaceKind = 'floor' | 'wall' | 'ceiling';
export type SurfaceBand = 'full' | 'dado' | 'above_dado';

export interface RoomSurface {
  surface_ref: string;
  surface: SurfaceKind;
  band: SurfaceBand;
  wall_id: string | null;
  /** `<wallId>:<piece>` for a wall face (the `face_finishes` key); null otherwise. */
  face_ref: string | null;
  length_mm: number | null;
  height_mm: number | null;
  gross_mm2: number;
  openings_mm2: number;
  net_mm2: number;
  /** Floor: the room's skirting; a full or dado wall face: that face's skirting; else null. */
  skirting_mm: number | null;
  opening_ids: string[];
  /** The plan sources of the lengths used (walls, the height, openings), for caution flags. */
  sources: PlanSource[];
}

export interface RoomSurfaces {
  room: PlanRoom;
  level_id: string;
  level_name: string | null;
  status: 'measured' | 'not_closed' | 'failed';
  clear_height_mm: number | null;
  height_source: PlanSource | null;
  /** The room's inside perimeter, with free-standing walls inside it (mm). */
  perimeter_mm: number;
  /** Widths of the doors and open passages on the room (taken off the skirting). */
  passage_width_mm: number;
  surfaces: RoomSurface[];
  /** Face finishes the scene holds for faces that no longer bound the room (ignored, never moved). */
  stale_face_refs: string[];
}

export interface SurfaceOptions {
  /** Analyses per level id, to reuse the editor's (`PlanBoqOptions.analyses`). */
  analyses?: ReadonlyMap<string, PlanAnalysis>;
  onRoomError?: (roomId: string, error: unknown) => void;
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

interface Edge {
  wall_id: string;
  a: Point;
  b: Point;
  length: number;
}

/**
 * The inside face lines of one ring, each given the wall whose centre-line side it faces: the
 * parallel side nearest its midpoint (a short step where two walls of different thickness meet in
 * line goes to the nearest side). The lengths add up to the ring's inside perimeter exactly.
 */
function ringEdges(
  centre: readonly Point[],
  walls: readonly string[],
  inner: readonly Point[],
): Edge[] {
  const out: Edge[] = [];
  const n = centre.length;
  for (let j = 0; j < inner.length; j++) {
    const a = inner[j]!;
    const b = inner[(j + 1) % inner.length]!;
    const length = dist(a, b);
    if (length < 1e-6) continue;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    let best = -1;
    let bestScore = Infinity;
    for (let i = 0; i < n; i++) {
      const p = centre[i]!;
      const q = centre[(i + 1) % n]!;
      const l = dist(p, q);
      if (l < 1e-6 || !walls[i]) continue;
      const parallel = Math.abs(ux * ((q.y - p.y) / l) - uy * ((q.x - p.x) / l)) < 0.02;
      const score = distToSegment(m, p, q) + (parallel ? 0 : 1e9);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0) out.push({ wall_id: walls[best]!, a, b, length });
  }
  return out;
}

/** How much of an opening lies below `top` mm from the floor (its sill to its head). */
function openingBelow(o: PlanOpening, top: number): number {
  const sill = o.kind === 'window' ? o.sill_mm : 0;
  const head = sill + o.height_mm;
  return o.width_mm * Math.max(0, Math.min(head, top) - sill);
}

/** The room's clear height: its own ceiling height, else the floor's (or plan's) wall height. */
export function roomClearHeight(
  scene: PlanScene,
  room: PlanRoom,
): { value_mm: number; source: PlanSource } {
  const level = levelWallHeight(scene, room.level_id);
  return room.ceiling_height_mm !== undefined
    ? { value_mm: room.ceiling_height_mm, source: 'user' }
    : { value_mm: level.value_mm, source: level.provenance.source };
}

/** One closed room's surfaces (throws on a geometry fault; the caller lists the room). */
export function measureRoomSurfaces(
  scene: PlanScene,
  an: PlanAnalysis,
  r: RoomGeom,
  openings: readonly OpeningGeom[],
): Omit<RoomSurfaces, 'level_id' | 'level_name' | 'status'> {
  const id = r.room.id;
  const face: PlanFace = an.faces[r.face!]!;
  const height = roomClearHeight(scene, r.room);
  const H = height.value_mm;
  const edges: Edge[] = [
    ...ringEdges(face.polygon, face.ring_walls, r.inner_polygon),
    ...face.holes.flatMap((h, k) => ringEdges(h, face.hole_walls[k] ?? [], r.inner_holes[k] ?? [])),
  ];
  if (!Number.isFinite(r.net_area_mm2)) throw new Error(`Room ${id} has no finite outline`);
  // Walls thicker than the room is wide (`area_exact` false): no inside outline, so no wall faces;
  // the floor and ceiling keep the approximate area, as the BOQ always gave them.
  if (edges.length === 0 && r.area_exact) throw new Error(`Room ${id} has no finite outline`);
  const wallSource = (w: string) => an.walls.get(w)?.wall.length.source;
  const roomWallSources = [...new Set(edges.map((e) => e.wall_id))]
    .sort()
    .map(wallSource)
    .filter((s): s is PlanSource => s !== undefined);
  // Each opening on the room goes to the face of its wall nearest its centre.
  const onEdge = new Map<number, OpeningGeom[]>();
  for (const o of openings) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]!;
      const d =
        (o.centre ? distToSegment(o.centre, e.a, e.b) : 0) +
        (e.wall_id === o.opening.wall_id ? 0 : 1e9);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) onEdge.set(best, [...(onEdge.get(best) ?? []), o]);
  }
  const pieceOf = new Map<string, number>();
  const dado =
    r.room.dado && r.room.dado.height_mm > 0 && r.room.dado.height_mm < H ? r.room.dado : null;
  const surfaces: RoomSurface[] = [];
  const passages = openings.filter((o) => o.opening.kind !== 'window');
  const perimeter = edges.reduce((s, e) => s + e.length, 0);
  const passageWidth = passages.reduce((s, o) => s + o.opening.width_mm, 0);
  surfaces.push({
    surface_ref: `room:${id}:floor`,
    surface: 'floor',
    band: 'full',
    wall_id: null,
    face_ref: null,
    length_mm: null,
    height_mm: null,
    gross_mm2: r.net_area_mm2,
    openings_mm2: 0,
    net_mm2: r.net_area_mm2,
    skirting_mm: Math.max(0, perimeter - passageWidth),
    opening_ids: passages.map((o) => o.opening.id),
    sources: [...roomWallSources, ...passages.map((o) => o.opening.provenance.source)],
  });
  edges.forEach((e, i) => {
    const piece = pieceOf.get(e.wall_id) ?? 0;
    pieceOf.set(e.wall_id, piece + 1);
    const faceRef = `${e.wall_id}:${piece}`;
    const ref = `room:${id}:wall:${faceRef}`;
    const on = onEdge.get(i) ?? [];
    const area = on.reduce((s, o) => s + o.opening.width_mm * o.opening.height_mm, 0);
    const doors = on.filter((o) => o.opening.kind !== 'window');
    const skirting = Math.max(0, e.length - doors.reduce((s, o) => s + o.opening.width_mm, 0));
    const sources = [
      ...[wallSource(e.wall_id)].filter((s): s is PlanSource => s !== undefined),
      height.source,
      ...on.map((o) => o.opening.provenance.source),
    ];
    const base = {
      surface: 'wall' as const,
      wall_id: e.wall_id,
      face_ref: faceRef,
      length_mm: e.length,
    };
    if (!dado) {
      surfaces.push({
        ...base,
        surface_ref: ref,
        band: 'full',
        height_mm: H,
        gross_mm2: e.length * H,
        openings_mm2: area,
        net_mm2: Math.max(0, e.length * H - area),
        skirting_mm: skirting,
        opening_ids: on.map((o) => o.opening.id),
        sources,
      });
      return;
    }
    const D = dado.height_mm;
    const low = on.reduce((s, o) => s + openingBelow(o.opening, D), 0);
    surfaces.push({
      ...base,
      surface_ref: `${ref}:dado`,
      band: 'dado',
      height_mm: D,
      gross_mm2: e.length * D,
      openings_mm2: low,
      net_mm2: Math.max(0, e.length * D - low),
      skirting_mm: skirting,
      opening_ids: on.filter((o) => openingBelow(o.opening, D) > 0).map((o) => o.opening.id),
      sources,
    });
    surfaces.push({
      ...base,
      surface_ref: ref,
      band: 'above_dado',
      height_mm: H - D,
      gross_mm2: e.length * (H - D),
      openings_mm2: area - low,
      net_mm2: Math.max(0, e.length * (H - D) - (area - low)),
      skirting_mm: null,
      opening_ids: on
        .filter((o) => openingBelow(o.opening, H) > openingBelow(o.opening, D))
        .map((o) => o.opening.id),
      sources,
    });
  });
  surfaces.push({
    surface_ref: `room:${id}:ceiling`,
    surface: 'ceiling',
    band: 'full',
    wall_id: null,
    face_ref: null,
    length_mm: null,
    height_mm: null,
    gross_mm2: r.net_area_mm2,
    openings_mm2: 0,
    net_mm2: r.net_area_mm2,
    skirting_mm: null,
    opening_ids: [],
    sources: roomWallSources,
  });
  const faces = new Set(surfaces.map((s) => s.face_ref).filter((f): f is string => f !== null));
  return {
    room: r.room,
    clear_height_mm: H,
    height_source: height.source,
    perimeter_mm: perimeter,
    passage_width_mm: passageWidth,
    surfaces,
    stale_face_refs: Object.keys(r.room.face_finishes ?? {})
      .filter((k) => !faces.has(k))
      .sort(),
  };
}

/** Every room's surfaces, floor by floor (lowest first), in the analysis order of each floor. */
export function surfaceAreas(scene: PlanScene, opts: SurfaceOptions = {}): RoomSurfaces[] {
  const levels = levelsByElevation(scene);
  const multi = levels.length > 1;
  const out: RoomSurfaces[] = [];
  for (const level of levels) {
    const an = opts.analyses?.get(level.id) ?? analysePlan(scene, level.id);
    const openingsOf = new Map<string, OpeningGeom[]>();
    for (const o of an.openings)
      for (const rid of new Set(o.sides.filter((s): s is string => s !== null)))
        openingsOf.set(rid, [...(openingsOf.get(rid) ?? []), o]);
    for (const r of an.rooms) {
      const head = { level_id: level.id, level_name: multi ? level.name : null };
      const empty = {
        room: r.room,
        clear_height_mm: null,
        height_source: null,
        perimeter_mm: 0,
        passage_width_mm: 0,
        surfaces: [],
        stale_face_refs: [],
      };
      if (r.face === null || !r.polygon) {
        out.push({ ...empty, ...head, status: 'not_closed' });
        continue;
      }
      try {
        out.push({
          ...measureRoomSurfaces(scene, an, r, openingsOf.get(r.room.id) ?? []),
          ...head,
          status: 'measured',
        });
      } catch (err) {
        opts.onRoomError?.(r.room.id, err);
        out.push({ ...empty, ...head, status: 'failed' });
      }
    }
  }
  return out;
}

export type FinishFrom = 'face' | 'room' | 'dado' | 'style' | 'none';

/**
 * The finish of one surface (W2.08): a wall face's own finish, then the room's finish for that
 * surface, then the plan style (floor and walls); a dado band takes the dado's finish. Ceilings
 * have no plan style, so a ceiling with no room finish has none chosen.
 */
export function resolveSurfaceFinish(
  scene: Pick<PlanScene, 'style'>,
  room: PlanRoom,
  s: Pick<RoomSurface, 'surface' | 'band' | 'face_ref'>,
): { finish_id: string | null; from: FinishFrom } {
  if (s.surface === 'wall' && s.band === 'dado' && room.dado)
    return { finish_id: room.dado.finish, from: 'dado' };
  if (s.surface === 'wall' && s.face_ref) {
    const own = room.face_finishes?.[s.face_ref];
    if (own) return { finish_id: own, from: 'face' };
  }
  const roomOwn = room.finishes?.[s.surface] ?? null;
  if (roomOwn) return { finish_id: roomOwn, from: 'room' };
  if (s.surface === 'floor') return { finish_id: scene.style.floor, from: 'style' };
  if (s.surface === 'wall') return { finish_id: scene.style.wall, from: 'style' };
  return { finish_id: null, from: 'none' };
}

/** The label of a finish id from the finish source (W0.06 catalogue list, code fallback). */
export function finishLabel(
  id: string | null,
  list: readonly FinishInfo[] = CODE_FINISHES,
): string | null {
  if (!id) return null;
  return finishById(id, list)?.label ?? finishById(id)?.label ?? id;
}
