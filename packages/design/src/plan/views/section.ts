import type { PlanScene, PlanSectionLine } from '@tatva/contracts';
import { pointInPolygon, type Point } from '../../geometry';
import { analysePlan, roomGeom } from '../analyse';
import { levelHeight } from '../levels';
import { stairGeometry } from '../stairs';
import { roomClearHeight } from '../surfaces';
import { CEILING_SLAB_MM } from '../view3d-extras';

/**
 * Scenario 2 W2.06: a vertical section along a saved section line, computed from the model every time
 * (walls, openings, levels, room ceiling heights, stairs); only the line is stored. The same plan
 * coordinates are cut on every level, so a two-level home shows both floors. x runs along the line as
 * the viewer sees it (looking to the left of a to b puts b on the viewer's left, as in elevations);
 * z is the height above the datum. All values are integer mm.
 */
export interface SectionCut {
  level_id: string;
  wall_id: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Openings the cut passes through, as heights above the datum. */
  gaps: { z0: number; z1: number }[];
}

export interface SectionCeiling {
  level_id: string;
  x0: number;
  x1: number;
  /** Ceiling height above the datum, and the clear height above its floor. */
  z: number;
  clear_mm: number;
  room: string;
  closed: boolean;
}

export interface SectionLevel {
  id: string;
  name: string;
  elevation_mm: number;
  clear_mm: number;
  slab_mm: number;
}

export interface SectionStair {
  id: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  risers: number;
  riser_height_mm: number | null;
}

export interface SectionDrawing {
  line_id: string;
  name: string;
  width_mm: number;
  left: 'a' | 'b';
  levels: SectionLevel[];
  cuts: SectionCut[];
  ceilings: SectionCeiling[];
  stairs: SectionStair[];
  notes: string[];
}

export const SECTION_EMPTY = 'This line does not cut any wall. Move it across the home.';
export type SectionResult = SectionDrawing | { empty: true; message: string };

const r = (v: number) => Math.round(v);
const P = (p: { x_mm: number; y_mm: number }): Point => ({ x: p.x_mm, y: p.y_mm });

/** Where segment p1-p2 crosses q1-q2: s along p (0..1) and u along q (0..1), or null. */
function cross(p1: Point, p2: Point, q1: Point, q2: Point): { s: number; u: number } | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const ex = q2.x - q1.x;
  const ey = q2.y - q1.y;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return null;
  const s = ((q1.x - p1.x) * ey - (q1.y - p1.y) * ex) / den;
  const u = ((q1.x - p1.x) * dy - (q1.y - p1.y) * dx) / den;
  if (s < 0 || s > 1 || u < 0 || u > 1) return null;
  return { s, u };
}

