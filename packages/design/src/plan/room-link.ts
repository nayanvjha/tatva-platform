import {
  DESIGN_SCENE_V2_SCHEMA_VERSION,
  type DesignSceneAny,
  DesignSceneV2,
  type DoorSwing,
  type Measurement,
  type MeasurementSource,
  type MeasurementState,
  type Opening,
  type PlanRoomLinkBase,
  type PlanRoomLinkOpening,
  type PlanScene,
  type PlanSource,
  type Provenance,
  type RoomCorner,
  type RoomNotch,
  type WallSide,
} from '@tatva/contracts';
import { GEOMETRIC_TOLERANCE_MM, type Point, pointInPolygon } from '../geometry';
import { libraryMaterial } from '../library';
import { upgradeScene, wallSpan } from '../outline';
import { NO_CEILING, defaultUncertainty, normaliseSceneStates, stateForSource } from '../scene';
import { type OpeningGeom, analysePlan, pointAt, roomGeom, signedArea, simplify } from './analyse';
import { levelWallHeight, planNorth, stateOfSource } from './model';
import { PLAN_RULES_VERSION } from './validate';

/**
 * Plan room to room-designer link (DS-007, ADR 0004, D-DS-023 to D-DS-029). Two pure functions
 * join the whole-home plan (`PlanScene`, walls stored, rooms traced along wall centre lines) and
 * the one-room designer (`DesignSceneV2`, measured from the inner wall faces). No I/O, clock or
 * randomness; nothing here changes a plan or a scene.
 *
 * `projectPlanRoom` traces one plan room onto its own sheet, as the room designer reads it:
 * - Shape. The traced centre-line outline is simplified (collinear points dropped). Every edge must
 *   be horizontal or vertical within 1 mm (`GEOMETRIC_TOLERANCE_MM`). Four corners give a
 *   `rectangle`; the bounding rectangle less one rectangle at one to four of its corners, and
 *   nowhere else, gives an `l_shape` with those notches. Anything else (an angle, a T, a U, a cut in
 *   the middle of a side) is refused, never adjusted.
 * - Inner faces. Each side moves inward by half the thickness of the wall on it (notch edges too).
 *   Where a side's pieces differ, the thickest is used (the innermost face) and
 *   `INNER_FACE_NOT_STRAIGHT` is noted. Width and depth are the inner x and y extents.
 * - Rounding. Every length is rounded to whole millimetres, half away from zero (so 2,299.5
 *   becomes 2,300), after the inner faces and offsets are worked out in exact arithmetic.
 * - Sides. `north` is the top of the sheet (smallest y), `east` the right, `south` the bottom and
 *   `west` the left. These are sheet directions used by the room designer as layout names; the
 *   geometry is never turned to true north and no orientation is written (D-DS-025). A known north
 *   bearing other than 0 adds `SIDES_FOLLOW_SHEET`. Room x and y are plan x and y less the inner
 *   minimum x and y.
 * - Provenance (D-DS-023). Each length takes the weakest provenance of the walls that define it
 *   (D-DS-024): the width rests on the west and east sides, the depth on the north and south, a
 *   notch on its two inner edges. Weakest is the lowest resulting state, then the largest
 *   uncertainty, then the first wall id. The table below never raises a state; `sensor` lowers the
 *   plan's `calibrated` to the room designer's `estimated` (an unconfirmed laser reading,
 *   D-TB-03) and adds `STATE_LOWERED`.
 *
 *   | Plan source     | Measurement source | on_site_confirmed | State         |
 *   |-----------------|--------------------|-------------------|---------------|
 *   | `user`          | `typed_by_user`    | no                | estimated     |
 *   | `ai_estimate`   | `assumed`          | no                | estimated     |
 *   | `extracted`     | `photo_estimate`   | no                | estimated     |
 *   | `calibrated`    | `pdf_scaled`       | no                | calibrated    |
 *   | `sensor`        | `laser`            | no                | estimated     |
 *   | `site_verified` | `tape`             | yes               | site_verified |
 *
 * - Openings sit on the four outer sides only. Skipped with a note, never moved (D-DS-027): an open
 *   passage (`OPENING_KIND_SKIPPED`), one on a notch edge (`OPENING_ON_NOTCH_SKIPPED`), a door with
 *   no leaf (`DOOR_WITHOUT_LEAF_SKIPPED`) and one that does not fit the side's solid span
 *   (`OPENING_OUTSIDE_SPAN`). The offset runs from the side's start (x 0 for north and south, y 0
 *   for east and west) to the near edge. The hinge end follows PS-1's door drawing (`planSvg`):
 *   `left` is the end towards wall node a, and the leaf opens towards `side` times the left normal
 *   (-dir.y, dir.x). Into the room with the hinge nearer the side's start is `in_left`, nearer its
 *   end `in_right`; away from the room `out`; `sliding` stays.
 * - Not carried: furniture (`FURNITURE_NOT_CARRIED`, DS-037 decides, D-DS-028), columns
 *   (`COLUMNS_NOT_CARRIED`, DS-014), air conditioning (`AC_UNKNOWN`). Materials not in the room
 *   designer's library become null (`MATERIAL_NOT_IN_LIBRARY`). `origin.strategy` is `plan_room`
 *   (D-DS-026).
 *
 * `reconcilePlanRoom` projects the plan room again, reads the room scene, and lists what differs
 * from the stored `PlanRoomLinkBase` on each side. It applies nothing.
 */

