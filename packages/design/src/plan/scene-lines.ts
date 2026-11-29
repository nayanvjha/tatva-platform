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
  /**
   * `all` (default): every edge of the level, walls on their centre lines (a plan check).
   * `visible`: what a photo from the camera could show, the reference for IE-M5 step 3. Walls are
   * drawn on each room's inside faces (`inner_polygon`), door and window frames on the face toward
   * the camera, room floors are left out (they are the walls' floor lines), and a line is cut where
   * a wall (with its door and window holes open) or a furniture box stands in front of it.
   */
  mode?: 'all' | 'visible';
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
/** Visible mode: a line is tested for being hidden about every 2 px along its drawn length. */
const SAMPLE_PX = 2;
const MAX_SAMPLES = 400;
/** Gaps (mm) so a line is not hidden by the surface it lies on. */
const WALL_GAP_MM = 1;
const BOX_GAP_MM = 5;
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
  const W = opts.width_px;
  const H = opts.height_px;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  /** The segment clipped at the near plane and projected, or null when it is out of the picture. */
  const project = (a: V3, b: V3) => {
    let p = toCam(a);
    let q = toCam(b);
    if (p.z < NEAR_MM && q.z < NEAR_MM) return null;
    if (p.z < NEAR_MM || q.z < NEAR_MM) {
      const s = (NEAR_MM - p.z) / (q.z - p.z);
      const m = { x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s, z: NEAR_MM };
      if (p.z < NEAR_MM) p = m;
      else q = m;
    }
    const px = (v: V3) => ({ x: cx + (f * v.x) / v.z, y: cy - (f * v.y) / v.z });
    const P = px(p);
    const Q = px(q);
    if (
      (P.x < 0 && Q.x < 0) ||
      (P.x > W && Q.x > W) ||
      (P.y < 0 && Q.y < 0) ||
      (P.y > H && Q.y > H)
    )
      return null;
    return { P, Q };
  };
  const emit = (kind: LineKind, id: string, a: V3, b: V3) => {
    const pr = project(a, b);
    if (!pr) return;
    const { P, Q } = pr;
    lines.push({ kind, element_id: id, x1: r1(P.x), y1: r1(P.y), x2: r1(Q.x), y2: r1(Q.y) });
  };
  const visible = opts.mode === 'visible';
  const hidden = visible ? occluders(plan, an, levelId, wallH) : null;
  const seg = (kind: LineKind, id: string, a: V3, b: V3) => {
    if (!hidden) return emit(kind, id, a, b);
    const pr = project(a, b);
    if (!pr) return;
    const n = Math.min(
      MAX_SAMPLES,
      Math.max(2, Math.ceil(Math.hypot(pr.Q.x - pr.P.x, pr.Q.y - pr.P.y) / SAMPLE_PX) + 1),
    );
    const pt = (i: number): V3 => {
      const s = i / (n - 1);
      return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * s };
    };
    let run = -1;
    for (let i = 0; i <= n; i++) {
      const p = i < n ? pt(i) : null;
      const shown = p !== null && toCam(p).z >= NEAR_MM && !hidden(eye, p);
      if (shown && run < 0) run = i;
      if (!shown && run >= 0) {
        if (i - 1 > run) emit(kind, id, pt(run), pt(i - 1));
        run = -1;
      }
    }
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
  const rooms = [...an.rooms].sort((a, b) => (a.room.id < b.room.id ? -1 : 1));
  if (visible) {
    // A photo shows each room's inside faces, not the centre lines.
    for (const r of rooms) {
      const ring = r.inner_polygon.length >= 3 ? r.inner_polygon : (r.polygon ?? []);
      for (let i = 0; i < ring.length && ring.length >= 3; i++) {
        const prev = ring[(i + ring.length - 1) % ring.length]!;
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        seg('wall', r.room.id, at(a.x, a.y, 0), at(b.x, b.y, 0));
        seg('wall', r.room.id, at(a.x, a.y, wallH), at(b.x, b.y, wallH));
        // A corner line only where the face turns: a partition meeting the wall from the other
        // side leaves a point on a straight face, which a photo cannot show.
        const turn = (a.x - prev.x) * (b.y - a.y) - (a.y - prev.y) * (b.x - a.x);
        const span = Math.hypot(a.x - prev.x, a.y - prev.y) * Math.hypot(b.x - a.x, b.y - a.y);
        if (span > 0 && Math.abs(turn) > 1e-6 * span)
          seg('wall', r.room.id, at(a.x, a.y, 0), at(a.x, a.y, wallH));
      }
    }
  } else {
    const ordered = [...an.walls.values()].sort((a, b) => (a.wall.id < b.wall.id ? -1 : 1));
    for (const w of ordered) box('wall', w.wall.id, [w.a, w.b], 0, wallH);
    for (const r of rooms) {
      const floor = r.inner_polygon.length >= 3 ? r.inner_polygon : (r.polygon ?? []);
      for (let i = 0; i < floor.length; i++) {
        const a = floor[i]!;
        const b = floor[(i + 1) % floor.length]!;
        seg('floor', r.room.id, at(a.x, a.y, 0), at(b.x, b.y, 0));
      }
    }
  }
  for (const o of an.openings) {
    if (!o.wall || !o.centre) continue;
    const hw = o.opening.width_mm / 2;
    const d = o.wall.dir;
    let c = o.centre;
    if (visible) {
      // The frame on the wall face toward the camera.
      const nx = -d.y;
      const ny = d.x;
      const side = Math.sign((eye.x - c.x) * nx + (eye.z - c.y) * ny) || 1;
      const t = (side * o.wall.wall.thickness_mm) / 2;
      c = { x: c.x + nx * t, y: c.y + ny * t };
    }
    const p0 = { x: c.x - d.x * hw, y: c.y - d.y * hw };
    const p1 = { x: c.x + d.x * hw, y: c.y + d.y * hw };
    const s = o.opening.sill_mm;
    const top = s + o.opening.height_mm;
    // A door's sill is the floor itself: no line there in a photo.
    if (!(visible && s === 0)) seg('opening', o.opening.id, at(p0.x, p0.y, s), at(p1.x, p1.y, s));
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
  return { width_px: W, height_px: H, fov_deg: fov, lines };
}

