import type { DesignSceneAny, SceneObject, ServicePoint } from '@tatva/contracts';
import {
  bounds,
  columnRect,
  columnsOf,
  footprint,
  notchRects,
  roomOutline,
  type LocalRect,
  type Point,
} from '@tatva/design';

/**
 * Pure helpers for the plan view (TB-8): the zoom and pan transform (D-TB-62), where service
 * points sit on their walls, the hatch for a notch, and the dimension lines (D-TB-63). All in
 * millimetres except the view transform, which is in screen points.
 */

// ---------------------------------------------------------------------------------------------
// Zoom and pan

/** Screen transform of the drawing: content point c shows at c * s + t. */
export interface PlanXf {
  s: number;
  tx: number;
  ty: number;
}

export const FIT_VIEW: PlanXf = { s: 1, tx: 0, ty: 0 };
export const MIN_SCALE = 1;
export const MAX_SCALE = 4;

/** Keeps the scale in 1 to 4 and the drawing covering the box (no empty edge shows). */
export function clampView(v: PlanXf, w: number, h: number): PlanXf {
  const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number.isFinite(v.s) ? v.s : 1));
  const clamp = (t: number, size: number) => Math.min(0, Math.max(size - size * s, t));
  return { s, tx: clamp(v.tx, w), ty: clamp(v.ty, h) };
}

/** Scales by `ratio` about the focal point (fx, fy) on screen, so that point stays put. */
export function zoomAt(
  v: PlanXf,
  fx: number,
  fy: number,
  ratio: number,
  w: number,
  h: number,
): PlanXf {
  const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.s * (Number.isFinite(ratio) ? ratio : 1)));
  const k = s / v.s;
  return clampView({ s, tx: fx - (fx - v.tx) * k, ty: fy - (fy - v.ty) * k }, w, h);
}

export function panBy(v: PlanXf, dx: number, dy: number, w: number, h: number): PlanXf {
  return clampView({ s: v.s, tx: v.tx + dx, ty: v.ty + dy }, w, h);
}

/** A screen point back into drawing (unzoomed) points. */
export function toContent(v: PlanXf, x: number, y: number): Point {
  return { x: (x - v.tx) / v.s, y: (y - v.ty) / v.s };
}

/**
 * Follows one pinch and one two-finger pan. Gesture events report totals since the gesture began;
 * each step applies only the change since the last event to the latest view, so a pinch and a pan
 * running together compose. Kept outside React state so fast events never read a stale view.
 */
export class PinchPanTracker {
  private view: PlanXf = FIT_VIEW;
  private scale = 1;
  private x = 0;
  private y = 0;

  /** The editor's view, after a render or the "Fit" button. */
  sync(v: PlanXf): void {
    this.view = v;
  }
  current(): PlanXf {
    return this.view;
  }
  startPinch(): void {
    this.scale = 1;
  }
  pinch(scale: number, fx: number, fy: number, w: number, h: number): PlanXf {
    const ratio = scale / (this.scale || 1);
    this.scale = scale;
    this.view = zoomAt(this.view, fx, fy, ratio, w, h);
    return this.view;
  }
  startPan(): void {
    this.x = 0;
    this.y = 0;
  }
  pan(translationX: number, translationY: number, w: number, h: number): PlanXf {
    const dx = translationX - this.x;
    const dy = translationY - this.y;
    this.x = translationX;
    this.y = translationY;
    this.view = panBy(this.view, dx, dy, w, h);
    return this.view;
  }
}

// ---------------------------------------------------------------------------------------------
// Service points and notches

/**
 * Where a service point sits: on its wall's inner face, `position` from the wall's start (north
 * and south from the left, east and west from the top). A notch at that end of the wall moves the
 * face inwards to the notch's side. `inward` points into the room, for the label.
 */
export function servicePointAt(
  scene: DesignSceneAny,
  sp: ServicePoint,
): { x: number; y: number; inward: Point } {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const pos = sp.position.value_mm;
  const notches = notchRects(scene).map((n) => n.rect);
  const inX = (r: LocalRect) => pos > r.minX && pos < r.maxX;
  const inY = (r: LocalRect) => pos > r.minY && pos < r.maxY;
  switch (sp.wall) {
    case 'north': {
      const n = notches.find((r) => r.minY === 0 && inX(r));
      return { x: pos, y: n ? n.maxY : 0, inward: { x: 0, y: 1 } };
    }
    case 'south': {
      const n = notches.find((r) => r.maxY === D && inX(r));
      return { x: pos, y: n ? n.minY : D, inward: { x: 0, y: -1 } };
    }
    case 'west': {
      const n = notches.find((r) => r.minX === 0 && inY(r));
      return { x: n ? n.maxX : 0, y: pos, inward: { x: 1, y: 0 } };
    }
    case 'east': {
      const n = notches.find((r) => r.maxX === W && inY(r));
      return { x: n ? n.minX : W, y: pos, inward: { x: -1, y: 0 } };
    }
  }
}

