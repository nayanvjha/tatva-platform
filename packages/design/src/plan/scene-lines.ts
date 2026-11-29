import type { PlanCamera, PlanScene } from '@tatva/contracts';
import { analysePlan } from './analyse';
import { furnitureFootprint } from './furniture/clearance';

/**
 * IE-M5 step 1 (code only, no model call): the line drawing a validated plan makes from one saved
 * camera. Walls, door and window frames, room floors and furniture boxes are projected with the
 * same camera conventions as the web 3D view (`view-presets.ts`, `View3D.tsx`): scene x is plan x,
 * scene z is plan y, y is up; an orbit camera sits `distance_mm` from `target` at `yaw_deg`
 * (from +z towards +x) and `pitch_deg` above level, a walk camera stands at `eye` looking along
 * `yaw_deg`. The vertical field of view is the viewer's: 45 degrees for orbit, 70 for walk.
 *
 * The drawing is a reference for a later image model to keep walls and openings in place (doc 07,
 * "Geometry to image"). It is not a render and proves nothing about a generated picture by itself.
 * Pure and deterministic: the same plan, camera and size give the same lines.
 */

export interface LineImageOptions {
  width_px: number;
  height_px: number;
  /** Vertical field of view in degrees; default the viewer's (45 orbit, 70 walk). */
  fov_deg?: number;
  /** Level to draw; default the camera's level, else the first. */
  level_id?: string | null;
}

export type LineKind = 'wall' | 'opening' | 'floor' | 'furniture';

