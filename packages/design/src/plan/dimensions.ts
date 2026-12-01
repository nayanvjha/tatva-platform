import {
  type PlanAnnotation,
  type PlanDimAnchor,
  type PlanDimension,
  PlanLimits,
  type PlanScene,
} from '@tatva/contracts';
import type { Point } from '../geometry';
import {
  analysePlan,
  type PlanAnalysis,
  pointAt,
  polygonCentroid,
  SNAP_TOLERANCE_MM,
  wallGeoms,
  isAxisRectangle,
} from './analyse';
import { PlanCommandError } from './errors';
import { wallFaces } from './faces';
import { nextPlanId, planLevel, stateOfSource } from './model';

/**
 * Dimension lines and notes (DS-029), stored in `plan-2` exactly as DS-006 defined them:
 *
 * - A dimension joins two anchors. An anchor is a node (the dimension follows it) or a fixed
 *   point. The number shown is always worked out from the geometry; a dimension never sets
 *   geometry and never stores its value (D-DS-081).
 * - When an anchored node is deleted, `cleanPlanReferences` keeps its last position as a point
 *   anchor, so the line stays where it was. An end that is a point is shown as "not attached"
 *   (dashed): `plan-2` has no field to tell a point placed free from one left behind (D-DS-082).
 * - A note (`PlanAnnotation`) is text only, up to 200 characters, in three sizes and turned 0 or
 *   90 degrees. A note with a target (a room, a wall or a door or window) moves with it
 *   (`carryAttachedNotes`); a removed target leaves the note where it was, pointing at nothing.
 * - Automatic room sizes are drawn from the analysis, never stored as dimensions
 *   (`roomSizeLines`). `plan-2` has no field for their on or off switch, so it is kept on the
 *   device (D-DS-085).
 */

export type AnnotateCommand =
  | {
      type: 'add_dimension';
      a: PlanDimAnchor;
      b: PlanDimAnchor;
      offset_mm: number;
      kind?: PlanDimension['kind'];
      id?: string;
      level_id?: string;
    }
  | {
      type: 'update_dimension';
      id: string;
      patch: Partial<Pick<PlanDimension, 'a' | 'b' | 'offset_mm' | 'kind'>>;
    }
  | { type: 'remove_dimension'; id: string }
  | {
      type: 'add_annotation';
      text: string;
      at: { x_mm: number; y_mm: number };
      size?: PlanAnnotation['size'];
      rotation_deg?: number;
      target_id?: string | null;
      id?: string;
      level_id?: string;
    }
  | {
      type: 'update_annotation';
      id: string;
      patch: Partial<Pick<PlanAnnotation, 'text' | 'at' | 'size' | 'rotation_deg' | 'target_id'>>;
    }
  | { type: 'remove_annotation'; id: string };

export const NOTE_TEXT_MAX = 200;
export const NOTE_ROTATIONS = [0, 90] as const;
/** Two dimension ends closer than this are one point. */
export const MIN_DIMENSION_MM = 10;
export const DIMENSION_OFFSET_MAX_MM = 20_000;
const SHEET_MM = 200_000;
const r = Math.round;

export const NOTE_LIMIT_MESSAGE = `This plan has the most notes it can hold (${PlanLimits.annotations}).`;
export const DIMENSION_LIMIT_MESSAGE = `This plan has the most dimensions it can hold (${PlanLimits.dimensions}).`;

function levelOf(plan: PlanScene, levelId: string | undefined): string {
  try {
    return planLevel(plan, levelId).id;
  } catch {
    throw new PlanCommandError(`No level ${levelId}.`);
  }
}

function needPoint(p: { x_mm: number; y_mm: number }) {
  if (
    !Number.isFinite(p.x_mm) ||
    !Number.isFinite(p.y_mm) ||
    Math.abs(p.x_mm) > SHEET_MM ||
    Math.abs(p.y_mm) > SHEET_MM
  )
    throw new PlanCommandError('That point is outside the sheet.');
}