// ---------------------------------------------------------------------------------------------
// Codes and messages

export const PROJECTION_REFUSAL_CODES = [
  'ROOM_NOT_FOUND',
  'ROOM_NOT_CLOSED',
  'SHAPE_NOT_SUPPORTED',
  'TOO_LARGE',
  'TOO_MANY_OPENINGS',
] as const;
export type ProjectionRefusal = (typeof PROJECTION_REFUSAL_CODES)[number];

export const PROJECTION_NOTE_CODES = [
  'INNER_FACE_NOT_STRAIGHT',
  'SIDES_FOLLOW_SHEET',
  'STATE_LOWERED',
  'AC_UNKNOWN',
  'OPENING_KIND_SKIPPED',
  'OPENING_ON_NOTCH_SKIPPED',
  'OPENING_OUTSIDE_SPAN',
  'DOOR_SILL_DROPPED',
  'DOOR_WITHOUT_LEAF_SKIPPED',
  'MATERIAL_NOT_IN_LIBRARY',
  'FURNITURE_NOT_CARRIED',
  'COLUMNS_NOT_CARRIED',
] as const;
export type ProjectionNoteCode = (typeof PROJECTION_NOTE_CODES)[number];

export interface ProjectionNote {
  code: ProjectionNoteCode;
  /** Plain English for members (DS-037 shows it): the number and what to do. */
  message: string;
  /** The side, length key, opening id or material the note is about; null for the whole room. */
  ref: string | null;
}

export type RoomProjection =
  | { ok: true; scene: DesignSceneV2; base: PlanRoomLinkBase; notes: ProjectionNote[] }
  | { ok: false; refusal: ProjectionRefusal; message: string };

/** The largest length a room scene holds (`Measurement.value_mm`). */
const MAX_ROOM_MM = 100_000;
const MAX_OPENINGS = 20;
const TOL = GEOMETRIC_TOLERANCE_MM;

// ---------------------------------------------------------------------------------------------
// Numbers

/** Whole millimetres, half away from zero. A millionth is cleared first so that 1,057.4999999
 * from tracing counts as 1,057.5. Never returns -0. */
export function roundMm(v: number): number {
  const a = Math.round(Math.abs(v) * 1e6) / 1e6;
  const r = Math.sign(v) * Math.round(a);
  return r === 0 ? 0 : r;
}

