import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { ceilingFeatureGeoms } from '../ceiling';
import { finishLabel, resolveSurfaceFinish, roomClearHeight } from '../surfaces';

/**
 * Scenario 2 W2.07: the reflected ceiling plan (RCP) of one level, computed from the model every time.
 * Each closed room shows its ceiling outline (the inside wall faces), a height tag (CH and the room's
 * clear height), its ceiling finish, and its coves and drops with their offsets and depths. The plan
 * is mirrored left to right, as the ceiling is seen from below. Lighting points are not in the model,
 * so none are drawn and the legend says so (AC-07). All values are integer mm.
 */
export interface RcpFeature {
  id: string;
  kind: 'cove' | 'drop';
  offset_mm: number;
  depth_mm: number;
  underside_mm: number;
  finish: string | null;
  outline: Point[];
  cove_length_mm: number | null;
  area_mm2: number;
}

export interface RcpRoom {
  id: string;
  name: string;
  closed: boolean;
  /** The room's clear height (its own ceiling height, else the level's). */
  height_mm: number;
  outline: Point[];
  holes: Point[][];
  area_mm2: number;
  finish: string | null;
  label_at: Point;
  features: RcpFeature[];
}

export interface RcpDrawing {
  level_id: string;
  level_name: string;
  rooms: RcpRoom[];
  notes: string[];
}

export const RCP_TITLE = 'Reflected ceiling plan, seen from below';
export const RCP_NO_LIGHTING = 'Lighting points are not modelled; no fixtures are shown.';
export const rcpNotClosed = (name: string) =>
  `${name} is not closed, so its ceiling is not drawn. Close its walls to show it.`;
export const rcpMisfit = (name: string, kind: string) =>
  `A ${kind} in ${name} no longer fits the room and is not drawn. Change its offset.`;

const r = (v: number) => Math.round(v);
const rp = (p: Point): Point => ({ x: r(p.x), y: r(p.y) });

