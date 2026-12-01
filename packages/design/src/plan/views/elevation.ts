import type { PlanScene } from '@tatva/contracts';
import { analysePlan, projectOnWall, roomGeom, wallGeoms, type WallGeom } from '../analyse';
import { wallFaces } from '../faces';
import { roomWallIds } from '../manipulate';
import { finishById } from '../finishes';
import { furnitureFootprint } from '../furniture/clearance';
import { roomClearHeight } from '../surfaces';

/**
 * Scenario 2 W2.05: wall elevations computed from the PlanScene, never stored. One wall face is seen
 * from inside one room. Horizontal x runs left to right as the viewer sees it, from the room's corner
 * (0) to the face's clear length; z is the height above finished floor. All values are integer mm.
 *
 * Axis rule (TATVA-ROADMAP/02 section 4.2): the wall axis runs from node a to node b. With the room on
 * the right of a to b (maths axes, y up), the viewer stands right of the wall facing left, so a is on
 * the viewer's left; with the room on the left, b is on the viewer's left.
 *
 * Sections and ceiling plans (W2.06, W2.07) add their projectors to this views module.
 */
export interface ElevationOpening {
  id: string;
  kind: 'door' | 'window' | 'opening';
  x0: number;
  x1: number;
  sill: number;
  head: number;
}

export interface ElevationBox {
  id: string;
  label: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Distance of the piece's nearest edge from the room face: nearer pieces hide farther ones. */
  distance: number;
}

export interface ElevationDimension {
  axis: 'x' | 'z';
  from: number;
  to: number;
  /** The value printed: the span length (whole mm). */
  value: number;
  kind: 'overall' | 'chain' | 'sill' | 'head' | 'ceiling';
}

export interface ElevationDrawing {
  room_id: string;
  room_name: string;
  wall_id: string;
  width_mm: number;
  height_mm: number;
  /** Which wall end is on the viewer's left and right. */
  left: 'a' | 'b';
  right: 'a' | 'b';
  /** Where x = 0 sits along the wall, measured from node a (the room corner). */
  start_from_a_mm: number;
  finish: string;
  openings: ElevationOpening[];
  /** Furniture against the face, farthest first (draw in order; nearer pieces cover farther ones). */
  furniture: ElevationBox[];
  dimensions: ElevationDimension[];
  notes: string[];
}

/** Furniture whose nearest edge is this close to the face is drawn (a set distance, editable later). */
export const ELEVATION_FURNITURE_REACH_MM = 300;
const TOL = 2;
const r = (v: number) => Math.round(v);

/** The walls that bound a room, in ring order (each once). Empty when the room is not closed. */
export function elevationWallIds(scene: PlanScene, roomId: string): string[] {
  const room = scene.rooms.find((x) => x.id === roomId);
  if (!room) return [];
  return [...new Set(roomWallIds(analysePlan(scene, room.level_id), roomId))];
}

/**
 * The room-side clear span of a wall: the inside corners of the room that lie on the wall's face, as
 * distances from node a, and the side of the wall the room is on (1 left of a to b, -1 right).
 */
function faceSpan(
  w: WallGeom,
  inner: readonly { x: number; y: number }[],
): { t0: number; t1: number; side: 1 | -1 } | null {
  const half = w.wall.thickness_mm / 2;
  for (const side of [1, -1] as const) {
    const ts = inner
      .map((p) => projectOnWall(w, p))
      .filter(
        (q) =>
          Math.abs(q.off - side * half) <= TOL &&
          q.t >= -half - TOL &&
          q.t <= w.length_mm + half + TOL,
      )
      .map((q) => q.t);
    if (ts.length >= 2) {
      const t0 = Math.min(...ts);
      const t1 = Math.max(...ts);
      if (t1 - t0 > TOL) return { t0, t1, side };
    }
  }
  return null;
}