/** `en-IN` digit grouping (12,34,567), as the web's `format.ts`; pure, no Intl. */
export function groupDigitsIn(n: number): string {
  const v = roundMm(n);
  const s = String(Math.abs(v));
  const sign = v < 0 ? '-' : '';
  if (s.length <= 3) return sign + s;
  let rest = s.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${sign}${parts.join(',')},${s.slice(-3)}`;
}

const mmText = (n: number) => `${groupDigitsIn(n)} mm`;

// ---------------------------------------------------------------------------------------------
// Provenance (D-DS-023)

export interface ProvenanceMapping {
  source: MeasurementSource;
  on_site_confirmed: boolean;
  note: string | null;
}

export const PLAN_PROVENANCE_TO_MEASUREMENT: Readonly<Record<PlanSource, ProvenanceMapping>> = {
  user: { source: 'typed_by_user', on_site_confirmed: false, note: null },
  ai_estimate: {
    source: 'assumed',
    on_site_confirmed: false,
    note: 'Estimated by the plan generator',
  },
  extracted: {
    source: 'photo_estimate',
    on_site_confirmed: false,
    note: 'Found in the plan image',
  },
  calibrated: { source: 'pdf_scaled', on_site_confirmed: false, note: null },
  sensor: {
    source: 'laser',
    on_site_confirmed: false,
    note: 'Measured, not yet confirmed on site',
  },
  site_verified: {
    source: 'tape',
    on_site_confirmed: true,
    note: 'Verified on site (plan review)',
  },
};

const STATE_RANK: Record<MeasurementState, number> = {
  estimated: 0,
  calibrated: 1,
  site_verified: 2,
};

/** A plan length as a room-designer `Measurement`, through the fixed table above. The
 * uncertainty is the larger of the plan's and the room designer's default for the new source. */
export function planProvenanceToMeasurement(p: Provenance, valueMm: number): Measurement {
  const row = PLAN_PROVENANCE_TO_MEASUREMENT[p.source];
  const value_mm = roundMm(valueMm);
  return {
    value_mm,
    state: stateForSource(row.source, row.on_site_confirmed),
    source: row.source,
    uncertainty_mm: Math.min(
      5_000,
      Math.max(p.uncertainty_mm, defaultUncertainty(row.source, value_mm)),
    ),
    note: row.note,
    ...(row.on_site_confirmed ? { on_site_confirmed: true } : {}),
  };
}

interface WallProvenance {
  wall_id: string;
  provenance: Provenance;
}

/** The weakest of the provenances a length rests on (D-DS-024): the lowest resulting state, then
 * the largest resulting uncertainty, then the first wall id in sort order. */
function weakest(list: readonly WallProvenance[], valueMm: number): WallProvenance | null {
  let best: { item: WallProvenance; m: Measurement } | null = null;
  for (const item of [...list].sort((a, b) => (a.wall_id < b.wall_id ? -1 : 1))) {
    const m = planProvenanceToMeasurement(item.provenance, valueMm);
    if (
      !best ||
      STATE_RANK[m.state] < STATE_RANK[best.m.state] ||
      (m.state === best.m.state && m.uncertainty_mm > best.m.uncertainty_mm)
    ) {
      best = { item, m };
    }
  }
  return best?.item ?? null;
}

// ---------------------------------------------------------------------------------------------
// Outline

interface CentreNotch {
  corner: RoomCorner;
  /** Centre-line position of the notch's vertical inner edge (x) and horizontal inner edge (y). */
  x: number;
  y: number;
}

interface Outline {
  X0: number;
  X1: number;
  Y0: number;
  Y1: number;
  notches: CentreNotch[];
}

const CORNERS: readonly RoomCorner[] = ['nw', 'ne', 'sw', 'se'];
const isWest = (c: RoomCorner) => c === 'nw' || c === 'sw';
const isNorth = (c: RoomCorner) => c === 'nw' || c === 'ne';
const near = (a: number, b: number) => Math.abs(a - b) <= TOL;

/** The bounding rectangle and corner notches of a simplified centre-line polygon, or null when it
 * is not a rectangle with zero to four corner notches. */
function readOutline(poly: readonly Point[]): Outline | null {
  if (poly.length < 4) return null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (!near(a.x, b.x) && !near(a.y, b.y)) return null;
  }
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const X0 = Math.min(...xs);
  const X1 = Math.max(...xs);
  const Y0 = Math.min(...ys);
  const Y1 = Math.max(...ys);
  const has = (x: number, y: number) => poly.some((p) => near(p.x, x) && near(p.y, y));
  const notches: CentreNotch[] = [];
  const expected: Point[] = [];
  for (const corner of CORNERS) {
    const cx = isWest(corner) ? X0 : X1;
    const cy = isNorth(corner) ? Y0 : Y1;
    if (has(cx, cy)) {
      expected.push({ x: cx, y: cy });
      continue;
    }
    const onSide = poly.filter((p) => near(p.x, cx));
    const onTop = poly.filter((p) => near(p.y, cy));
    if (onSide.length === 0 || onTop.length === 0) return null;
    const y = onSide.reduce((b, p) => (Math.abs(p.y - cy) < Math.abs(b.y - cy) ? p : b)).y;
    const x = onTop.reduce((b, p) => (Math.abs(p.x - cx) < Math.abs(b.x - cx) ? p : b)).x;
    notches.push({ corner, x, y });
    expected.push({ x: cx, y }, { x, y }, { x, y: cy });
  }
  if (expected.length !== poly.length) return null;
  if (!expected.every((e) => has(e.x, e.y))) return null;
  if (!poly.every((p) => expected.some((e) => near(e.x, p.x) && near(e.y, p.y)))) return null;
  let perimeter = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    perimeter += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  }
  const area =
    (X1 - X0) * (Y1 - Y0) -
    notches.reduce((s, n) => {
      const cx = isWest(n.corner) ? X0 : X1;
      const cy = isNorth(n.corner) ? Y0 : Y1;
      return s + Math.abs(n.x - cx) * Math.abs(n.y - cy);
    }, 0);
  if (Math.abs(Math.abs(signedArea([...poly])) - area) > perimeter * TOL) return null;
  return { X0, X1, Y0, Y1, notches };
}

/** A side of the centre-line outline: an outer side by its name, or a notch edge. */
type SideKey = WallSide | `notch:${RoomCorner}:${'x' | 'y'}`;

interface Side {
  key: SideKey;
  horizontal: boolean;
  /** The fixed coordinate (y for horizontal sides, x for vertical) and the range along it. */
  at: number;
  from: number;
  to: number;
  walls: Set<string>;
}

const SIDE_LABEL: Record<WallSide, string> = {
  north: 'top (north)',
  east: 'right (east)',
  south: 'bottom (south)',
  west: 'left (west)',
};
const sideLabel = (k: SideKey) =>
  k.startsWith('notch:')
    ? `${k.slice(6, 8).toUpperCase()} corner cut-out`
    : SIDE_LABEL[k as WallSide];

function outlineSides(poly: readonly Point[], o: Outline): Side[] {
  const sides: Side[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const horizontal = near(a.y, b.y);
    const at = horizontal ? (a.y + b.y) / 2 : (a.x + b.x) / 2;
    const from = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const to = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    let key: SideKey;
    if (horizontal && near(at, o.Y0)) key = 'north';
    else if (horizontal && near(at, o.Y1)) key = 'south';
    else if (!horizontal && near(at, o.X0)) key = 'west';
    else if (!horizontal && near(at, o.X1)) key = 'east';
    else {
      const n = o.notches.find((x) => near(horizontal ? x.y : x.x, at));
      if (!n) continue;
      key = `notch:${n.corner}:${horizontal ? 'y' : 'x'}`;
    }
    sides.push({ key, horizontal, at, from, to, walls: new Set() });
  }
  return sides;
}

function sideAt(sides: readonly Side[], p: Point): Side | undefined {
  return sides.find((s) => {
    const fixed = s.horizontal ? p.y : p.x;
    const along = s.horizontal ? p.x : p.y;
    return near(fixed, s.at) && along >= s.from - TOL && along <= s.to + TOL;
  });
}

/** Which way is into the room from each outer side. */
const INWARD: Record<WallSide, Point> = {
  north: { x: 0, y: 1 },
  south: { x: 0, y: -1 },
  west: { x: 1, y: 0 },
  east: { x: -1, y: 0 },
};

// ---------------------------------------------------------------------------------------------
// Projection

const refuse = (refusal: ProjectionRefusal, message: string): RoomProjection => ({
  ok: false,
  refusal,
  message,
});

const tooLarge = (name: string, what: string, valueMm: number) =>
  refuse(
    'TOO_LARGE',
    `${name}: the ${what} is ${mmText(valueMm)}. The room designer holds rooms up to ${mmText(MAX_ROOM_MM)}; split the room in the plan.`,
  );

/**
 * Parses a projected scene and checks that the room designer's own state rule
 * (`normaliseSceneStates`) changes nothing. A failure is a bug in the projection, so it throws,
 * naming the room id.
 */
export function parseProjectedScene(scene: unknown, roomId: string): DesignSceneV2 {
  const parsed = DesignSceneV2.safeParse(scene);
  if (!parsed.success) {
    throw new Error(
      `Projection of plan room ${roomId} is not a valid room scene: ${parsed.error.issues
        .map((i) => `${i.path.join('.')} ${i.message}`)
        .join('; ')}`,
    );
  }
  if (JSON.stringify(normaliseSceneStates(parsed.data)) !== JSON.stringify(parsed.data)) {
    throw new Error(`Projection of plan room ${roomId} carries a measurement state it may not.`);
  }
  return parsed.data;
}

export function projectPlanRoom(
  plan: PlanScene,
  roomId: string,
  options: { name?: string; planVersion?: number | null } = {},
): RoomProjection {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) {
    return refuse(
      'ROOM_NOT_FOUND',
      `This plan has no room ${roomId}. Pick a room on the plan and try again.`,
    );
  }
  const analysis = analysePlan(plan, room.level_id);
  const geom = roomGeom(analysis, roomId);
  if (!geom || !geom.polygon || geom.face === null) {
    return refuse(
      'ROOM_NOT_CLOSED',
      `${room.name} is not closed by walls. Join its walls so the room is closed, then try again.`,
    );
  }
  const poly = simplify(geom.polygon);
  const outline = readOutline(poly);
  if (!outline) {
    return refuse(
      'SHAPE_NOT_SUPPORTED',
      `${room.name} has an angled wall or a shape with a cut-out in the middle of a side. The room designer can open rectangular and L-shaped rooms.`,
    );
  }
  const notes: ProjectionNote[] = [];
  const note = (code: ProjectionNoteCode, message: string, ref: string | null = null) =>
    notes.push({ code, message, ref });

  // Wall pieces on each side of the outline.
  const sides = outlineSides(poly, outline);
  const wallById = new Map(plan.walls.map((w) => [w.id, w]));
  const face = analysis.faces[geom.face]!;
  for (const ei of face.edges) {
    const e = analysis.edges[ei]!;
    const side = sideAt(sides, { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 });
    side?.walls.add(e.wall_id);
  }
  const sideOf = (key: SideKey) => sides.find((s) => s.key === key);
  const thicknessOf = (key: SideKey): number => {
    const side = sideOf(key);
    const ts = [...(side?.walls ?? [])].map((id) => wallById.get(id)?.thickness_mm ?? 0);
    if (ts.length === 0) return 0;
    const max = Math.max(...ts);
    const min = Math.min(...ts);
    if (max - min > 0) {
      note(
        'INNER_FACE_NOT_STRAIGHT',
        `The ${sideLabel(key)} wall of ${room.name} changes thickness by ${mmText(max - min)}, so its inner face is not straight. The room uses the face of the thickest piece; check this length on site.`,
        key,
      );
    }
    return max;
  };
  const wallsOf = (...keys: SideKey[]): WallProvenance[] =>
    [...new Set(keys.flatMap((k) => [...(sideOf(k)?.walls ?? [])]))].flatMap((id) => {
      const w = wallById.get(id);
      return w ? [{ wall_id: id, provenance: w.length }] : [];
    });

  // Inner faces (exact; rounded when written).
  const t = {
    north: thicknessOf('north'),
    south: thicknessOf('south'),
    west: thicknessOf('west'),
    east: thicknessOf('east'),
  };
  const ix0 = outline.X0 + t.west / 2;
  const ix1 = outline.X1 - t.east / 2;
  const iy0 = outline.Y0 + t.north / 2;
  const iy1 = outline.Y1 - t.south / 2;
  const W = roundMm(ix1 - ix0);
  const D = roundMm(iy1 - iy0);
  const name = (options.name?.trim() || room.name).slice(0, 80);
  if (W < 1 || D < 1) {
    return refuse(
      'SHAPE_NOT_SUPPORTED',
      `${room.name} is narrower than its walls are thick. Make the room larger or the walls thinner in the plan.`,
    );
  }
  if (W > MAX_ROOM_MM) return tooLarge(room.name, 'width', W);
  if (D > MAX_ROOM_MM) return tooLarge(room.name, 'depth', D);

  const innerNotches = outline.notches.map((n) => {
    const tx = thicknessOf(`notch:${n.corner}:x`);
    const ty = thicknessOf(`notch:${n.corner}:y`);
    const fx = n.x + (isWest(n.corner) ? tx / 2 : -tx / 2);
    const fy = n.y + (isNorth(n.corner) ? ty / 2 : -ty / 2);
    return {
      corner: n.corner,
      width: roundMm(isWest(n.corner) ? fx - ix0 : ix1 - fx),
      depth: roundMm(isNorth(n.corner) ? fy - iy0 : iy1 - fy),
    };
  });
  const byCorner = new Map(innerNotches.map((n) => [n.corner, n]));
  const meets = (a: RoomCorner, b: RoomCorner, along: 'width' | 'depth', total: number) => {
    const na = byCorner.get(a);
    const nb = byCorner.get(b);
    return !!na && !!nb && na[along] + nb[along] >= total;
  };
  if (
    innerNotches.some((n) => n.width < 1 || n.depth < 1 || n.width >= W || n.depth >= D) ||
    meets('nw', 'ne', 'width', W) ||
    meets('sw', 'se', 'width', W) ||
    meets('nw', 'sw', 'depth', D) ||
    meets('ne', 'se', 'depth', D)
  ) {
    return refuse(
      'SHAPE_NOT_SUPPORTED',
      `Two corner cut-outs of ${room.name} meet inside the walls, or one is as large as the room. The room designer needs some wall between them; move a wall in the plan.`,
    );
  }

  // Lengths with their provenance.
  const states: Record<string, MeasurementState> = {};
  const lengthOf = (
    key: string,
    label: string,
    valueMm: number,
    rests: WallProvenance[],
    fallback: Provenance,
  ): Measurement => {
    const p = weakest(rests, valueMm)?.provenance ?? fallback;
    const m = planProvenanceToMeasurement(p, valueMm);
    if (STATE_RANK[m.state] < STATE_RANK[stateOfSource(p.source)]) {
      note(
        'STATE_LOWERED',
        `${label} (${mmText(m.value_mm)}) was measured but not confirmed on site, so it opens as estimated. Confirm it on site in the room designer.`,
        key,
      );
    }
    states[key] = m.state;
    return m;
  };
  const height = levelWallHeight(plan, room.level_id);
  if (height.value_mm > MAX_ROOM_MM) return tooLarge(room.name, 'ceiling height', height.value_mm);
  // A closed room always has walls on every side; the plan height's provenance is only a
  // type-level fallback for a side with no wall.
  const fallback = height.provenance;
  const width = lengthOf('width', 'The width', W, wallsOf('west', 'east'), fallback);
  const depth = lengthOf('depth', 'The depth', D, wallsOf('north', 'south'), fallback);
  const ceiling = lengthOf(
    'ceiling_height',
    'The ceiling height',
    height.value_mm,
    [{ wall_id: '', provenance: height.provenance }],
    fallback,
  );
  const notches: RoomNotch[] = CORNERS.flatMap((corner) => {
    const n = byCorner.get(corner);
    if (!n) return [];
    const rests = wallsOf(`notch:${corner}:x`, `notch:${corner}:y`);
    const label = `The ${corner.toUpperCase()} cut-out`;
    return [
      {
        corner,
        width: lengthOf(`notch:${corner}:width`, `${label} width`, n.width, rests, fallback),
        depth: lengthOf(`notch:${corner}:depth`, `${label} depth`, n.depth, rests, fallback),
      },
    ];
  });

  // Wall thickness: the most common among the bounding walls, ties to the thicker (D-DS-024).
  const count = new Map<number, number>();
  for (const id of new Set(sides.flatMap((s) => [...s.walls]))) {
    const th = wallById.get(id)?.thickness_mm;
    if (th !== undefined) count.set(th, (count.get(th) ?? 0) + 1);
  }
  let wallThickness: number | null = null;
  for (const [th, c] of count) {
    const best = wallThickness === null ? 0 : count.get(wallThickness)!;
    if (wallThickness === null || c > best || (c === best && th > wallThickness))
      wallThickness = th;
  }

  const shape = notches.length > 0 ? 'l_shape' : 'rectangle';
  const draft: DesignSceneV2 = {
    schema_version: DESIGN_SCENE_V2_SCHEMA_VERSION,
    units: 'mm',
    room: {
      id: room.id,
      name,
      room_type: room.type,
      shape,
      width,
      depth,
      ceiling_height: ceiling,
      air_conditioned: false,
      openings: [],
      floor_material_id: null,
      wall_material_id: null,
      notches,
      wall_thickness_mm: wallThickness,
    },
    ceiling: { ...NO_CEILING },
    objects: [],
    structure: [],
    services: [],
    rule_overrides: [],
    origin: { kind: 'blank', idea_id: null, strategy: 'plan_room' },
  };

  // Openings.
  const openings: Opening[] = [];
  for (const og of analysis.openings) {
    if (og.sides[0] !== roomId && og.sides[1] !== roomId) continue;
    const projected = projectOpening(og, sides, { ix0, iy0 }, draft, room.name, note);
    if (projected) openings.push(projected.opening);
  }
  if (openings.length > MAX_OPENINGS) {
    return refuse(
      'TOO_MANY_OPENINGS',
      `${room.name} has ${openings.length} doors and windows. The room designer holds up to ${MAX_OPENINGS}; remove some in the plan.`,
    );
  }
  for (const o of openings) states[`opening:${o.id}:width`] = o.width.state;

  // Materials: the room's own finish, else the plan style (D-DS-026).
  const material = (kind: 'floor' | 'wall'): string | null => {
    const id = room.finishes?.[kind] ?? plan.style[kind];
    if (libraryMaterial(id)) return id;
    note(
      'MATERIAL_NOT_IN_LIBRARY',
      `The ${kind} finish "${id}" is not in the room designer's library yet, so it is left unset. Choose a ${kind} finish in the room designer.`,
      id,
    );
    return null;
  };
  const floorId = material('floor');
  const wallId = material('wall');

  const north = planNorth(plan);
  if (north && north.bearing_deg !== 0) {
    note(
      'SIDES_FOLLOW_SHEET',
      `Side names follow the drawing; true north is ${Number(north.bearing_deg.toFixed(1))} degrees clockwise from the top.`,
    );
  }
  note(
    'AC_UNKNOWN',
    'The plan does not say whether this room is air-conditioned. Set it in the room designer.',
  );
  note(
    'FURNITURE_NOT_CARRIED',
    'Furniture from the plan is not brought across yet. Place furniture in the room designer.',
  );
  const columns = plan.columns.filter(
    (c) => c.level_id === room.level_id && pointInPolygon({ x: c.x_mm, y: c.y_mm }, poly),
  );
  if (columns.length > 0) {
    note(
      'COLUMNS_NOT_CARRIED',
      `${columns.length} column${columns.length === 1 ? '' : 's'} in this room ${columns.length === 1 ? 'is' : 'are'} not brought across yet. Add ${columns.length === 1 ? 'it' : 'them'} in the room designer.`,
    );
  }

  const scene = parseProjectedScene(
    {
      ...draft,
      room: {
        ...draft.room,
        openings,
        floor_material_id: floorId,
        wall_material_id: wallId,
      },
    },
    roomId,
  );
  const base: PlanRoomLinkBase = {
    room_id: room.id,
    level_id: room.level_id,
    plan_version: options.planVersion ?? null,
    engine: PLAN_RULES_VERSION,
    shape,
    width_mm: width.value_mm,
    depth_mm: depth.value_mm,
    ceiling_height_mm: ceiling.value_mm,
    wall_thickness_mm: wallThickness,
    notches: notches.map((n) => ({
      corner: n.corner,
      width_mm: n.width.value_mm,
      depth_mm: n.depth.value_mm,
    })),
    openings: openings.map(linkOpening),
    states,
  };
  return { ok: true, scene, base, notes };
}

