import type { MeasurementState, PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { weakestState } from '../validate';
import { analysePlan, interiorPoint, type PlanAnalysis, pointAt } from './analyse';
import { levelView, levelWallHeight, stateOfSource } from './model';

/**
 * Everything derived from the plan for people to take away (spec §6): quantities with the
 * measurement state each rests on (no rates, as in `../quantities.ts`; D-AID-09), an SVG drawing,
 * a DXF file and the 3D wall pieces. One plan in, the same numbers everywhere.
 * DS-006: each output is for one level (`levelId`, the lowest by default), with that level's
 * height; an `an` passed in must be that level's analysis.
 */

export interface PlanQuantity {
  id: string;
  item: string;
  quantity: number;
  unit: 'm²' | 'm' | 'nos';
  formula: string;
  depends_on_state: MeasurementState | null;
}

const m2 = (mm2: number) => Math.round(mm2 / 10_000) / 100;
const mlen = (mm: number) => Math.round(mm / 10) / 100;

export function planQuantities(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): PlanQuantity[] {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  const height = levelWallHeight(scene, levelId);
  const wallState = weakestState(plan.walls.map((w) => stateOfSource(w.length.source)));
  const H = height.value_mm;
  const rooms = an.rooms.filter((r) => r.polygon);
  const carpet = rooms.reduce((s, r) => s + r.net_area_mm2, 0);
  const builtXs = plan.nodes.map((n) => n.x_mm);
  const builtYs = plan.nodes.map((n) => n.y_mm);
  const outline = plan.nodes.length
    ? (Math.max(...builtXs) - Math.min(...builtXs)) * (Math.max(...builtYs) - Math.min(...builtYs))
    : 0;
  const ext = plan.walls.filter((w) => w.kind === 'exterior');
  // Every wall that is not outer counts as inner (plan-2 partition and glass walls too, until
  // DS-014 gives them their own lines).
  const int = plan.walls.filter((w) => w.kind !== 'exterior');
  const len = (ids: string[]) => ids.reduce((s, id) => s + (an.walls.get(id)?.length_mm ?? 0), 0);
  const extLen = len(ext.map((w) => w.id));
  const intLen = len(int.map((w) => w.id));
  const openArea = plan.openings.reduce((s, o) => s + o.width_mm * o.height_mm, 0);
  const lines: PlanQuantity[] = [
    {
      id: 'carpet',
      item: 'Carpet area (inside walls, approximate)',
      quantity: m2(carpet),
      unit: 'm²',
      formula: 'Sum of room areas less half of each bounding wall',
      depends_on_state: wallState,
    },
    {
      id: 'outline',
      item: 'Outer rectangle of the plan',
      quantity: m2(outline),
      unit: 'm²',
      formula: 'Width × depth of the drawn walls',
      depends_on_state: wallState,
    },
    {
      id: 'ext_wall',
      item: 'Outer wall length (centre line)',
      quantity: mlen(extLen),
      unit: 'm',
      formula: `${ext.length} walls`,
      depends_on_state: weakestState(ext.map((w) => stateOfSource(w.length.source))),
    },
    {
      id: 'int_wall',
      item: 'Inner wall length (centre line)',
      quantity: mlen(intLen),
      unit: 'm',
      formula: `${int.length} walls`,
      depends_on_state: weakestState(int.map((w) => stateOfSource(w.length.source))),
    },
    {
      id: 'masonry',
      item: 'Wall face area for masonry, net of openings (one face)',
      quantity: m2((extLen + intLen) * H - openArea),
      unit: 'm²',
      formula: `(outer + inner length) × ${H} mm − openings`,
      depends_on_state: weakestState(
        [wallState, stateOfSource(height.provenance.source)].filter(Boolean) as MeasurementState[],
      ),
    },
    {
      id: 'doors',
      item: 'Doors',
      quantity: plan.openings.filter((o) => o.kind === 'door').length,
      unit: 'nos',
      formula: 'Count',
      depends_on_state: null,
    },
    {
      id: 'windows',
      item: 'Windows and ventilators',
      quantity: plan.openings.filter((o) => o.kind === 'window').length,
      unit: 'nos',
      formula: 'Count',
      depends_on_state: null,
    },
  ];
  for (const r of rooms) {
    lines.push({
      id: `floor_${r.room.id}`,
      item: `${r.room.name}: floor (approximate)`,
      quantity: m2(r.net_area_mm2),
      unit: 'm²',
      formula: 'Inside the walls',
      depends_on_state: wallState,
    });
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Drawing data shared by SVG, DXF and the web canvas.

export interface WallBand {
  wall_id: string;
  /** Solid wall pieces between openings as quadrilaterals. */
  pieces: Point[][];
}

/** A wall as solid pieces with gaps at its openings (the plan cut at sill level). */
export function wallBands(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): WallBand[] {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  return plan.walls.map((w) => {
    const g = an.walls.get(w.id);
    if (!g) return { wall_id: w.id, pieces: [] };
    const gaps = plan.openings
      .filter((o) => o.wall_id === w.id)
      .map(
        (o) =>
          [
            Math.max(0, o.offset_mm - o.width_mm / 2),
            Math.min(g.length_mm, o.offset_mm + o.width_mm / 2),
          ] as [number, number],
      )
      .sort((a, b) => a[0] - b[0]);
    const spans: [number, number][] = [];
    let cur = 0;
    for (const [a, b] of gaps) {
      if (a > cur) spans.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < g.length_mm) spans.push([cur, g.length_mm]);
    const nx = -g.dir.y * (w.thickness_mm / 2);
    const ny = g.dir.x * (w.thickness_mm / 2);
    const ext = w.thickness_mm / 2;
    const pieces = spans.map(([a, b]) => {
      // Extend each end by half the thickness at the wall's own ends, so corners close.
      const a2 = a === 0 ? -ext : a;
      const b2 = b === g.length_mm ? g.length_mm + ext : b;
      const p = pointAt(g, a2);
      const q = pointAt(g, b2);
      return [
        { x: p.x + nx, y: p.y + ny },
        { x: q.x + nx, y: q.y + ny },
        { x: q.x - nx, y: q.y - ny },
        { x: p.x - nx, y: p.y - ny },
      ];
    });
    return { wall_id: w.id, pieces };
  });
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function planBounds(plan: PlanScene, margin = 0): Bounds {
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  if (plan.plot) {
    xs.push(0, plan.plot.width.value_mm);
    ys.push(0, plan.plot.depth.value_mm);
  }
  if (!xs.length)
    return { minX: -margin, minY: -margin, maxX: 10_000 + margin, maxY: 10_000 + margin };
  return {
    minX: Math.min(...xs) - margin,
    minY: Math.min(...ys) - margin,
    maxX: Math.max(...xs) + margin,
    maxY: Math.max(...ys) + margin,
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** A self-contained SVG drawing of the plan (mm units), for download, PNG and the PDF sheet. */
export function planSvg(
  scene: PlanScene,
  options: { title?: boolean; status?: string; levelId?: string | null } = {},
): string {
  const plan = levelView(scene, options.levelId);
  const an = analysePlan(scene, options.levelId);
  const b = planBounds(plan, 1_500);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY + (options.title ? 1_400 : 0);
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.minX} ${b.minY} ${w} ${h}" width="${Math.round(w / 10)}" height="${Math.round(h / 10)}" font-family="Helvetica, Arial, sans-serif">`,
  );
  parts.push(`<rect x="${b.minX}" y="${b.minY}" width="${w}" height="${h}" fill="#FCFAF7"/>`);
  for (const r of an.rooms) {
    if (!r.polygon) continue;
    parts.push(
      `<polygon points="${r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}" fill="#F3EEE4" stroke="none"/>`,
    );
  }
  for (const band of wallBands(scene, an, options.levelId)) {
    for (const piece of band.pieces)
      parts.push(
        `<polygon points="${piece.map((p) => `${p.x},${p.y}`).join(' ')}" fill="#2B2A27"/>`,
      );
  }
  for (const o of an.openings) {
    if (!o.wall || !o.centre) continue;
    const g = o.wall;
    const a = pointAt(g, o.opening.offset_mm - o.opening.width_mm / 2);
    const c = pointAt(g, o.opening.offset_mm + o.opening.width_mm / 2);
    if (o.opening.kind === 'window') {
      parts.push(
        `<line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="#4E7FA3" stroke-width="80"/>`,
      );
    } else if (
      o.opening.kind === 'door' &&
      o.opening.swing !== 'sliding' &&
      o.opening.swing !== 'none'
    ) {
      const s = o.opening.side;
      const hinge = o.opening.swing === 'left' ? a : c;
      const free = o.opening.swing === 'left' ? c : a;
      const nx = -g.dir.y * s * o.opening.width_mm;
      const ny = g.dir.x * s * o.opening.width_mm;
      const tip = { x: hinge.x + nx, y: hinge.y + ny };
      const sweep = (o.opening.swing === 'left') === (s === 1) ? 1 : 0;
      parts.push(
        `<line x1="${hinge.x}" y1="${hinge.y}" x2="${tip.x}" y2="${tip.y}" stroke="#7D5D2E" stroke-width="30"/>`,
      );
      parts.push(
        `<path d="M ${tip.x} ${tip.y} A ${o.opening.width_mm} ${o.opening.width_mm} 0 0 ${sweep} ${free.x} ${free.y}" fill="none" stroke="#7D5D2E" stroke-width="15" stroke-dasharray="60 40"/>`,
      );
    } else {
      parts.push(
        `<line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="#7D5D2E" stroke-width="20" stroke-dasharray="80 60"/>`,
      );
    }
  }
  for (const r of an.rooms) {
    if (!r.polygon) continue;
    const p = interiorPoint(r.polygon);
    parts.push(
      `<text x="${p.x}" y="${p.y - 120}" font-size="260" text-anchor="middle" fill="#1E1D1A">${esc(r.room.name)}</text>`,
    );
    parts.push(
      `<text x="${p.x}" y="${p.y + 220}" font-size="200" text-anchor="middle" fill="#5C5A54">${(r.net_area_mm2 / 1_000_000).toFixed(1)} m²</text>`,
    );
  }
  // Overall dimensions.
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  if (xs.length) {
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    parts.push(
      `<line x1="${x0}" y1="${y0 - 700}" x2="${x1}" y2="${y0 - 700}" stroke="#5C5A54" stroke-width="15"/>`,
    );
    parts.push(
      `<text x="${(x0 + x1) / 2}" y="${y0 - 800}" font-size="220" text-anchor="middle" fill="#5C5A54">${(x1 - x0).toLocaleString('en-IN')} mm</text>`,
    );
    parts.push(
      `<line x1="${x0 - 700}" y1="${y0}" x2="${x0 - 700}" y2="${y1}" stroke="#5C5A54" stroke-width="15"/>`,
    );
    parts.push(
      `<text x="${x0 - 800}" y="${(y0 + y1) / 2}" font-size="220" text-anchor="middle" fill="#5C5A54" transform="rotate(-90 ${x0 - 800} ${(y0 + y1) / 2})">${(y1 - y0).toLocaleString('en-IN')} mm</text>`,
    );
  }
  if (options.title) {
    const y = b.maxY + 300;
    parts.push(
      `<text x="${b.minX + 300}" y="${y + 300}" font-size="320" fill="#1E1D1A">${esc(plan.name)}</text>`,
    );
    const facing = plan.facing ? `Entrance faces ${plan.facing}` : 'Orientation not given';
    parts.push(
      `<text x="${b.minX + 300}" y="${y + 700}" font-size="200" fill="#5C5A54">${esc(`${facing}. Status: ${options.status ?? 'not checked'}. Lengths in mm. Concept drawing: not for construction until professionally reviewed and site verified. Made in Tatva Plan Studio.`)}</text>`,
    );
  }
  parts.push('</svg>');
  return parts.join('');
}

/** DXF (R12 ASCII): layers WALLS, OPENINGS, ROOMS, TEXT; units mm ($INSUNITS 4). Lines only. */
export function planDxf(scene: PlanScene, levelId?: string | null): string {
  const an = analysePlan(scene, levelId);
  const out: string[] = [];
  const g = (code: number, value: string | number) => out.push(String(code), String(value));
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$INSUNITS');
  g(70, 4);
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, 4);
  for (const [name, colour] of [
    ['WALLS', 7],
    ['OPENINGS', 5],
    ['ROOMS', 8],
    ['TEXT', 2],
  ] as const) {
    g(0, 'LAYER');
    g(2, name);
    g(70, 0);
    g(62, colour);
    g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  // DXF y points up; the plan's y points down, so y is negated.
  const line = (layer: string, a: Point, b: Point) => {
    g(0, 'LINE');
    g(8, layer);
    g(10, a.x.toFixed(1));
    g(20, (-a.y).toFixed(1));
    g(30, 0);
    g(11, b.x.toFixed(1));
    g(21, (-b.y).toFixed(1));
    g(31, 0);
  };
  const poly = (layer: string, pts: Point[]) =>
    pts.forEach((p, i) => line(layer, p, pts[(i + 1) % pts.length]!));
  for (const band of wallBands(scene, an, levelId))
    for (const piece of band.pieces) poly('WALLS', piece);
  for (const o of an.openings) {
    if (!o.wall) continue;
    const a = pointAt(o.wall, o.opening.offset_mm - o.opening.width_mm / 2);
    const c = pointAt(o.wall, o.opening.offset_mm + o.opening.width_mm / 2);
    line('OPENINGS', a, c);
  }
  for (const r of an.rooms) {
    if (!r.polygon) continue;
    poly('ROOMS', r.polygon);
    const p = interiorPoint(r.polygon);
    g(0, 'TEXT');
    g(8, 'TEXT');
    g(10, p.x.toFixed(1));
    g(20, (-p.y).toFixed(1));
    g(30, 0);
    g(40, 200);
    g(
      1,
      `${r.room.name} ${(r.net_area_mm2 / 1_000_000).toFixed(1)} m2`.replace(/[^\x20-\x7E]/g, ''),
    );
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------
// 3D: boxes for walls with openings cut (below sill, above head), floors per room.

export interface Box3 {
  /** Centre in plan mm (x, y) and height z (floor is 0). */
  cx: number;
  cy: number;
  cz: number;
  /** Along the wall, across the wall, height. */
  length: number;
  thickness: number;
  height: number;
  /** Rotation about the vertical axis, radians, from plan x. */
  angle: number;
  kind: 'wall' | 'sill' | 'lintel' | 'glass';
  wall_id: string;
}

export function wallBoxes(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): Box3[] {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  const H = levelWallHeight(scene, levelId).value_mm;
  const out: Box3[] = [];
  for (const w of plan.walls) {
    const g = an.walls.get(w.id);
    if (!g) continue;
    const angle = Math.atan2(g.dir.y, g.dir.x);
    const ops = plan.openings
      .filter((o) => o.wall_id === w.id)
      .sort((a, b) => a.offset_mm - b.offset_mm);
    const box = (t0: number, t1: number, z0: number, z1: number, kind: Box3['kind']) => {
      if (t1 - t0 < 1 || z1 - z0 < 1) return;
      const c = pointAt(g, (t0 + t1) / 2);
      out.push({
        cx: c.x,
        cy: c.y,
        cz: (z0 + z1) / 2,
        length: t1 - t0,
        thickness: kind === 'glass' ? 20 : w.thickness_mm,
        height: z1 - z0,
        angle,
        kind,
        wall_id: w.id,
      });
    };
    let cur = -w.thickness_mm / 2;
    for (const o of ops) {
      const a = Math.max(0, o.offset_mm - o.width_mm / 2);
      const b = Math.min(g.length_mm, o.offset_mm + o.width_mm / 2);
      box(cur, a, 0, H, 'wall');
      const head = Math.min(H, o.sill_mm + o.height_mm);
      box(a, b, 0, o.sill_mm, 'sill');
      box(a, b, head, H, 'lintel');
      if (o.kind === 'window') box(a, b, o.sill_mm, head, 'glass');
      cur = b;
    }
    box(cur, g.length_mm + w.thickness_mm / 2, 0, H, 'wall');
  }
  return out;
}