/**
 * Visible mode: a test of whether something solid stands between the eye and a point (scene
 * millimetres). Walls are thin panels on their centre lines from the floor to the wall height, with
 * their door and window holes open; furniture pieces are solid boxes on their footprints.
 */
function occluders(
  plan: PlanScene,
  an: ReturnType<typeof analysePlan>,
  levelId: string | null,
  wallH: number,
): (eye: V3, p: V3) => boolean {
  const holes = new Map<string, { lo: number; hi: number; s0: number; s1: number }[]>();
  for (const o of an.openings) {
    if (!o.wall || !o.centre) continue;
    const along =
      (o.centre.x - o.wall.a.x) * o.wall.dir.x + (o.centre.y - o.wall.a.y) * o.wall.dir.y;
    const list = holes.get(o.wall.wall.id) ?? [];
    list.push({
      lo: along - o.opening.width_mm / 2,
      hi: along + o.opening.width_mm / 2,
      s0: o.opening.sill_mm,
      s1: o.opening.sill_mm + o.opening.height_mm,
    });
    holes.set(o.wall.wall.id, list);
  }
  const walls = [...an.walls.values()];
  const boxes = plan.furniture
    .filter((p) => levelId === null || p.level_id === levelId)
    .map((p) => {
      const ring = furnitureFootprint(p);
      const h0 = p.elevation_mm ?? 0;
      const mx = ring.reduce((s, q) => s + q.x, 0) / ring.length;
      const my = ring.reduce((s, q) => s + q.y, 0) / ring.length;
      // Each side as an inward half-plane: n . (point - q) >= 0.
      const sides = ring.map((q, i) => {
        const r = ring[(i + 1) % ring.length]!;
        let nx = -(r.y - q.y);
        let ny = r.x - q.x;
        if (nx * (mx - q.x) + ny * (my - q.y) < 0) {
          nx = -nx;
          ny = -ny;
        }
        return { qx: q.x, qy: q.y, nx, ny };
      });
      return { sides, h0, h1: h0 + p.size.height_mm };
    });
  return (eye, p) => {
    // Plan coordinates: x, y = scene x, z; height = scene y.
    const ex = eye.x;
    const ey = eye.z;
    const eh = eye.y;
    const dx = p.x - ex;
    const dy = p.z - ey;
    const dh = p.y - eh;
    const len = Math.hypot(dx, dy, dh);
    if (len < 1) return false;
    const tWall = 1 - WALL_GAP_MM / len;
    for (const w of walls) {
      const exx = w.b.x - w.a.x;
      const eyy = w.b.y - w.a.y;
      const den = dx * eyy - dy * exx;
      if (Math.abs(den) < 1e-9) continue;
      const ax = w.a.x - ex;
      const ay = w.a.y - ey;
      const t = (ax * eyy - ay * exx) / den;
      if (t <= 0 || t >= tWall) continue;
      const s = (ax * dy - ay * dx) / den;
      if (s < 0 || s > 1) continue;
      const h = eh + t * dh;
      if (h < 0 || h > wallH) continue;
      const along = s * w.length_mm;
      const open = (holes.get(w.wall.id) ?? []).some(
        (o) => along >= o.lo && along <= o.hi && h >= o.s0 && h <= o.s1,
      );
      if (!open) return true;
    }
    const tBox = 1 - BOX_GAP_MM / len;
    for (const b of boxes) {
      let t0 = 0;
      let t1 = tBox;
      // Height: h0 <= eh + t dh <= h1.
      if (Math.abs(dh) < 1e-9) {
        if (eh < b.h0 || eh > b.h1) continue;
      } else {
        const ta = (b.h0 - eh) / dh;
        const tb = (b.h1 - eh) / dh;
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
      for (const sd of b.sides) {
        if (t1 - t0 <= 1e-6) break;
        const c0 = sd.nx * (ex - sd.qx) + sd.ny * (ey - sd.qy);
        const c1 = sd.nx * dx + sd.ny * dy;
        if (Math.abs(c1) < 1e-12) {
          if (c0 < 0) t1 = -1;
          continue;
        }
        const tc = -c0 / c1;
        if (c1 > 0) t0 = Math.max(t0, tc);
        else t1 = Math.min(t1, tc);
      }
      if (t1 - t0 > 1e-6) return true;
    }
    return false;
  };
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
