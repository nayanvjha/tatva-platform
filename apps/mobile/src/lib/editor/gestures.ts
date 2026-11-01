import {
  MIN_SIDE,
  clampInsets,
  snapMove,
  snapTolerance,
  equalSpacing,
  type Box,
  type CanvasOrientation,
  type CropInsets,
  type Guide,
} from '@tatva/core';

/**
 * B-04 gesture rules as pure functions (prompt 62.3, A4-PLAN section 7), so jest proves what the
 * thin gesture layer does with a finger. Distances in screen points are turned into page units by
 * the current scale before they reach the reducer.
 */

/** A drag under 4 points is a tap (prompt 62.3 rule 6). */
export const TAP_SLOP = 4;
/** Canvas pan ignores touches that start this close to the screen edge (prompt 62.3 rule 1). */
export const EDGE_GUARD = 24;
/** Under this many points on screen an item shows corner handles only (prompt 62.3 rule 5). */
export const SMALL_ITEM = 88;
/** Handle touch area (prompt 62.1: 44 by 44 whatever the drawn size). */
export const HANDLE_TARGET = 44;

export function isTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < TAP_SLOP;
}

export function startsAtEdge(x: number, y: number, viewW: number, viewH: number): boolean {
  return x < EDGE_GUARD || y < EDGE_GUARD || x > viewW - EDGE_GUARD || y > viewH - EDGE_GUARD;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const CORNERS: Handle[] = ['nw', 'ne', 'se', 'sw'];
export const SIDES: Handle[] = ['n', 'e', 's', 'w'];

/** Which handles an item shows at its on-screen size. */
export function handlesFor(screenW: number, screenH: number): Handle[] {
  return Math.min(screenW, screenH) < SMALL_ITEM ? CORNERS : [...CORNERS, ...SIDES];
}

/** What one finger means where it lands (prompt 62.3 rule 2). */
export type OneFinger = 'move-item' | 'pan';
export function oneFingerIntent(onItem: boolean): OneFinger {
  return onItem ? 'move-item' : 'pan';
}

/** What two fingers mean: zoom the canvas, except a pinch that starts on the selected item. */
export type TwoFinger = 'resize-item' | 'zoom';
export function twoFingerIntent(onSelectedItem: boolean): TwoFinger {
  return onSelectedItem ? 'resize-item' : 'zoom';
}

/**
 * A corner drag keeps proportions: the larger of the two pulls decides the new width, and the
 * opposite corner stays where it is.
 */
export function resizeFromCorner(box: Box, handle: Handle, dx: number, dy: number): Box {
  const aspect = box.w / Math.max(box.h, 0.0001);
  const sx = handle === 'ne' || handle === 'se' ? 1 : -1;
  const sy = handle === 'sw' || handle === 'se' ? 1 : -1;
  const byW = box.w + sx * dx;
  const byH = (box.h + sy * dy) * aspect;
  let w = Math.abs(byW - box.w) >= Math.abs(byH - box.w) ? byW : byH;
  w = Math.max(MIN_SIDE, w);
  const h = w / aspect;
  const x = sx === 1 ? box.x : box.x + box.w - w;
  const y = sy === 1 ? box.y : box.y + box.h - h;
  return { x, y, w, h };
}

/** A side drag on a note, label or swatch changes one dimension (text wraps, never stretches). */
export function resizeFromSide(box: Box, handle: Handle, dx: number, dy: number): Box {
  switch (handle) {
    case 'e':
      return { ...box, w: Math.max(MIN_SIDE, box.w + dx) };
    case 'w': {
      const w = Math.max(MIN_SIDE, box.w - dx);
      return { ...box, x: box.x + box.w - w, w };
    }
    case 's':
      return { ...box, h: Math.max(MIN_SIDE, box.h + dy) };
    case 'n': {
      const h = Math.max(MIN_SIDE, box.h - dy);
      return { ...box, y: box.y + box.h - h, h };
    }
    default:
      return box;
  }
}

/**
 * A side drag on an image crops instead of stretching (prompt 62.1): the visible edge moves and
 * the inset on that side changes so the photo keeps its scale.
 */
export function cropFromSide(
  box: Box,
  crop: CropInsets | null,
  handle: Handle,
  dx: number,
  dy: number,
): { box: Box; crop: CropInsets } {
  const c = crop ?? { t: 0, r: 0, b: 0, l: 0 };
  const fullW = box.w / Math.max(1 - c.l - c.r, 0.1);
  const fullH = box.h / Math.max(1 - c.t - c.b, 0.1);
  let next = { ...c };
  if (handle === 'e') next.r = c.r - dx / fullW;
  if (handle === 'w') next.l = c.l + dx / fullW;
  if (handle === 's') next.b = c.b - dy / fullH;
  if (handle === 'n') next.t = c.t + dy / fullH;
  next = clampInsets(next);
  const w = fullW * (1 - next.l - next.r);
  const h = fullH * (1 - next.t - next.b);
  const x = handle === 'w' ? box.x + box.w - w : box.x;
  const y = handle === 'n' ? box.y + box.h - h : box.y;
  return { box: { x, y, w, h }, crop: next };
}

export interface DragResult {
  dx: number;
  dy: number;
  guides: Guide[];
  spacing: number | null;
}

/**
 * Where a dragged box lands: the finger's travel in page units plus the snap correction, and the
 * guides and equal-spacing gap to draw. Snapping off means the finger's travel only.
 */
export function dragWithSnap(
  box: Box,
  dxPage: number,
  dyPage: number,
  orientation: CanvasOrientation,
  others: Box[],
  scale: number,
  snap: boolean,
): DragResult {
  if (!snap) return { dx: dxPage, dy: dyPage, guides: [], spacing: null };
  const moved = { ...box, x: box.x + dxPage, y: box.y + dyPage };
  const tol = snapTolerance(scale);
  const s = snapMove(moved, orientation, others, tol);
  const landed = { ...moved, x: moved.x + s.dx, y: moved.y + s.dy };
  return {
    dx: dxPage + s.dx,
    dy: dyPage + s.dy,
    guides: s.guides,
    spacing: equalSpacing(landed, others, 'x', tol) ?? equalSpacing(landed, others, 'y', tol),
  };
}

/** A haptic plays once per new guide, never during continuous drag (prompt 62.3 rule 4). */
export function newGuides(before: Guide[], after: Guide[]): Guide[] {
  const key = (g: Guide) => `${g.axis}:${Math.round(g.at)}`;
  const seen = new Set(before.map(key));
  return after.filter((g) => !seen.has(key(g)));
}

/** Pinch zoom keeps the point under the fingers still. */
export function zoomAround(
  scale: number,
  offset: { x: number; y: number },
  focal: { x: number; y: number },
  nextScale: number,
): { x: number; y: number } {
  const k = nextScale / scale;
  return { x: focal.x - (focal.x - offset.x) * k, y: focal.y - (focal.y - offset.y) * k };
}