/** A clean anchor, checked against the plan and the dimension's level. */
function checkAnchor(plan: PlanScene, a: PlanDimAnchor, levelId: string): PlanDimAnchor {
  if (a.type === 'node') {
    const n = plan.nodes.find((x) => x.id === a.node_id);
    if (!n) throw new PlanCommandError(`No corner ${a.node_id}.`);
    if (n.level_id !== levelId)
      throw new PlanCommandError('Both ends of a dimension must be on the same floor.');
    return { type: 'node', node_id: n.id };
  }
  needPoint(a);
  return { type: 'point', x_mm: r(a.x_mm), y_mm: r(a.y_mm) };
}

/** Where an anchor is now; null if its node is gone (never in a valid plan). */
export function anchorPoint(plan: Pick<PlanScene, 'nodes'>, a: PlanDimAnchor): Point | null {
  if (a.type === 'point') return { x: a.x_mm, y: a.y_mm };
  const n = plan.nodes.find((x) => x.id === a.node_id);
  return n ? { x: n.x_mm, y: n.y_mm } : null;
}

export interface DimensionGeom {
  dimension: PlanDimension;
  /** The measured points. */
  a: Point;
  b: Point;
  /** The dimension line, offset from the measured points. */
  la: Point;
  lb: Point;
  /** The length shown: computed from the points, never stored. */
  value_mm: number;
  /** Whether each end follows a corner (false: a fixed point, shown dashed). */
  attached: { a: boolean; b: boolean };
}

/** Where a dimension is drawn and what it reads. Horizontal and vertical kinds measure along
 * one axis; aligned measures the straight distance. */
export function dimensionGeom(
  plan: Pick<PlanScene, 'nodes'>,
  d: PlanDimension,
): DimensionGeom | null {
  const a = anchorPoint(plan, d.a);
  const b = anchorPoint(plan, d.b);
  if (!a || !b) return null;
  const p = a;
  const q =
    d.kind === 'horizontal' ? { x: b.x, y: a.y } : d.kind === 'vertical' ? { x: a.x, y: b.y } : b;
  const length = Math.hypot(q.x - p.x, q.y - p.y);
  const dir = length > 0 ? { x: (q.x - p.x) / length, y: (q.y - p.y) / length } : { x: 1, y: 0 };
  const n = { x: -dir.y, y: dir.x };
  const o = d.offset_mm;
  return {
    dimension: d,
    a,
    b,
    la: { x: p.x + n.x * o, y: p.y + n.y * o },
    lb: { x: q.x + n.x * o, y: q.y + n.y * o },
    value_mm: length,
    attached: { a: d.a.type === 'node', b: d.b.type === 'node' },
  };
}

/** W1.04: the overall size of a level, measured over the outer faces of its walls. */
export interface OuterExtents {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** maxX - minX and maxY - minY: the overall width and depth every output prints. */
  width_mm: number;
  depth_mm: number;
}

/**
 * W1.04: the level's overall extent over its joined wall face polygons (DS-014, `wallFaces`), in
 * whole millimetres. This is the one rule for the overall width and depth on PDF sheets, SVG, the
 * DXF running dimensions and the on-screen running dimensions: overall sizes are outer faces,
 * wall runs stay centre-line lengths (they equal the typed length) and room sizes stay inside
 * faces (`roomSizeLines`). Null when the level has no walls. Pass the level's analysis so the
 * cached faces are reused.
 */
export function outerExtents(
  scene: PlanScene,
  levelId?: string | null,
  analysis?: PlanAnalysis,
): OuterExtents | null {
  const an = analysis ?? analysePlan(scene, levelId);
  return outerExtentsOf(an, scene);
}

/** `outerExtents` for an analysis already built (the scene is only needed without one). */
export function outerExtentsOf(an: PlanAnalysis, scene?: PlanScene): OuterExtents | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  // `wallFaces` reads only the analysis when one is given.
  for (const f of wallFaces(scene as PlanScene, an).faces)
    for (const p of f.polygon) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  if (!Number.isFinite(x0)) return null;
  const e = { minX: r(x0), minY: r(y0), maxX: r(x1), maxY: r(y1) };
  return { ...e, width_mm: e.maxX - e.minX, depth_mm: e.maxY - e.minY };
}

