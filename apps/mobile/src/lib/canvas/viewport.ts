import { scene } from '@tatva/core';

/**
 * G-17: the phone canvas viewport (09_CANVAS sections 11 and 13): screen to canvas maths, zoom limits
 * (5 to 800 per cent, as the web), fit, and which elements are on screen (they load the display
 * picture; the rest load the thumbnail).
 */
export interface View {
  x: number;
  y: number;
  scale: number;
}
export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 8;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
export const toCanvas = (v: View, sx: number, sy: number) => ({
  x: (sx - v.x) / v.scale,
  y: (sy - v.y) / v.scale,
});

/** Zoom by `factor` about a screen point, keeping that point still. */
export function zoomAt(v: View, factor: number, sx: number, sy: number): View {
  const scale = clampZoom(v.scale * factor);
  const k = scale / v.scale;
  return { scale, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k };
}

/** Fit a rectangle (canvas units) into the screen with a margin. */
export function fitRect(r: scene.Rect | null, w: number, h: number, margin = 24): View {
  if (!r || r.w <= 0 || r.h <= 0) return { x: margin, y: margin, scale: 1 };
  const scale = clampZoom(Math.min((w - margin * 2) / r.w, (h - margin * 2) / r.h));
  return { scale, x: (w - r.w * scale) / 2 - r.x * scale, y: (h - r.h * scale) / 2 - r.y * scale };
}

export function visibleRect(v: View, w: number, h: number): scene.Rect {
  return { x: -v.x / v.scale, y: -v.y / v.scale, w: w / v.scale, h: h / v.scale };
}

/** The top-most element under a canvas point (children before parents, by z), or null. */
/** G-17 gap: an element someone hid (on the web), or one inside a hidden group or frame. */
export function isHidden(sc: Map<string, scene.SceneElement>, id: string): boolean {
  for (
    let e = sc.get(id), n = 0;
    e && n < 64;
    e = e.parent_id ? sc.get(e.parent_id) : undefined, n++
  )
    if (e.hidden) return true;
  return false;
}

export function hitTest(
  sc: Map<string, scene.SceneElement>,
  p: { x: number; y: number },
): string | null {
  const order = scene.drawOrder(sc);
  for (let i = order.length - 1; i >= 0; i--) {
    const e = order[i]!;
    if (isHidden(sc, e.id)) continue;
    const r = scene.absoluteRect(sc, e.id);
    if (r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)
      return scene.selectable(sc, e.id);
  }
  return null;
}

/** 15 degree rotation snap, as the web. */
export const snapAngle = (deg: number) => Math.round(deg / 15) * 15;