/** 45 degree hatch lines across a rectangle, `step` apart (mm). */
export function hatchLines(r: LocalRect, step: number): [Point, Point][] {
  const out: [Point, Point][] = [];
  if (step <= 0 || r.maxX <= r.minX || r.maxY <= r.minY) return out;
  // Lines x + y = c, clipped to the rectangle.
  for (let c = r.minX + r.minY + step; c < r.maxX + r.maxY; c += step) {
    const a = { x: Math.max(r.minX, c - r.maxY), y: 0 };
    a.y = c - a.x;
    const b = { x: Math.min(r.maxX, c - r.minY), y: 0 };
    b.y = c - b.x;
    out.push([a, b]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Dimension lines (D-TB-63)

export interface DimLine {
  id: string;
  /** The measured stretch, mm. */
  a: Point;
  b: Point;
  /** Unit vector the line is drawn offset along (outwards for room sides). */
  normal: Point;
  mm: number;
  kind: 'side' | 'clear';
}

/** Every side of the room outline (notch sides included), with its outward normal. */
export function roomSideDims(scene: DesignSceneAny): DimLine[] {
  const pts = roomOutline(scene);
  const out: DimLine[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    // Clockwise on screen (y down): the outward normal of a -> b is (dy, -dx).
    const normal = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
    out.push({ id: `side-${i}`, a, b, normal, mm: Math.round(len), kind: 'side' });
  }
  return out;
}

const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.min(a1, b1) - Math.max(a0, b0);

/**
 * The selected piece's clear distance on each side to the nearest solid boundary: the room's
 * walls, a notch or a column. Each line runs from the piece's bounding box to that boundary, at the
 * middle of the stretch they face each other. Sides with no clear gap (touching) are left out.
 */
export function clearDims(scene: DesignSceneAny, obj: SceneObject): DimLine[] {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const b = bounds(footprint(obj));
  const solids: LocalRect[] = [
    ...notchRects(scene).map((n) => n.rect),
    ...columnsOf(scene).map((c) => columnRect(c)),
  ];
  const out: DimLine[] = [];
  const midY = (r?: LocalRect) =>
    r
      ? (Math.max(b.minY, r.minY) + Math.min(b.maxY, r.maxY)) / 2
      : (Math.max(0, b.minY) + Math.min(D, b.maxY)) / 2;
  const midX = (r?: LocalRect) =>
    r
      ? (Math.max(b.minX, r.minX) + Math.min(b.maxX, r.maxX)) / 2
      : (Math.max(0, b.minX) + Math.min(W, b.maxX)) / 2;
  const facingY = (r: LocalRect) => overlap(b.minY, b.maxY, r.minY, r.maxY) > 0;
  const facingX = (r: LocalRect) => overlap(b.minX, b.maxX, r.minX, r.maxX) > 0;

  // Left: the nearest right face at or left of the piece.
  const left = solids
    .filter((r) => facingY(r) && r.maxX <= b.minX + 1)
    .sort((p, q) => q.maxX - p.maxX)[0];
  const lx = left ? left.maxX : 0;
  if (b.minX - lx > 1) {
    const y = midY(left);
    out.push(clear('clear-left', { x: lx, y }, { x: b.minX, y }, { x: 0, y: -1 }));
  }
  const right = solids
    .filter((r) => facingY(r) && r.minX >= b.maxX - 1)
    .sort((p, q) => p.minX - q.minX)[0];
  const rx = right ? right.minX : W;
  if (rx - b.maxX > 1) {
    const y = midY(right);
    out.push(clear('clear-right', { x: b.maxX, y }, { x: rx, y }, { x: 0, y: -1 }));
  }
  const top = solids
    .filter((r) => facingX(r) && r.maxY <= b.minY + 1)
    .sort((p, q) => q.maxY - p.maxY)[0];
  const ty = top ? top.maxY : 0;
  if (b.minY - ty > 1) {
    const x = midX(top);
    out.push(clear('clear-top', { x, y: ty }, { x, y: b.minY }, { x: 1, y: 0 }));
  }
  const bottom = solids
    .filter((r) => facingX(r) && r.minY >= b.maxY - 1)
    .sort((p, q) => p.minY - q.minY)[0];
  const by = bottom ? bottom.minY : D;
  if (by - b.maxY > 1) {
    const x = midX(bottom);
    out.push(clear('clear-bottom', { x, y: b.maxY }, { x, y: by }, { x: 1, y: 0 }));
  }
  return out;
}

function clear(id: string, a: Point, b: Point, normal: Point): DimLine {
  return { id, a, b, normal, mm: Math.round(Math.hypot(b.x - a.x, b.y - a.y)), kind: 'clear' };
}

/** "1,200 mm" in the Indian grouping the app uses. */
export const mmLabel = (mm: number) => `${mm.toLocaleString('en-IN')} mm`;

// ---------------------------------------------------------------------------------------------
// EC-012 stage 3 (D-EC-1211): the resize handle
// ---------------------------------------------------------------------------------------------

/** The smallest size the handle gives a piece, and the step it snaps to (millimetres). */
export const HANDLE_MIN_MM = 100;
export const HANDLE_SNAP_MM = 10;
/** How close (screen points) a touch must be to the handle to take it. */
export const HANDLE_HIT_PT = 22;

type Box = Pick<SceneObject, 'x_mm' | 'y_mm' | 'rotation_deg' | 'width_mm' | 'depth_mm'>;

/** Where the handle sits: the piece's front-right corner, wherever it is turned. */
export function handlePoint(o: Box): Point {
  return footprint(o)[2]!;
}

/**
 * The size a drag of the handle to `p` gives, keeping the piece's centre where it is (so a turned
 * piece grows evenly on both sides). Snapped to 10 mm, never under 100 mm, never over 20,000 mm.
 */
export function resizeFromHandle(o: Box, p: Point): { width_mm: number; depth_mm: number } {
  const r = (-o.rotation_deg * Math.PI) / 180;
  const dx = p.x - o.x_mm;
  const dy = p.y - o.y_mm;
  const lx = dx * Math.cos(r) - dy * Math.sin(r);
  const ly = dx * Math.sin(r) + dy * Math.cos(r);
  const fit = (half: number) =>
    Math.min(
      20_000,
      Math.max(HANDLE_MIN_MM, Math.round((2 * Math.abs(half)) / HANDLE_SNAP_MM) * HANDLE_SNAP_MM),
    );
  return { width_mm: fit(lx), depth_mm: fit(ly) };
}