/** W1.04: a stored dimension ready to draw on any output. */
export interface StoredDimensionLine extends DimensionGeom {
  /** The whole-millimetre number every output prints. */
  shown_mm: number;
  /** True when the number is marked " est." (D-DS-214). */
  estimated: boolean;
}

/**
 * W1.04: the member's stored dimension lines on a level, in id order, as DXF, SVG and the PDF
 * sheets draw them (one rule for all three). A dimension whose anchor is gone or whose ends meet
 * is skipped. A stored dimension is a measurement only when both ends sit on wall corners whose
 * walls are all measured; otherwise its number is marked " est." (D-DS-214).
 */
export function storedDimensionLines(
  scene: Pick<PlanScene, 'dimensions'>,
  view: Pick<PlanScene, 'nodes'>,
  an: Pick<PlanAnalysis, 'walls'>,
  levelId: string,
): StoredDimensionLine[] {
  const out: StoredDimensionLine[] = [];
  const dims = scene.dimensions
    .filter((x) => x.level_id === levelId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const d of dims) {
    const g = dimensionGeom(view, d);
    if (!g || g.value_mm <= 0) continue;
    const nodeIds = [d.a, d.b].map((x) => (x.type === 'node' ? x.node_id : null));
    const touching = [...an.walls.values()].filter(
      (wg) => nodeIds.includes(wg.wall.a) || nodeIds.includes(wg.wall.b),
    );
    // PR #26 review: each end must be a wall corner. A node no wall reaches (a free point, or one
    // whose walls were removed) is not measured, so its number is marked " est.".
    const onWall = (id: string | null) =>
      id !== null && touching.some((wg) => wg.wall.a === id || wg.wall.b === id);
    const measured =
      nodeIds.every(onWall) &&
      touching.every((wg) => stateOfSource(wg.wall.length.source) !== 'estimated');
    out.push({ ...g, shown_mm: r(g.value_mm), estimated: !measured });
  }
  return out;
}

/** The points a stored dimension draws through (measured points and its line), for bounds. */
export function storedDimensionPoints(lines: readonly StoredDimensionLine[]): Point[] {
  return lines.flatMap((l) => [l.a, l.b, l.la, l.lb]);
}

/** The signed offset of `c` from the line a to b (positive to the left of a to b on screen's
 * normal), rounded to the millimetre and kept within the contract's range. */
export function offsetFor(a: Point, b: Point, c: Point): number {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L === 0) return 0;
  const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
  const o = (c.x - a.x) * n.x + (c.y - a.y) * n.y;
  return Math.max(-DIMENSION_OFFSET_MAX_MM, Math.min(DIMENSION_OFFSET_MAX_MM, r(o)));
}

/** The anchor for a picked point: the corner at exactly that point if there is one (the
 * dimension then follows it), else the point itself. */
export function anchorAt(
  plan: Pick<PlanScene, 'nodes'>,
  p: Point,
  levelId?: string | null,
): PlanDimAnchor {
  const n = plan.nodes.find(
    (x) => x.x_mm === r(p.x) && x.y_mm === r(p.y) && (!levelId || x.level_id === levelId),
  );
  return n ? { type: 'node', node_id: n.id } : { type: 'point', x_mm: r(p.x), y_mm: r(p.y) };
}

/** Dimension commands for a chain of points: one aligned dimension per segment, each at the
 * same offset side and distance. Run them as one list for one undo step. */
export function chainDimensionCommands(
  plan: Pick<PlanScene, 'nodes'>,
  points: readonly Point[],
  offset_mm: number,
  levelId?: string,
): AnnotateCommand[] {
  const out: AnnotateCommand[] = [];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    if (Math.hypot(q.x - p.x, q.y - p.y) < MIN_DIMENSION_MM) continue;
    out.push({
      type: 'add_dimension',
      a: anchorAt(plan, p, levelId),
      b: anchorAt(plan, q, levelId),
      offset_mm,
      ...(levelId ? { level_id: levelId } : {}),
    });
  }
  return out;
}