export function elevationOf(
  scene: PlanScene,
  roomId: string,
  wallId: string,
): ElevationDrawing | null {
  const room = scene.rooms.find((x) => x.id === roomId);
  if (!room) return null;
  if (!elevationWallIds(scene, roomId).includes(wallId)) return null;
  const an = analysePlan(scene, room.level_id);
  const rg = roomGeom(an, roomId);
  const w = wallGeoms(scene).get(wallId);
  if (!rg || !w) return null;
  const inner = [...rg.inner_polygon, ...rg.inner_holes.flat()];
  const span = faceSpan(w, inner);
  if (!span) return null;
  const { t0, t1, side } = span;
  const width = r(t1 - t0);
  const height = r(roomClearHeight(scene, room).value_mm);
  // Room on the right of a to b: a on the viewer's left (x grows with t).
  const aLeft = side === -1;
  const toX = (t: number) => (aLeft ? t - t0 : t1 - t);
  const xRange = (ta: number, tb: number): [number, number] => {
    const xa = toX(Math.max(t0, Math.min(t1, ta)));
    const xb = toX(Math.max(t0, Math.min(t1, tb)));
    return [r(Math.min(xa, xb)), r(Math.max(xa, xb))];
  };

  const openings: ElevationOpening[] = scene.openings
    .filter((o) => o.wall_id === wallId)
    .filter(
      (o) => o.offset_mm + o.width_mm / 2 > t0 + TOL && o.offset_mm - o.width_mm / 2 < t1 - TOL,
    )
    .map((o) => {
      const [x0, x1] = xRange(o.offset_mm - o.width_mm / 2, o.offset_mm + o.width_mm / 2);
      const sill = o.kind === 'window' ? r(o.sill_mm) : 0;
      return { id: o.id, kind: o.kind, x0, x1, sill, head: r(sill + o.height_mm) };
    })
    .sort((p, q) => p.x0 - q.x0 || p.id.localeCompare(q.id));

  const half = w.wall.thickness_mm / 2;
  const furniture: ElevationBox[] = [];
  for (const f of scene.furniture) {
    if (f.level_id !== room.level_id) continue;
    const ring = furnitureFootprint(f);
    const q = ring.map((p) => projectOnWall(w, p));
    // Distance into the room from the face; a piece on the other side of the wall is never drawn.
    const into = q.map((p) => side * p.off - half);
    if (into.some((d) => d < -TOL)) continue;
    const distance = Math.min(...into);
    if (distance > ELEVATION_FURNITURE_REACH_MM) continue;
    const [x0, x1] = xRange(Math.min(...q.map((p) => p.t)), Math.max(...q.map((p) => p.t)));
    if (x1 - x0 < 1) continue;
    furniture.push({
      id: f.id,
      label: furnitureLabel(f),
      x0,
      x1,
      z0: r(f.elevation_mm),
      z1: r(f.elevation_mm + f.size.height_mm),
      distance: r(distance),
    });
  }
  furniture.sort((p, q) => q.distance - p.distance || p.id.localeCompare(q.id));

  const dimensions: ElevationDimension[] = [
    { axis: 'x', from: 0, to: width, value: width, kind: 'overall' },
  ];
  const stops = [...new Set([0, ...openings.flatMap((o) => [o.x0, o.x1]), width])].sort(
    (p, q) => p - q,
  );
  if (stops.length > 2)
    for (let i = 0; i + 1 < stops.length; i++)
      dimensions.push({
        axis: 'x',
        from: stops[i]!,
        to: stops[i + 1]!,
        value: stops[i + 1]! - stops[i]!,
        kind: 'chain',
      });
  for (const o of openings) {
    if (o.kind === 'window')
      dimensions.push({ axis: 'z', from: 0, to: o.sill, value: o.sill, kind: 'sill' });
    dimensions.push({ axis: 'z', from: 0, to: o.head, value: o.head, kind: 'head' });
  }
  dimensions.push({ axis: 'z', from: 0, to: height, value: height, kind: 'ceiling' });

  const faceKey = Object.keys(room.face_finishes ?? {}).find((k) => k.startsWith(`${wallId}:`));
  const finishId = (faceKey ? room.face_finishes?.[faceKey] : null) ?? room.finishes?.wall ?? null;
  const notes: string[] = [];
  if (wallFaces(scene, an, room.level_id).faces.some((fc) => fc.wall_id === wallId && fc.fallback))
    notes.push('Join not resolved');

  return {
    room_id: room.id,
    room_name: room.name,
    wall_id: wallId,
    width_mm: width,
    height_mm: height,
    left: aLeft ? 'a' : 'b',
    right: aLeft ? 'b' : 'a',
    start_from_a_mm: r(aLeft ? t0 : t1),
    finish: finishById(finishId)?.label ?? 'Not chosen',
    openings,
    furniture,
    dimensions,
    notes,
  };
}