function centroid(poly: readonly Point[]): Point {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const k = p.x * q.y - q.x * p.y;
    a += k;
    cx += (p.x + q.x) * k;
    cy += (p.y + q.y) * k;
  }
  if (Math.abs(a) < 1e-9) return poly[0] ?? { x: 0, y: 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** The RCP of a level, or null when the level does not exist. */
export function rcpOf(
  scene: PlanScene,
  levelId: string,
  analysis?: PlanAnalysis,
): RcpDrawing | null {
  const level = scene.levels.find((l) => l.id === levelId);
  if (!level) return null;
  const an = analysis ?? analysePlan(scene, levelId);
  const out: RcpDrawing = { level_id: level.id, level_name: level.name, rooms: [], notes: [] };
  for (const g of an.rooms) {
    if (g.room.level_id !== levelId) continue;
    const room = g.room;
    const finishOf = (id: string | null) => (id ? finishLabel(id) : null);
    const ceilingFinish = resolveSurfaceFinish(scene, room, {
      surface: 'ceiling',
      band: 'full',
      face_ref: null,
    }).finish_id;
    const closed = g.face !== null && g.inner_polygon.length >= 3;
    if (!closed) {
      out.rooms.push({
        id: room.id,
        name: room.name,
        closed: false,
        height_mm: 0,
        outline: [],
        holes: [],
        area_mm2: 0,
        finish: null,
        label_at: { x: r(room.anchor.x_mm), y: r(room.anchor.y_mm) },
        features: [],
      });
      out.notes.push(rcpNotClosed(room.name));
      continue;
    }
    const { geoms, misfits } = ceilingFeatureGeoms(scene, g);
    for (const f of misfits) out.notes.push(rcpMisfit(room.name, f.kind));
    const H = r(roomClearHeight(scene, room).value_mm);
    out.rooms.push({
      id: room.id,
      name: room.name,
      closed: true,
      height_mm: H,
      outline: g.inner_polygon.map(rp),
      holes: g.inner_holes.map((h) => h.map(rp)),
      area_mm2: r(g.net_area_mm2),
      finish: finishOf(ceilingFinish),
      label_at: rp(centroid(g.inner_polygon)),
      features: geoms.map((x) => ({
        id: x.feature.id,
        kind: x.feature.kind,
        offset_mm: x.feature.offset_mm,
        depth_mm: x.feature.depth_mm,
        underside_mm: r(x.underside_mm),
        finish: finishOf(x.feature.finish),
        outline: x.outline.map(rp),
        cove_length_mm: x.cove_length_mm,
        area_mm2: x.area_mm2,
      })),
    });
  }
  out.notes = [...new Set(out.notes)];
  return out;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number) => r(v).toLocaleString('en-IN');

/** The RCP as SVG in mm (y down), mirrored left to right as seen from below. */
export function rcpSvg(d: RcpDrawing): string {
  const pts = d.rooms.flatMap((rm) => (rm.closed ? rm.outline : [rm.label_at]));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 1000;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 1000;
  // Mirror: x' = maxX - (x - minX), so the drawing keeps its place but reads as seen from below.
  const X = (x: number) => r(maxX - (x - minX));
  const pad = 1200;
  const W = maxX - minX;
  const H = maxY - minY;
  const legendLines = 3 + d.notes.length;
  const path = (ring: readonly Point[]) =>
    ring.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)} ${r(p.y)}`).join(' ') + ' Z';
  const o: string[] = [];
  o.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${minY - pad * 1.5} ${W + pad * 2} ${H + pad * 2.5 + legendLines * 260}" width="${r((W + pad * 2) / 10)}" height="${r((H + pad * 2.5 + legendLines * 260) / 10)}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${esc(`${RCP_TITLE}: ${d.level_name}`)}</title>`,
    `<desc>${esc(
      d.rooms
        .filter((rm) => rm.closed)
        .map((rm) => `${rm.name} CH ${n(rm.height_mm)}`)
        .join('; '),
    )}</desc>`,
    `<text class="title" x="${minX}" y="${minY - pad}" font-size="260" fill="#1E1D1A">${esc(`${RCP_TITLE}: ${d.level_name}`)}</text>`,
  );
  for (const rm of d.rooms) {
    if (!rm.closed) continue;
    const ring = [path(rm.outline), ...rm.holes.map(path)].join(' ');
    o.push(
      `<path class="ceiling" data-room="${esc(rm.id)}" d="${ring}" fill="#F9F6EE" fill-rule="evenodd" stroke="#1E1D1A" stroke-width="20"/>`,
    );
    for (const f of rm.features)
      o.push(
        `<path class="${f.kind}" data-feature="${esc(f.id)}" d="${path(f.outline)}" fill="none" stroke="#7D5D2E" stroke-width="15" stroke-dasharray="${f.kind === 'cove' ? '120 60' : '40 40'}"/>`,
      );
    const lx = X(rm.label_at.x);
    const ly = rm.label_at.y;
    const tags = [
      `CH ${n(rm.height_mm)}`,
      ...(rm.finish ? [rm.finish] : []),
      ...rm.features.map(
        (f) =>
          `${f.kind === 'cove' ? 'Cove' : 'Drop'} ${n(f.offset_mm)} in, ${n(f.depth_mm)} deep${f.finish ? `, ${f.finish}` : ''}`,
      ),
    ];
    o.push(
      `<text class="room" x="${lx}" y="${ly - 120}" font-size="200" text-anchor="middle" fill="#1E1D1A">${esc(rm.name)}</text>`,
    );
    tags.forEach((t, i) =>
      o.push(
        `<text class="${i === 0 ? 'height' : 'tag'}" x="${lx}" y="${ly + 120 + i * 200}" font-size="160" text-anchor="middle" fill="#1E1D1A">${esc(t)}</text>`,
      ),
    );
  }
  const ly = maxY + pad;
  const legend = [
    'Legend: solid line, ceiling edge at the wall faces; long dashes, cove inner edge; short dashes, drop panel edge.',
    'CH: clear height from the finished floor to the ceiling, in mm. Tags: offset from the walls and depth below the ceiling.',
    RCP_NO_LIGHTING,
    ...d.notes,
  ];
  legend.forEach((t, i) =>
    o.push(
      `<text class="${i < 3 ? 'legend' : 'note'}" x="${minX}" y="${ly + i * 260}" font-size="170" fill="#1E1D1A">${esc(t)}</text>`,
    ),
  );
  o.push('</svg>');
  return o.join('');
}