function cleanText(text: string): string {
  // Notes are plain text: control characters go, and the text is trimmed.
  // eslint-disable-next-line no-control-regex
  const t = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (!t) throw new PlanCommandError('Type the note first.');
  if (t.length > NOTE_TEXT_MAX)
    throw new PlanCommandError(`A note holds up to ${NOTE_TEXT_MAX} characters.`);
  return t;
}

function checkRotation(deg: number): number {
  if (!(NOTE_ROTATIONS as readonly number[]).includes(deg))
    throw new PlanCommandError('A note turns 0 or 90 degrees.');
  return deg;
}

/** What a note may point at: a room, a wall or a door or window. */
function noteKindFor(plan: PlanScene, target: string | null): PlanAnnotation['kind'] {
  if (target === null) return 'text';
  if (plan.rooms.some((x) => x.id === target)) return 'room_note';
  if (plan.walls.some((x) => x.id === target) || plan.openings.some((x) => x.id === target))
    return 'leader';
  throw new PlanCommandError('A note can be attached to a room, a wall, or a door or window.');
}

export function applyAnnotateCommand(plan: PlanScene, c: AnnotateCommand): PlanScene {
  switch (c.type) {
    case 'add_dimension': {
      if (plan.dimensions.length >= PlanLimits.dimensions)
        throw new PlanCommandError(DIMENSION_LIMIT_MESSAGE);
      const level_id = levelOf(plan, c.level_id);
      const a = checkAnchor(plan, c.a, level_id);
      const b = checkAnchor(plan, c.b, level_id);
      const pa = anchorPoint(plan, a)!;
      const pb = anchorPoint(plan, b)!;
      if (Math.hypot(pb.x - pa.x, pb.y - pa.y) < MIN_DIMENSION_MM)
        throw new PlanCommandError('Pick two different points for a dimension.');
      if (!Number.isFinite(c.offset_mm) || Math.abs(c.offset_mm) > DIMENSION_OFFSET_MAX_MM)
        throw new PlanCommandError('Place the dimension line within 20 m of what it measures.');
      if (c.id !== undefined && plan.dimensions.some((x) => x.id === c.id))
        throw new PlanCommandError(`Dimension ${c.id} already exists.`);
      const d: PlanDimension = {
        id: c.id ?? nextPlanId(plan, 'dim'),
        level_id,
        kind: c.kind ?? 'aligned',
        a,
        b,
        offset_mm: r(c.offset_mm),
        layer_id: null,
      };
      return { ...plan, dimensions: [...plan.dimensions, d] };
    }
    case 'update_dimension': {
      const d = plan.dimensions.find((x) => x.id === c.id);
      if (!d) throw new PlanCommandError(`No dimension ${c.id}.`);
      const a = c.patch.a ? checkAnchor(plan, c.patch.a, d.level_id) : d.a;
      const b = c.patch.b ? checkAnchor(plan, c.patch.b, d.level_id) : d.b;
      const pa = anchorPoint(plan, a)!;
      const pb = anchorPoint(plan, b)!;
      if (Math.hypot(pb.x - pa.x, pb.y - pa.y) < MIN_DIMENSION_MM)
        throw new PlanCommandError('Pick two different points for a dimension.');
      const offset = c.patch.offset_mm ?? d.offset_mm;
      if (!Number.isFinite(offset) || Math.abs(offset) > DIMENSION_OFFSET_MAX_MM)
        throw new PlanCommandError('Place the dimension line within 20 m of what it measures.');
      const next: PlanDimension = {
        ...d,
        a,
        b,
        offset_mm: r(offset),
        kind: c.patch.kind ?? d.kind,
      };
      return { ...plan, dimensions: plan.dimensions.map((x) => (x.id === d.id ? next : x)) };
    }
    case 'remove_dimension':
      if (!plan.dimensions.some((x) => x.id === c.id))
        throw new PlanCommandError(`No dimension ${c.id}.`);
      return { ...plan, dimensions: plan.dimensions.filter((x) => x.id !== c.id) };
    case 'add_annotation': {
      if (plan.annotations.length >= PlanLimits.annotations)
        throw new PlanCommandError(NOTE_LIMIT_MESSAGE);
      const level_id = levelOf(plan, c.level_id);
      needPoint(c.at);
      const target = c.target_id ?? null;
      if (c.id !== undefined && plan.annotations.some((x) => x.id === c.id))
        throw new PlanCommandError(`Note ${c.id} already exists.`);
      const note: PlanAnnotation = {
        id: c.id ?? nextPlanId(plan, 'note'),
        level_id,
        kind: noteKindFor(plan, target),
        at: { x_mm: r(c.at.x_mm), y_mm: r(c.at.y_mm) },
        text: cleanText(c.text),
        target_id: target,
        rotation_deg: checkRotation(c.rotation_deg ?? 0),
        size: c.size ?? 'medium',
        layer_id: null,
      };
      return { ...plan, annotations: [...plan.annotations, note] };
    }
    case 'update_annotation': {
      const note = plan.annotations.find((x) => x.id === c.id);
      if (!note) throw new PlanCommandError(`No note ${c.id}.`);
      const p = c.patch;
      if (p.at) needPoint(p.at);
      const target = p.target_id !== undefined ? p.target_id : note.target_id;
      const next: PlanAnnotation = {
        ...note,
        ...(p.text !== undefined ? { text: cleanText(p.text) } : {}),
        ...(p.at ? { at: { x_mm: r(p.at.x_mm), y_mm: r(p.at.y_mm) } } : {}),
        ...(p.size ? { size: p.size } : {}),
        ...(p.rotation_deg !== undefined ? { rotation_deg: checkRotation(p.rotation_deg) } : {}),
        target_id: target,
        kind: noteKindFor(plan, target),
      };
      return { ...plan, annotations: plan.annotations.map((x) => (x.id === note.id ? next : x)) };
    }
    case 'remove_annotation':
      if (!plan.annotations.some((x) => x.id === c.id))
        throw new PlanCommandError(`No note ${c.id}.`);
      return { ...plan, annotations: plan.annotations.filter((x) => x.id !== c.id) };
  }
}