function furnitureLabel(f: PlanScene['furniture'][number]): string {
  const item = f.item as { label?: unknown; key?: unknown; name?: unknown };
  const v = item.label ?? item.name ?? item.key;
  return typeof v === 'string' ? v.slice(0, 40) : 'Furniture';
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mmText = (v: number) => `${v.toLocaleString('en-IN')} mm`;

/** The elevation as SVG in mm (y down), with the same conventions as the plan SVG. */
export function elevationSvg(d: ElevationDrawing, options: { title?: string } = {}): string {
  const W = d.width_mm;
  const H = d.height_mm;
  const pad = 900;
  const y = (z: number) => H - z;
  const out: string[] = [];
  const minX = -pad;
  const minY = -pad;
  const vw = W + pad * 2;
  const vh = H + pad * 2 + 400;
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${vw} ${vh}" width="${r(vw / 10)}" height="${r(vh / 10)}" font-family="Helvetica, Arial, sans-serif">`,
  );
  const title = options.title ?? `${d.room_name}: wall ${d.wall_id}, seen from the room`;
  out.push(`<title>${esc(title)}</title>`);
  out.push(
    `<rect class="wall" x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#1E1D1A" stroke-width="20"/>`,
  );
  for (const f of d.furniture)
    out.push(
      `<rect class="furniture" data-id="${esc(f.id)}" x="${f.x0}" y="${y(f.z1)}" width="${f.x1 - f.x0}" height="${f.z1 - f.z0}" fill="#FFFFFF" stroke="#5C5A54" stroke-width="10"/>`,
      `<text x="${r((f.x0 + f.x1) / 2)}" y="${y(f.z1) + 220}" font-size="160" text-anchor="middle" fill="#5C5A54">${esc(f.label)}</text>`,
    );
  for (const o of d.openings)
    out.push(
      `<rect class="opening ${o.kind}" data-id="${esc(o.id)}" x="${o.x0}" y="${y(o.head)}" width="${o.x1 - o.x0}" height="${o.head - o.sill}" fill="#FFFFFF" stroke="#1E1D1A" stroke-width="15"/>`,
    );
  // Dimension chains: horizontal below the floor line, vertical to the right of the face.
  let below = 300;
  for (const dm of d.dimensions.filter((x) => x.axis === 'x')) {
    const yy = H + (dm.kind === 'overall' ? 600 : below);
    out.push(
      `<line class="dim-${dm.kind}" x1="${dm.from}" y1="${yy}" x2="${dm.to}" y2="${yy}" stroke="#5C5A54" stroke-width="10"/>`,
      `<text x="${r((dm.from + dm.to) / 2)}" y="${yy - 60}" font-size="200" text-anchor="middle" fill="#1E1D1A">${mmText(dm.value)}</text>`,
    );
    if (dm.kind === 'chain') below = 300;
  }
  let right = W + 250;
  for (const dm of d.dimensions.filter((x) => x.axis === 'z')) {
    out.push(
      `<line class="dim-${dm.kind}" x1="${right}" y1="${y(dm.from)}" x2="${right}" y2="${y(dm.to)}" stroke="#5C5A54" stroke-width="10"/>`,
      `<text x="${right + 60}" y="${y(dm.to) + 200}" font-size="200" fill="#1E1D1A">${mmText(dm.value)}</text>`,
    );
    right += 450;
  }
  out.push(
    `<text class="end" x="0" y="-150" font-size="220" fill="#1E1D1A">${d.left}</text>`,
    `<text class="end" x="${W}" y="-150" font-size="220" text-anchor="end" fill="#1E1D1A">${d.right}</text>`,
    `<text x="${r(W / 2)}" y="-450" font-size="220" text-anchor="middle" fill="#1E1D1A">${esc(title)}</text>`,
    `<text x="0" y="${H + 1000}" font-size="180" fill="#5C5A54">Wall finish: ${esc(d.finish)}</text>`,
  );
  d.notes.forEach((n, i) =>
    out.push(
      `<text class="note" x="0" y="${H + 1250 + i * 220}" font-size="180" fill="#1E1D1A">${esc(n)}</text>`,
    ),
  );
  out.push('</svg>');
  return out.join('');
}