function linkOpening(o: Opening): PlanRoomLinkOpening {
  return {
    id: o.id,
    kind: o.kind,
    wall: o.wall,
    offset_mm: o.offset_mm,
    width_mm: o.width.value_mm,
    height_mm: o.height_mm,
    sill_mm: o.sill_mm,
    swing: o.swing,
  };
}

function projectOpening(
  og: OpeningGeom,
  sides: readonly Side[],
  inner: { ix0: number; iy0: number },
  draft: DesignSceneV2,
  roomName: string,
  note: (code: ProjectionNoteCode, message: string, ref?: string | null) => void,
): { opening: Opening } | null {
  const o = og.opening;
  const label = `${o.kind === 'window' ? 'Window' : o.kind === 'door' ? 'Door' : 'Opening'} ${o.id}`;
  if (o.kind === 'opening') {
    note(
      'OPENING_KIND_SKIPPED',
      `${label} is an open passage with no door. The room designer cannot hold one yet, so it is left out; add a door there if there is one.`,
      o.id,
    );
    return null;
  }
  const side = og.centre && og.wall ? sideAt(sides, og.centre) : undefined;
  if (!side || !og.centre || !og.wall) {
    note(
      'OPENING_OUTSIDE_SPAN',
      `${label} does not sit on a wall of ${roomName}, so it is left out. Check it in the plan.`,
      o.id,
    );
    return null;
  }
  if (side.key.startsWith('notch:')) {
    note(
      'OPENING_ON_NOTCH_SKIPPED',
      `${label} is on the wall of a corner cut-out. The room designer holds doors and windows on the four outer walls only, so it is left out.`,
      o.id,
    );
    return null;
  }
  const wall = side.key as WallSide;
  if (o.kind === 'door' && o.swing === 'none') {
    note(
      'DOOR_WITHOUT_LEAF_SKIPPED',
      `${label} has no door leaf drawn. Set how it opens in the plan, or add it in the room designer; it is left out rather than guessed.`,
      o.id,
    );
    return null;
  }
  const horizontal = wall === 'north' || wall === 'south';
  const centreAlong = horizontal ? og.centre.x - inner.ix0 : og.centre.y - inner.iy0;
  const offset = roundMm(centreAlong - o.width_mm / 2);
  const width = planProvenanceToMeasurement(o.provenance, o.width_mm);
  const span = wallSpan(draft, wall);
  if (offset < span.from_mm || offset + width.value_mm > span.to_mm) {
    note(
      'OPENING_OUTSIDE_SPAN',
      `${label} runs past the solid ${SIDE_LABEL[wall]} wall of ${roomName} (it would start at ${mmText(offset)} on a wall from ${mmText(span.from_mm)} to ${mmText(span.to_mm)}). It is left out, not moved; fix it in the plan.`,
      o.id,
    );
    return null;
  }
  let swing: DoorSwing | null = null;
  let sill = o.sill_mm;
  if (o.kind === 'door') {
    if (o.sill_mm > 0) {
      note(
        'DOOR_SILL_DROPPED',
        `${label} had a ${mmText(o.sill_mm)} sill in the plan; the room designer places doors at floor level.`,
        o.id,
      );
    }
    sill = 0;
    if (o.swing === 'sliding') swing = 'sliding';
    else {
      // PS-1's drawing: `left` hinges at the end towards node a, the leaf opens to side x left normal.
      const g = og.wall;
      const hinge = pointAt(g, o.offset_mm + (o.swing === 'left' ? -1 : 1) * (o.width_mm / 2));
      const leaf = { x: -g.dir.y * o.side, y: g.dir.x * o.side };
      const into = leaf.x * INWARD[wall].x + leaf.y * INWARD[wall].y > 0;
      const hingeNearStart = horizontal ? hinge.x < og.centre.x : hinge.y < og.centre.y;
      swing = into ? (hingeNearStart ? 'in_left' : 'in_right') : 'out';
    }
  }
  return {
    opening: {
      id: o.id,
      kind: o.kind,
      wall,
      offset_mm: offset,
      width,
      height_mm: o.height_mm,
      sill_mm: sill,
      swing,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Reconcile

export type RoomLinkDifferenceKind =
  | 'size'
  | 'opening_added'
  | 'opening_removed'
  | 'opening_moved'
  | 'opening_resized'
  | 'measurement_state'
  | 'shape';

export interface RoomLinkDifference {
  key: string;
  label: string;
  base: number | string | null;
  plan: number | string | null;
  room: number | string | null;
  changed_in: 'plan' | 'room' | 'both';
  kind: RoomLinkDifferenceKind;
}

export interface RoomLinkReport {
  status: 'in_step' | 'changed' | 'plan_room_unavailable';
  differences: RoomLinkDifference[];
}

/** One side of the link in the base's terms. */
interface LinkSide {
  shape: string;
  width: number;
  depth: number;
  ceiling_height: number;
  wall_thickness: number | null;
  notches: Map<RoomCorner, { width_mm: number; depth_mm: number }>;
  openings: Map<string, PlanRoomLinkOpening>;
  states: Record<string, string>;
}

function sideFromBase(b: PlanRoomLinkBase): LinkSide {
  return {
    shape: b.shape,
    width: b.width_mm,
    depth: b.depth_mm,
    ceiling_height: b.ceiling_height_mm,
    wall_thickness: b.wall_thickness_mm,
    notches: new Map(b.notches.map((n) => [n.corner, n])),
    openings: new Map(b.openings.map((o) => [o.id, o])),
    states: b.states,
  };
}

function sideFromScene(input: DesignSceneAny): LinkSide {
  const s = upgradeScene(input);
  const states: Record<string, string> = {
    width: s.room.width.state,
    depth: s.room.depth.state,
    ceiling_height: s.room.ceiling_height.state,
  };
  for (const n of s.room.notches) {
    states[`notch:${n.corner}:width`] = n.width.state;
    states[`notch:${n.corner}:depth`] = n.depth.state;
  }
  for (const o of s.room.openings) states[`opening:${o.id}:width`] = o.width.state;
  return {
    shape: s.room.shape,
    width: s.room.width.value_mm,
    depth: s.room.depth.value_mm,
    ceiling_height: s.room.ceiling_height.value_mm,
    wall_thickness: s.room.wall_thickness_mm,
    notches: new Map(
      s.room.notches.map((n) => [
        n.corner,
        { width_mm: n.width.value_mm, depth_mm: n.depth.value_mm },
      ]),
    ),
    openings: new Map(s.room.openings.map((o) => [o.id, linkOpening(o)])),
    states,
  };
}

type Value = number | string | null;
/** Numbers within 1 mm are equal. */
const same = (a: Value, b: Value) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= TOL : a === b;

const valueText = (v: Value, unit: boolean) =>
  v === null ? 'none' : typeof v === 'number' ? (unit ? mmText(v) : groupDigitsIn(v)) : v;

const WHERE: Record<RoomLinkDifference['changed_in'], string> = {
  plan: 'changed in the plan',
  room: 'changed in the room designer',
  both: 'changed in both',
};

const openingText = (o: PlanRoomLinkOpening | undefined): string | null =>
  o ? `${o.kind}, ${o.wall} wall at ${mmText(o.offset_mm)}, ${mmText(o.width_mm)} wide` : null;

/**
 * Compares the stored base with the plan room projected again and with the room scene. Data only:
 * nothing is applied, and neither input is changed.
 */
export function reconcilePlanRoom(input: {
  base: PlanRoomLinkBase;
  plan: PlanScene;
  scene: DesignSceneAny;
}): RoomLinkReport {
  const { base } = input;
  const projection = projectPlanRoom(input.plan, base.room_id, { planVersion: base.plan_version });
  if (!projection.ok) {
    return {
      status: 'plan_room_unavailable',
      differences: [
        {
          key: 'room',
          label: projection.message,
          base: base.room_id,
          plan: null,
          room: upgradeScene(input.scene).room.id,
          changed_in: 'plan',
          kind: 'shape',
        },
      ],
    };
  }
  const b = sideFromBase(base);
  const p = sideFromBase(projection.base);
  const r = sideFromScene(input.scene);
  const out: RoomLinkDifference[] = [];
  const compare = (
    key: string,
    name: string,
    kind: RoomLinkDifferenceKind,
    bv: Value,
    pv: Value,
    rv: Value,
    unit = true,
  ) => {
    const inPlan = !same(bv, pv);
    const inRoom = !same(bv, rv);
    if (!inPlan && !inRoom) return;
    const changed_in = inPlan && inRoom ? 'both' : inPlan ? 'plan' : 'room';
    const where =
      changed_in === 'both'
        ? same(pv, rv)
          ? 'changed in both, to the same value'
          : 'changed in both, differently'
        : WHERE[changed_in];
    out.push({
      key,
      label: `${name}: plan ${valueText(pv, unit)}, room ${valueText(rv, unit)} (${where})`,
      base: bv,
      plan: pv,
      room: rv,
      changed_in,
      kind,
    });
  };

  compare('shape', 'Shape', 'shape', b.shape, p.shape, r.shape);
  compare('width', 'Width', 'size', b.width, p.width, r.width);
  compare('depth', 'Depth', 'size', b.depth, p.depth, r.depth);
  compare(
    'ceiling_height',
    'Ceiling height',
    'size',
    b.ceiling_height,
    p.ceiling_height,
    r.ceiling_height,
  );
  compare(
    'wall_thickness',
    'Wall thickness',
    'size',
    b.wall_thickness,
    p.wall_thickness,
    r.wall_thickness,
  );
  for (const corner of CORNERS) {
    const [bn, pn, rn] = [b.notches.get(corner), p.notches.get(corner), r.notches.get(corner)];
    if (!bn && !pn && !rn) continue;
    const label = `${corner.toUpperCase()} corner cut-out`;
    for (const dim of ['width', 'depth'] as const) {
      const k = `${dim}_mm` as const;
      compare(
        `notch:${corner}:${dim}`,
        `${label} ${dim}`,
        'size',
        bn?.[k] ?? null,
        pn?.[k] ?? null,
        rn?.[k] ?? null,
      );
    }
  }

  const ids = [...new Set([...b.openings.keys(), ...p.openings.keys(), ...r.openings.keys()])];
  for (const id of ids.sort()) {
    const [bo, po, ro] = [b.openings.get(id), p.openings.get(id), r.openings.get(id)];
    const kindName = (bo ?? po ?? ro)!.kind === 'door' ? 'Door' : 'Window';
    const key = `opening:${id}`;
    if (!bo) {
      compare(key, `${kindName} ${id}`, 'opening_added', null, openingText(po), openingText(ro));
      continue;
    }
    if (!po || !ro) {
      compare(
        key,
        `${kindName} ${id}`,
        'opening_removed',
        openingText(bo),
        openingText(po),
        openingText(ro),
      );
      continue;
    }
    compare(`${key}:wall`, `${kindName} ${id} wall`, 'opening_moved', bo.wall, po.wall, ro.wall);
    compare(
      `${key}:offset`,
      `${kindName} ${id} position`,
      'opening_moved',
      bo.offset_mm,
      po.offset_mm,
      ro.offset_mm,
    );
    compare(
      `${key}:swing`,
      `${kindName} ${id} swing`,
      'opening_moved',
      bo.swing,
      po.swing,
      ro.swing,
    );
    compare(`${key}:kind`, `${kindName} ${id} kind`, 'opening_resized', bo.kind, po.kind, ro.kind);
    compare(
      `${key}:width`,
      `${kindName} ${id} width`,
      'opening_resized',
      bo.width_mm,
      po.width_mm,
      ro.width_mm,
    );
    compare(
      `${key}:height`,
      `${kindName} ${id} height`,
      'opening_resized',
      bo.height_mm,
      po.height_mm,
      ro.height_mm,
    );
    compare(
      `${key}:sill`,
      `${kindName} ${id} sill`,
      'opening_resized',
      bo.sill_mm,
      po.sill_mm,
      ro.sill_mm,
    );
  }

  // Measurement states, for lengths all three sides hold.
  const STATE_NAME: Record<string, string> = {
    estimated: 'estimated',
    calibrated: 'calibrated',
    site_verified: 'site verified',
  };
  for (const k of Object.keys(b.states).sort()) {
    const [bs, ps, rs] = [b.states[k], p.states[k], r.states[k]];
    if (bs === undefined || ps === undefined || rs === undefined) continue;
    const name = `Measurement of ${k.replace(/:/g, ' ').replace(/_/g, ' ')}`;
    const inPlan = bs !== ps;
    const inRoom = bs !== rs;
    if (!inPlan && !inRoom) continue;
    const changed_in = inPlan && inRoom ? 'both' : inPlan ? 'plan' : 'room';
    out.push({
      key: `state:${k}`,
      label: `${name}: plan ${STATE_NAME[ps] ?? ps}, room ${STATE_NAME[rs] ?? rs} (${
        changed_in === 'both'
          ? ps === rs
            ? 'changed in both, to the same value'
            : 'changed in both, differently'
          : WHERE[changed_in]
      })`,
      base: bs,
      plan: ps,
      room: rs,
      changed_in,
      kind: 'measurement_state',
    });
  }

  out.sort((x, y) =>
    x.kind !== y.kind ? (x.kind < y.kind ? -1 : 1) : x.key < y.key ? -1 : x.key > y.key ? 1 : 0,
  );
  return { status: out.length > 0 ? 'changed' : 'in_step', differences: out };
}