// ---------------------------------------------------------------------------------------------
// Notes that follow what they are attached to.

/** The point a note's target is followed by: a wall's middle, an opening's centre, a room's
 * centroid. Rooms need the analysis of their level, worked out only when asked. */
function targetPoints(
  plan: PlanScene,
  ids: ReadonlySet<string>,
  analyses: Map<string, PlanAnalysis>,
): Map<string, Point> {
  const out = new Map<string, Point>();
  if (!ids.size) return out;
  const geoms = wallGeoms(plan);
  for (const id of ids) {
    const w = geoms.get(id);
    if (w) {
      out.set(id, pointAt(w, w.length_mm / 2));
      continue;
    }
    const o = plan.openings.find((x) => x.id === id);
    if (o) {
      const ow = geoms.get(o.wall_id);
      if (ow) out.set(id, pointAt(ow, o.offset_mm));
      continue;
    }
    const room = plan.rooms.find((x) => x.id === id);
    if (room) {
      let an = analyses.get(room.level_id);
      if (!an) {
        an = analysePlan(plan, room.level_id);
        analyses.set(room.level_id, an);
      }
      const g = an.rooms.find((x) => x.room.id === id);
      if (g?.polygon) out.set(id, polygonCentroid(g.polygon));
    }
  }
  return out;
}

/** Moves each attached note by however far its target moved in this change (D-DS-083). */
export function carryAttachedNotes(before: PlanScene, after: PlanScene): PlanScene {
  const attached = after.annotations.filter((x) => x.target_id !== null);
  if (!attached.length) return after;
  const ids = new Set(attached.map((x) => x.target_id!));
  const p0 = targetPoints(before, ids, new Map());
  const p1 = targetPoints(after, ids, new Map());
  let changed = false;
  const annotations = after.annotations.map((x) => {
    if (x.target_id === null) return x;
    const a = p0.get(x.target_id);
    const b = p1.get(x.target_id);
    if (!a || !b) return x;
    const dx = r(b.x - a.x);
    const dy = r(b.y - a.y);
    if (!dx && !dy) return x;
    changed = true;
    const at = {
      x_mm: Math.max(-SHEET_MM, Math.min(SHEET_MM, x.at.x_mm + dx)),
      y_mm: Math.max(-SHEET_MM, Math.min(SHEET_MM, x.at.y_mm + dy)),
    };
    return { ...x, at };
  });
  return changed ? { ...after, annotations } : after;
}