export interface ImageLine {
  kind: LineKind;
  /** Plan element the line belongs to (wall, opening, room or furniture id). */
  element_id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface LineImage {
  width_px: number;
  height_px: number;
  fov_deg: number;
  lines: ImageLine[];
}

interface V3 {
  x: number;
  y: number;
  z: number;
}

const NEAR_MM = 50;
const rad = (d: number) => (d * Math.PI) / 180;
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const norm = (a: V3): V3 => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
/** A plan point (mm) at a height (mm) as a scene vector. */
const at = (x: number, y: number, h: number): V3 => ({ x, y: h, z: y });

/** The eye position and forward direction of a saved camera, in scene millimetres. */
export function cameraPose(cam: PlanCamera): { eye: V3; forward: V3 } {
  const yaw = rad(cam.yaw_deg);
  const pitch = rad(cam.pitch_deg);
  const dir: V3 = {
    x: Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: Math.cos(yaw) * Math.cos(pitch),
  };
  const t = at(cam.target.x_mm, cam.target.y_mm, cam.target.z_mm);
  if (cam.kind === 'walk' && cam.eye) {
    return { eye: at(cam.eye.x_mm, cam.eye.y_mm, cam.eye.z_mm), forward: norm(dir) };
  }
  // Orbit: `dir` points from the target to the camera.
  const d = cam.distance_mm ?? 0;
  const eye = { x: t.x + dir.x * d, y: t.y + dir.y * d, z: t.z + dir.z * d };
  return { eye, forward: norm(sub(t, eye)) };
}

/**
 * The lines of a plan seen from a saved camera, in pixels (origin top left, y down). Segments
 * behind the camera are clipped at a 50 mm near plane; segments wholly outside the picture are
 * dropped.
 */
export function sceneLineImage(
  plan: PlanScene,
  cam: PlanCamera,
  opts: LineImageOptions,
): LineImage {
  const fov = opts.fov_deg ?? (cam.kind === 'walk' ? 70 : 45);
  const levelId = opts.level_id ?? cam.level_id ?? plan.levels[0]?.id ?? null;
  const an = analysePlan(plan, levelId);
  const wallH = plan.wall_height.value_mm;
  const { eye, forward } = cameraPose(cam);
  const worldUp: V3 = Math.abs(forward.y) > 0.999 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };
  const right = norm(cross(forward, worldUp));
  const up = cross(right, forward);
  const f = opts.height_px / 2 / Math.tan(rad(fov) / 2);
  const cx = opts.width_px / 2;
  const cy = opts.height_px / 2;
  const toCam = (p: V3) => {
    const d = sub(p, eye);
    return { x: dot(d, right), y: dot(d, up), z: dot(d, forward) };
  };
  const lines: ImageLine[] = [];
  const seg = (kind: LineKind, id: string, a: V3, b: V3) => {
    let p = toCam(a);
    let q = toCam(b);
    if (p.z < NEAR_MM && q.z < NEAR_MM) return;
    if (p.z < NEAR_MM || q.z < NEAR_MM) {
      const s = (NEAR_MM - p.z) / (q.z - p.z);
      const m = { x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s, z: NEAR_MM };
      if (p.z < NEAR_MM) p = m;
      else q = m;
    }
    const px = (v: V3) => ({ x: cx + (f * v.x) / v.z, y: cy - (f * v.y) / v.z });
    const P = px(p);
    const Q = px(q);
    const W = opts.width_px;
    const H = opts.height_px;
    if (
      (P.x < 0 && Q.x < 0) ||
      (P.x > W && Q.x > W) ||
      (P.y < 0 && Q.y < 0) ||
      (P.y > H && Q.y > H)
    )
      return;
    const r = (n: number) => Math.round(n * 10) / 10;
    lines.push({ kind, element_id: id, x1: r(P.x), y1: r(P.y), x2: r(Q.x), y2: r(Q.y) });
  };
  const box = (
    kind: LineKind,
    id: string,
    ring: readonly { x: number; y: number }[],
    h0: number,
    h1: number,
  ) => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      seg(kind, id, at(a.x, a.y, h0), at(b.x, b.y, h0));
      seg(kind, id, at(a.x, a.y, h1), at(b.x, b.y, h1));
      seg(kind, id, at(a.x, a.y, h0), at(a.x, a.y, h1));
    }
  };
  const ordered = [...an.walls.values()].sort((a, b) => (a.wall.id < b.wall.id ? -1 : 1));
  for (const w of ordered) box('wall', w.wall.id, [w.a, w.b], 0, wallH);
  for (const r of [...an.rooms].sort((a, b) => (a.room.id < b.room.id ? -1 : 1))) {
    const floor = r.inner_polygon.length >= 3 ? r.inner_polygon : (r.polygon ?? []);
    for (let i = 0; i < floor.length; i++) {
      const a = floor[i]!;
      const b = floor[(i + 1) % floor.length]!;
      seg('floor', r.room.id, at(a.x, a.y, 0), at(b.x, b.y, 0));
    }
  }
  for (const o of an.openings) {
    if (!o.wall || !o.centre) continue;
    const hw = o.opening.width_mm / 2;
    const d = o.wall.dir;
    const p0 = { x: o.centre.x - d.x * hw, y: o.centre.y - d.y * hw };
    const p1 = { x: o.centre.x + d.x * hw, y: o.centre.y + d.y * hw };
    const s = o.opening.sill_mm;
    const top = s + o.opening.height_mm;
    seg('opening', o.opening.id, at(p0.x, p0.y, s), at(p1.x, p1.y, s));
    seg('opening', o.opening.id, at(p0.x, p0.y, top), at(p1.x, p1.y, top));
    seg('opening', o.opening.id, at(p0.x, p0.y, s), at(p0.x, p0.y, top));
    seg('opening', o.opening.id, at(p1.x, p1.y, s), at(p1.x, p1.y, top));
  }
  const pieces = plan.furniture
    .filter((p) => levelId === null || p.level_id === levelId)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const p of pieces) {
    const h0 = p.elevation_mm ?? 0;
    box('furniture', p.id, furnitureFootprint(p), h0, h0 + p.size.height_mm);
  }
  return { width_px: opts.width_px, height_px: opts.height_px, fov_deg: fov, lines };
}

/** The drawing as a standalone SVG (black lines on white), for a reference image. */
export function lineImageSvg(img: LineImage): string {
  const body = img.lines
    .map((l) => `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}"/>`)
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${img.width_px}" height="${img.height_px}" ` +
    `viewBox="0 0 ${img.width_px} ${img.height_px}"><rect width="100%" height="100%" fill="#fff"/>` +
    `<g stroke="#000" stroke-width="1.5" fill="none">${body}</g></svg>`
  );
}