export function sectionOf(scene: PlanScene, lineId: string): SectionResult | null {
  const line: PlanSectionLine | undefined = (scene.section_lines ?? []).find(
    (l) => l.id === lineId,
  );
  if (!line) return null;
  const A = P(line.a);
  const B = P(line.b);
  const len = Math.hypot(B.x - A.x, B.y - A.y);
  const bLeft = line.look === 'left';
  const toX = (s: number) => r(bLeft ? len - s * len : s * len);
  const span = (s0: number, s1: number): [number, number] => {
    const xa = toX(s0);
    const xb = toX(s1);
    return [Math.min(xa, xb), Math.max(xa, xb)];
  };
  const levels = [...scene.levels].sort((p, q) => p.elevation.value_mm - q.elevation.value_mm);
  const nodes = new Map(scene.nodes.map((n) => [n.id, n]));
  const out: SectionDrawing = {
    line_id: line.id,
    name: line.name,
    width_mm: r(len),
    left: bLeft ? 'b' : 'a',
    levels: [],
    cuts: [],
    ceilings: [],
    stairs: [],
    notes: [],
  };

  for (const level of levels) {
    const floor = r(level.elevation.value_mm);
    const clear = r(levelHeight(scene, level));
    out.levels.push({
      id: level.id,
      name: level.name,
      elevation_mm: floor,
      clear_mm: clear,
      slab_mm: r(level.slab_mm ?? CEILING_SLAB_MM),
    });
    const hits: number[] = [];
    for (const w of scene.walls) {
      const na = nodes.get(w.a);
      const nb = nodes.get(w.b);
      if (!na || !nb || na.level_id !== level.id) continue;
      const qa = P(na);
      const qb = P(nb);
      const c = cross(A, B, qa, qb);
      if (!c) continue;
      const wlen = Math.hypot(qb.x - qa.x, qb.y - qa.y);
      // The cut wall's width along the line grows as the line meets it at a slant.
      const sin = Math.abs(
        ((B.x - A.x) * (qb.y - qa.y) - (B.y - A.y) * (qb.x - qa.x)) / (len * wlen),
      );
      const half = w.thickness_mm / 2 / Math.max(sin, 0.2) / len;
      const [x0, x1] = span(c.s - half, c.s + half);
      const at = c.u * wlen;
      const gaps = scene.openings
        .filter((o) => o.wall_id === w.id && Math.abs(o.offset_mm - at) <= o.width_mm / 2)
        .map((o) => {
          const sill = o.kind === 'window' ? o.sill_mm : 0;
          return { z0: r(floor + sill), z1: r(floor + sill + o.height_mm) };
        });
      out.cuts.push({
        level_id: level.id,
        wall_id: w.id,
        x0,
        x1,
        z0: floor,
        z1: floor + clear,
        gaps,
      });
      hits.push(c.s);
    }
    // Between neighbouring cuts: the room there, with its own ceiling height.
    const ss = [...new Set(hits)].sort((p, q) => p - q);
    const an = analysePlan(scene, level.id);
    const rooms = scene.rooms
      .filter((rm) => rm.level_id === level.id)
      .map((rm) => ({ rm, g: roomGeom(an, rm.id) }));
    for (let i = 0; i + 1 < ss.length; i++) {
      const mid = (ss[i]! + ss[i + 1]!) / 2;
      const p = { x: A.x + (B.x - A.x) * mid, y: A.y + (B.y - A.y) * mid };
      const inside = rooms.find(
        (x) =>
          x.g &&
          x.g.face !== null &&
          x.g.inner_polygon.length > 2 &&
          pointInPolygon(p, x.g.inner_polygon),
      );
      const open = inside ? null : rooms.find((x) => !x.g || x.g.face === null);
      if (!inside && !open) continue;
      const h = inside ? r(roomClearHeight(scene, inside.rm).value_mm) : clear;
      const [x0, x1] = span(ss[i]!, ss[i + 1]!);
      out.ceilings.push({
        level_id: level.id,
        x0,
        x1,
        z: floor + h,
        clear_mm: h,
        room: (inside ?? open)!.rm.name,
        closed: !!inside,
      });
      if (!inside)
        out.notes.push(`${open!.rm.name} is not closed; its height is the level's clear height.`);
    }
  }
  if (out.cuts.length === 0) return { empty: true, message: SECTION_EMPTY };

  for (const st of scene.stairs) {
    const g = stairGeometry(st, scene.levels);
    const ring = g.footprint;
    const ts: number[] = [];
    for (let i = 0; i < ring.length; i++) {
      const c = cross(A, B, ring[i]!, ring[(i + 1) % ring.length]!);
      if (c) ts.push(c.s);
    }
    if (ts.length < 2) continue;
    const from = scene.levels.find((l) => l.id === st.from_level_id);
    const to = scene.levels.find((l) => l.id === st.to_level_id);
    if (!from || !to) continue;
    const [x0, x1] = span(Math.min(...ts), Math.max(...ts));
    out.stairs.push({
      id: st.id,
      x0,
      x1,
      z0: r(from.elevation.value_mm),
      z1: r(to.elevation.value_mm),
      risers: st.risers,
      riser_height_mm: g.riser_height_mm === null ? null : r(g.riser_height_mm),
    });
  }
  out.notes = [...new Set(out.notes)];
  return out;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mmText = (v: number) => `${v.toLocaleString('en-IN')} mm`;

/** The section as SVG in mm (y down): cut walls hatched, slabs, ceilings, stairs and level marks. */
export function sectionSvg(d: SectionDrawing): string {
  const zMin = Math.min(...d.levels.map((l) => l.elevation_mm - l.slab_mm));
  const zMax = Math.max(...d.levels.map((l) => l.elevation_mm + l.clear_mm + l.slab_mm));
  const y = (z: number) => zMax - z;
  const pad = 1200;
  const W = d.width_mm;
  const H = zMax - zMin;
  const o: string[] = [];
  o.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${W + pad * 3} ${H + pad * 2}" width="${r((W + pad * 3) / 10)}" height="${r((H + pad * 2) / 10)}" font-family="Helvetica, Arial, sans-serif">`,
    `<defs><pattern id="hatch" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="120" stroke="#1E1D1A" stroke-width="12"/></pattern></defs>`,
    `<title>${esc(d.name)}</title>`,
  );
  for (const l of d.levels)
    o.push(
      `<rect class="slab" x="0" y="${y(l.elevation_mm)}" width="${W}" height="${l.slab_mm}" fill="url(#hatch)" stroke="#1E1D1A" stroke-width="10"/>`,
      `<text class="level" x="${W + 300}" y="${y(l.elevation_mm) + 70}" font-size="200" fill="#1E1D1A">${esc(l.name)} ${l.elevation_mm >= 0 ? '+' : ''}${mmText(l.elevation_mm)}</text>`,
    );
  for (const c of d.ceilings)
    o.push(
      `<line class="ceiling" x1="${c.x0}" y1="${y(c.z)}" x2="${c.x1}" y2="${y(c.z)}" stroke="#1E1D1A" stroke-width="15"/>`,
      `<text class="clear" x="${r((c.x0 + c.x1) / 2)}" y="${y(c.z) + 260}" font-size="180" text-anchor="middle" fill="#1E1D1A">${esc(c.room)} ${mmText(c.clear_mm)}</text>`,
    );
  for (const c of d.cuts) {
    o.push(
      `<rect class="cut" data-wall="${esc(c.wall_id)}" x="${c.x0}" y="${y(c.z1)}" width="${Math.max(1, c.x1 - c.x0)}" height="${c.z1 - c.z0}" fill="url(#hatch)" stroke="#1E1D1A" stroke-width="15"/>`,
    );
    for (const g of c.gaps)
      o.push(
        `<rect class="gap" x="${c.x0}" y="${y(g.z1)}" width="${Math.max(1, c.x1 - c.x0)}" height="${g.z1 - g.z0}" fill="#FFFFFF" stroke="#5C5A54" stroke-width="10"/>`,
      );
  }
  for (const s of d.stairs) {
    const steps: string[] = [];
    const n = s.risers;
    for (let i = 0; i <= n; i++) {
      const x = s.x0 + ((s.x1 - s.x0) * Math.min(i, n - 1)) / Math.max(1, n - 1);
      const z = s.z0 + ((s.z1 - s.z0) * i) / n;
      steps.push(`${r(x)},${r(y(z))}`);
    }
    o.push(
      `<polyline class="stair" data-risers="${n}" points="${steps.join(' ')}" fill="none" stroke="#1E1D1A" stroke-width="15"/>`,
      `<text x="${r((s.x0 + s.x1) / 2)}" y="${y(s.z1) - 120}" font-size="180" text-anchor="middle" fill="#1E1D1A">${n} risers${s.riser_height_mm ? ` of ${mmText(s.riser_height_mm)}` : ''}</text>`,
    );
  }
  o.push(
    `<text class="end" x="0" y="${-400}" font-size="220" fill="#1E1D1A">${d.left}</text>`,
    `<text class="end" x="${W}" y="${-400}" font-size="220" text-anchor="end" fill="#1E1D1A">${d.left === 'a' ? 'b' : 'a'}</text>`,
    `<text x="${r(W / 2)}" y="${-700}" font-size="240" text-anchor="middle" fill="#1E1D1A">${esc(d.name)}</text>`,
  );
  d.notes.forEach((n, i) =>
    o.push(
      `<text class="note" x="0" y="${H + 400 + i * 240}" font-size="180" fill="#1E1D1A">${esc(n)}</text>`,
    ),
  );
  o.push('</svg>');
  return o.join('');
}