/** Where a note's leader line ends: the middle of its wall or the centre of its door or window
 * (room notes sit inside their room and draw none). */
export function noteLeaderEnd(plan: PlanScene, note: PlanAnnotation): Point | null {
  if (note.kind !== 'leader' || note.target_id === null) return null;
  return targetPoints(plan, new Set([note.target_id]), new Map()).get(note.target_id) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Automatic room sizes (drawn from the analysis; only the on or off switch is kept).

export interface RoomSizeLine {
  room_id: string;
  axis: 'width' | 'depth';
  a: Point;
  b: Point;
  value_mm: number;
  /** "overall" for rooms that are not rectangles: the bounding sizes. */
  overall: boolean;
}

/** The thickest wall lying on a side line of a room, within its span; 0 when none is found. */
function sideThickness(
  an: PlanAnalysis,
  vertical: boolean,
  line: number,
  lo: number,
  hi: number,
): number {
  let t = 0;
  for (const w of an.walls.values()) {
    const on = (p: Point) => Math.abs((vertical ? p.x : p.y) - line) <= SNAP_TOLERANCE_MM;
    if (!on(w.a) || !on(w.b)) continue;
    const s0 = Math.min(vertical ? w.a.y : w.a.x, vertical ? w.b.y : w.b.x);
    const s1 = Math.max(vertical ? w.a.y : w.a.x, vertical ? w.b.y : w.b.x);
    if (s1 > lo + SNAP_TOLERANCE_MM && s0 < hi - SNAP_TOLERANCE_MM)
      t = Math.max(t, w.wall.thickness_mm);
  }
  return t;
}

/**
 * The inside width (left to right) and depth (top to bottom) of a room, between wall faces, as
 * two lines just inside its top and left faces. A room that is not a rectangle gets its
 * bounding sizes, marked "overall". Nothing for a room that is not closed.
 */
export function roomSizeLines(an: PlanAnalysis, roomId: string): RoomSizeLine[] {
  const g = an.rooms.find((x) => x.room.id === roomId);
  if (!g?.polygon) return [];
  const xs = g.polygon.map((p) => p.x);
  const ys = g.polygon.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const left = x0 + sideThickness(an, true, x0, y0, y1) / 2;
  const right = x1 - sideThickness(an, true, x1, y0, y1) / 2;
  const top = y0 + sideThickness(an, false, y0, x0, x1) / 2;
  const bottom = y1 - sideThickness(an, false, y1, x0, x1) / 2;
  if (right <= left || bottom <= top) return [];
  // DS-013: a turned rectangle is a rectangle, but these lines run along the axes.
  const overall = !isAxisRectangle(g);
  // Lines sit a fifth of the way in, so they clear the room's name in the middle.
  const yLine = top + (bottom - top) * 0.2;
  const xLine = left + (right - left) * 0.2;
  return [
    {
      room_id: roomId,
      axis: 'width',
      a: { x: left, y: yLine },
      b: { x: right, y: yLine },
      value_mm: right - left,
      overall,
    },
    {
      room_id: roomId,
      axis: 'depth',
      a: { x: xLine, y: top },
      b: { x: xLine, y: bottom },
      value_mm: bottom - top,
      overall,
    },
  ];
}

/** Angle of a to b from horizontal, in whole degrees from 0 to 180 (screen y points down, so a
 * line rising to the right reads as a positive angle). */
export function angleFromHorizontal(a: Point, b: Point): number {
  const deg = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
  const d = ((deg % 180) + 180) % 180;
  return Math.round(d) % 180;
}
