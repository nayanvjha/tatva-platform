/**
 * Tablet touch for the plan canvas (DS-030, D-DS-095). Pure helpers: the canvas keeps the
 * pointers and timers. Two fingers pinch to zoom about their midpoint and move together to pan;
 * no tool action happens while two fingers are down, and none starts when one of two lifts. One
 * finger keeps the tool. A long press opens the context menu. A double tap ends a wall chain.
 * Every gesture has a single-pointer way too (WCAG 2.2 SC 2.5.1): the zoom buttons, Fit and the
 * Pan tool.
 */

/** Long press: held this long without moving more than `LONG_PRESS_SLOP_PX` (proposal). */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP_PX = 8;
/** Two taps this close in time and place are a double tap. */
export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 24;
/** The view width limits, the same as the mouse wheel's. */
export const MIN_VIEW_W_MM = 1_000;
export const MAX_VIEW_W_MM = 200_000;

export interface Pt {
  x: number;
  y: number;
}

export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A finger on the canvas, in client pixels. */
export interface Finger {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

export function midpoint(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function spread(a: Pt, b: Pt): number {
  return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
}

/** Whether a finger has moved far enough from where it went down to stop being a press. */
export function movedPast(f: Finger, slop = LONG_PRESS_SLOP_PX): boolean {
  return Math.hypot(f.x - f.sx, f.y - f.sy) > slop;
}

/**
 * The view after a pinch and pan. `start` is the view when the second finger landed; `anchor`
 * is the plan point that was under the fingers' midpoint then; `under` is the plan point under
 * the midpoint now, read with the start view's screen matrix; `ratio` is start spread over
 * current spread. The anchor ends up under the fingers, and the view scales by the ratio.
 */
export function pinchView(start: ViewBox, anchor: Pt, under: Pt, ratio: number): ViewBox {
  const w = Math.min(MAX_VIEW_W_MM, Math.max(MIN_VIEW_W_MM, start.w * ratio));
  const s = w / start.w;
  return {
    x: anchor.x - s * (under.x - start.x),
    y: anchor.y - s * (under.y - start.y),
    w,
    h: start.h * s,
  };
}

/** Zoom by a factor about the middle of the view (the zoom buttons). */
export function zoomAboutCentre(view: ViewBox, factor: number): ViewBox {
  const w = Math.min(MAX_VIEW_W_MM, Math.max(MIN_VIEW_W_MM, view.w * factor));
  const h = (view.h * w) / view.w;
  return { x: view.x + (view.w - w) / 2, y: view.y + (view.h - h) / 2, w, h };
}

/** Whether a second tap at `now` and `at` completes a double tap after `last`. */
export function isDoubleTap(last: { t: number; x: number; y: number } | null, now: number, at: Pt) {
  return (
    !!last &&
    now - last.t <= DOUBLE_TAP_MS &&
    Math.hypot(at.x - last.x, at.y - last.y) <= DOUBLE_TAP_PX
  );
}
