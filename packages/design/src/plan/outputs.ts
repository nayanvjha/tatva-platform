import type { MeasurementState, PlanScene, PlanWall, WallKind } from '@tatva/contracts';
import type { Point } from '../geometry';
import { weakestState } from '../validate';
import { analysePlan, interiorPoint, type PlanAnalysis, pointAt } from './analyse';
import {
  builtUpArea,
  FOOTPRINT_DEFINITION,
  planFootprint,
  RERA_CARPET_FORMULA,
  reraCarpetArea,
} from './areas';
import { columnPolygon } from './columns';
import { type WallFace, wallFaces } from './faces';
import { BUILT_UP_DEFINITION, RERA_CARPET_CITATION, WALL_TYPES } from './india';
import { levelsByElevation } from './levels';
import { levelView, levelWallHeight, planLevel, stateOfSource } from './model';
import { stairGeometry, stairsStartingOn } from './stairs';
import { levelVoids } from './voids';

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
  /** DS-014: a short definition for area lines (with its source where one exists), else null. */
  definition: string | null;
  /** DS-014: why the line has no number (`quantity` is then 0), e.g. "Needs a closed outer wall". */
  unavailable: string | null;
}

const m2 = (mm2: number) => Math.round(mm2 / 10_000) / 100;
const mlen = (mm: number) => Math.round(mm / 10) / 100;

/** Length of the polygon's sides lying on the line through a and b (within 0.01 mm). */
function lengthOnLine(poly: Point[], a: Point, b: Point): number {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const off = (p: Point) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l;
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    if (off(p) < 0.01 && off(q) < 0.01) s += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return s;
}

/**
 * Quantities with the state each rests on (no rates). DS-014: areas come from the wall faces;
 * `carpet` follows the RERA Act 2016 section 2(k) method, `outline` is the true footprint, and
 * new lines (built-up area, a length per wall type, both masonry faces, glass wall area) are
 * appended before the room floor lines. Existing ids keep their place.
 */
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
  const byKind = (kinds: WallKind[]) => plan.walls.filter((w) => kinds.includes(w.kind));
  const len = (ws: PlanWall[]) => ws.reduce((s, w) => s + (an.walls.get(w.id)?.length_mm ?? 0), 0);
  const stateOf = (ws: PlanWall[]) => weakestState(ws.map((w) => stateOfSource(w.length.source)));
  const ext = byKind(['exterior']);
  const int = byKind(['interior']);
  const part = byKind(['partition']);
  const glass = byKind(['glass']);
  const masonryWalls = byKind(['exterior', 'interior']);
  const masonryIds = new Set(masonryWalls.map((w) => w.id));
  const glassIds = new Set(glass.map((w) => w.id));
  const openArea = (ids: Set<string>) =>
    plan.openings
      .filter((o) => ids.has(o.wall_id))
      .reduce((s, o) => s + o.width_mm * o.height_mm, 0);
  const heightState = stateOfSource(height.provenance.source);
  const withHeight = (st: MeasurementState | null) =>
    weakestState([st, heightState].filter(Boolean) as MeasurementState[]);
  const faces = wallFaces(scene, an, levelId);
  let faceLen = 0;
  for (const f of faces.faces) {
    if (!masonryIds.has(f.wall_id)) continue;
    faceLen += lengthOnLine(f.polygon, f.left[0], f.left[1]);
    faceLen += lengthOnLine(f.polygon, f.right[0], f.right[1]);
  }
  const carpet = reraCarpetArea(scene, an, levelId);
  const built = builtUpArea(scene, an, levelId);
  const foot = planFootprint(scene, an, levelId);
  const areaLine = (
    id: string,
    item: string,
    res: { value_mm2: number | null; reason: string | null; exact: boolean },
    formula: string,
    definition: string,
  ): PlanQuantity => ({
    id,
    item: res.exact || res.value_mm2 === null ? item : `${item} (approximate)`,
    quantity: res.value_mm2 === null ? 0 : m2(res.value_mm2),
    unit: 'm²',
    formula,
    depends_on_state: wallState,
    definition,
    unavailable: res.reason,
  });
  const lines: PlanQuantity[] = [
    areaLine(
      'carpet',
      'Carpet area (RERA Act 2016, section 2(k) method)',
      carpet,
      RERA_CARPET_FORMULA,
      `As defined in the Real Estate (Regulation and Development) Act, 2016, section 2(k). Source: ${RERA_CARPET_CITATION}.`,
    ),
    areaLine(
      'outline',
      'Plan footprint',
      foot,
      'Inside the outer faces of the outer walls',
      FOOTPRINT_DEFINITION,
    ),
    {
      id: 'ext_wall',
      item: 'External wall length (centre line)',
      quantity: mlen(len(ext)),
      unit: 'm',
      formula: `${ext.length} walls`,
      depends_on_state: stateOf(ext),
      definition: null,
      unavailable: null,
    },
    {
      id: 'int_wall',
      item: 'Internal wall length (centre line)',
      quantity: mlen(len(int)),
      unit: 'm',
      formula: `${int.length} walls`,
      depends_on_state: stateOf(int),
      definition: null,
      unavailable: null,
    },
    {
      id: 'masonry',
      item: 'Wall face area for masonry, net of openings (one face)',
      quantity: m2(len(masonryWalls) * H - openArea(masonryIds)),
      unit: 'm²',
      formula: `(external + internal length) × ${H} mm − openings`,
      depends_on_state: withHeight(wallState),
      definition: null,
      unavailable: null,
    },
    {
      id: 'doors',
      item: 'Doors',
      quantity: plan.openings.filter((o) => o.kind === 'door').length,
      unit: 'nos',
      formula: 'Count',
      depends_on_state: null,
      definition: null,
      unavailable: null,
    },
    {
      id: 'windows',
      item: 'Windows and ventilators',
      quantity: plan.openings.filter((o) => o.kind === 'window').length,
      unit: 'nos',
      formula: 'Count',
      depends_on_state: null,
      definition: null,
      unavailable: null,
    },
    areaLine(
      'built_up',
      'Built-up area',
      built,
      'Every closed room, balconies included, plus the area under its walls',
      BUILT_UP_DEFINITION,
    ),
    {
      id: 'partition_wall',
      item: 'Partition wall length (centre line)',
      quantity: mlen(len(part)),
      unit: 'm',
      formula: `${part.length} walls`,
      depends_on_state: stateOf(part),
      definition: null,
      unavailable: null,
    },
    {
      id: 'glass_wall',
      item: 'Glass wall length (centre line)',
      quantity: mlen(len(glass)),
      unit: 'm',
      formula: `${glass.length} walls`,
      depends_on_state: stateOf(glass),
      definition: null,
      unavailable: null,
    },
    {
      id: 'masonry_both',
      item: 'Wall face area for masonry, net of openings (both faces)',
      quantity: m2(faceLen * H - 2 * openArea(masonryIds)),
      unit: 'm²',
      formula: `Both face lengths of external and internal walls, as drawn with their corners, × ${H} mm − openings on each face`,
      depends_on_state: withHeight(wallState),
      definition: null,
      unavailable: null,
    },
    {
      id: 'glass_area',
      item: 'Glass wall area, net of openings (one face)',
      quantity: m2(len(glass) * H - openArea(glassIds)),
      unit: 'm²',
      formula: `Glass wall length × ${H} mm − openings`,
      depends_on_state: withHeight(stateOf(glass)),
      definition: null,
      unavailable: null,
    },
  ];
  // DS-015: stair lines for the stairs that start on this level (counts and footprint, no rates).
  const stairs = stairsStartingOn(scene, planLevel(scene, levelId).id);
  if (stairs.length) {
    const geoms = stairs.map((st) => stairGeometry(st, scene.levels));
    const stairState = weakestState(stairs.map((st) => stateOfSource(st.width.provenance.source)));
    lines.push(
      {
        id: 'stair_flights',
        item: 'Stair flights',
        quantity: geoms.reduce((n, g) => n + g.flights.length, 0),
        unit: 'nos',
        formula: `${stairs.length} stair${stairs.length === 1 ? '' : 's'} going up from this floor`,
        depends_on_state: null,
        definition: null,
        unavailable: null,
      },
      {
        id: 'stair_risers',
        item: 'Stair risers',
        quantity: stairs.reduce((n, st) => n + st.risers, 0),
        unit: 'nos',
        formula: 'Count',
        depends_on_state: null,
        definition: null,
        unavailable: null,
      },
      {
        id: 'stair_area',
        item: 'Stair footprint',
        quantity: m2(geoms.reduce((n, g) => n + g.footprint_area_mm2, 0)),
        unit: 'm²',
        formula: 'Flights and landings on plan',
        depends_on_state: stairState,
        definition: 'The area the stair covers on plan, landings included',
        unavailable: null,
      },
    );
  }
  for (const r of rooms) {
    // DS-014: exact when the room is closed, its outline was built and no wall is an AI estimate.
    const estimated = (an.faces[r.face!]?.ring_walls ?? []).some(
      (id) => an.walls.get(id)?.wall.length.source === 'ai_estimate',
    );
    const approximate = !r.area_exact || estimated;
    lines.push({
      id: `floor_${r.room.id}`,
      item: `${r.room.name}: floor${approximate ? ' (approximate)' : ''}`,
      quantity: m2(r.net_area_mm2),
      unit: 'm²',
      formula:
        r.void_area_mm2 > 0
          ? 'Inside the wall faces, less columns, free wall pieces and floor openings'
          : r.column_area_mm2 > 0 || r.stub_area_mm2 > 0
            ? 'Inside the wall faces, less columns and free wall pieces'
            : 'Inside the wall faces',
      depends_on_state: wallState,
      definition: 'Floor area inside the walls',
      unavailable: null,
    });
  }
  return lines;
}

/**
 * DS-015 (sub-task 11): the whole home's quantities, each level's lines added up by id in level
 * order (lowest first). Room floor lines keep one line per room, named with its floor. A line a
 * floor cannot give (no closed outer wall) is still summed over the floors that can, and says
 * which floors are missing.
 */
export function planQuantitiesWholeHome(scene: PlanScene): PlanQuantity[] {
  const levels = levelsByElevation(scene);
  const multi = levels.length > 1;
  const out: PlanQuantity[] = [];
  const byId = new Map<string, { line: PlanQuantity; floors: number; missing: string[] }>();
  for (const level of levels) {
    for (const line of planQuantities(scene, undefined, level.id)) {
      const room = line.id.startsWith('floor_');
      const item = room && multi ? `${level.name}, ${line.item}` : line.item;
      const got = byId.get(line.id);
      if (!got) {
        const copy = { ...line, item };
        byId.set(line.id, {
          line: copy,
          floors: 1,
          missing: line.unavailable ? [level.name] : [],
        });
        out.push(copy);
        continue;
      }
      got.floors += 1;
      got.line.quantity = Math.round((got.line.quantity + line.quantity) * 100) / 100;
      got.line.depends_on_state = weakestState(
        [got.line.depends_on_state, line.depends_on_state].filter(Boolean) as MeasurementState[],
      );
      if (line.unavailable) got.missing.push(level.name);
    }
  }
  for (const { line, floors, missing } of byId.values()) {
    if (floors > 1) line.formula = `Sum over ${floors} floors: ${line.formula}`;
    if (missing.length && multi)
      line.unavailable =
        missing.length === floors ? line.unavailable : `Not counted on: ${missing.join(', ')}`;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Drawing data shared by SVG and the web canvas (DS-014: from the wall faces).

export interface WallBand {
  wall_id: string;
  /** DS-014: the wall's type, for the drawing style (`WALL_TYPES`). */
  kind: WallKind;
  /** Solid wall pieces between openings, as polygons with their joins resolved (DS-014; PS-1
   * drew quadrilaterals stretched at the ends). */
  pieces: Point[][];
}

/** A wall as solid pieces with gaps at its openings (the plan cut at sill level), from the faces. */
export function wallBands(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): WallBand[] {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  const faces = wallFaces(scene, an, levelId);
  const byWall = new Map<string, WallFace[]>();
  for (const f of faces.faces) byWall.set(f.wall_id, [...(byWall.get(f.wall_id) ?? []), f]);
  return plan.walls.map((w) => ({
    wall_id: w.id,
    kind: w.kind,
    pieces: (byWall.get(w.id) ?? []).sort((a, b) => a.t0 - b.t0).flatMap((f) => f.solids),
  }));
}

/** PS-1's bands (each end stretched by half the thickness), kept for the DXF writer only: DXF
 * keeps its PS-1 behaviour until the shared writer (DS-062). */
function squareWallBands(scene: PlanScene, an: PlanAnalysis, levelId?: string | null): Point[][][] {
  const plan = levelView(scene, levelId);
  return plan.walls.map((w) => {
    const g = an.walls.get(w.id);
    if (!g) return [];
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
    return spans.map(([a, b]) => {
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
  // DS-014: face polygons with their joins; glass walls as a thin double line; columns with the
  // wall fill, so a column in a wall reads as one with it.
  const pts = (poly: Point[]) =>
    poly.map((p) => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`).join(' ');
  for (const band of wallBands(scene, an, options.levelId)) {
    const t = WALL_TYPES[band.kind];
    for (const piece of band.pieces)
      parts.push(
        t.line === 'outline'
          ? `<polygon class="wall-face wall-${band.kind}" points="${pts(piece)}" fill="${t.fill}" fill-opacity="0.35" stroke="${t.stroke}" stroke-width="12"/>`
          : `<polygon class="wall-face wall-${band.kind}" points="${pts(piece)}" fill="${t.fill}"/>`,
      );
  }
  for (const c of plan.columns)
    parts.push(
      `<polygon class="column" points="${pts(columnPolygon(c))}" fill="${WALL_TYPES.exterior.fill}"/>`,
    );
  // DS-015: floor openings and stairs on this level (none on a single-level PS-1 plan).
  parts.push(...stairAndVoidSvg(scene, planLevel(scene, options.levelId).id));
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
      `<text x="${b.minX + 300}" y="${y + 300}" font-size="320" fill="#1E1D1A">${esc(scene.levels.length > 1 ? `${plan.name}: ${planLevel(scene, options.levelId).name}` : plan.name)}</text>`,
    );
    const facing = plan.facing ? `Entrance faces ${plan.facing}` : 'Orientation not given';
    parts.push(
      `<text x="${b.minX + 300}" y="${y + 700}" font-size="200" fill="#5C5A54">${esc(`${facing}. Status: ${options.status ?? 'not checked'}. Lengths in mm. Concept drawing: not for construction until professionally reviewed and site verified. Made in Tatva Plan Studio.`)}</text>`,
    );
  }
  parts.push('</svg>');
  return parts.join('');
}

/**
 * DS-015: the plan symbols for one level, in the house drawing style: a floor opening as a dashed
 * outline with a cross; a stair going up from this level with its treads, walking line, arrow and
 * a cut line across the first flight ("UP"); a stair arriving from below drawn dashed ("DN").
 */
export function stairAndVoidSvg(scene: PlanScene, levelId: string): string[] {
  if (!scene.stairs.length && !scene.voids.length) return [];
  const out: string[] = [];
  const f = (v: number) => Math.round(v * 10) / 10;
  const pts = (poly: Point[]) => poly.map((p) => `${f(p.x)},${f(p.y)}`).join(' ');
  for (const v of levelVoids(scene, levelId)) {
    const poly = v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm }));
    out.push(
      `<polygon class="void" points="${pts(poly)}" fill="none" stroke="#5C5A54" stroke-width="15" stroke-dasharray="80 60"/>`,
    );
    if (poly.length >= 4)
      out.push(
        `<line class="void" x1="${f(poly[0]!.x)}" y1="${f(poly[0]!.y)}" x2="${f(poly[2]!.x)}" y2="${f(poly[2]!.y)}" stroke="#5C5A54" stroke-width="10"/>`,
      );
  }
  for (const s of scene.stairs) {
    if (s.kind === 'spiral') continue;
    const up = s.from_level_id === levelId;
    const down = s.to_level_id === levelId;
    if (!up && !down) continue;
    const g = stairGeometry(s, scene.levels);
    const dash = up ? '' : ' stroke-dasharray="60 40"';
    out.push(
      `<polygon class="stair" points="${pts(g.footprint)}" fill="#FCFAF7" stroke="#1E1D1A" stroke-width="20"${dash}/>`,
    );
    for (const fl of g.flights)
      for (const [a, b] of fl.riser_lines)
        out.push(
          `<line class="stair-riser" x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="#5C5A54" stroke-width="10"${dash}/>`,
        );
    if (up) {
      out.push(
        `<polyline class="stair-walk" points="${pts(g.walking_line)}" fill="none" stroke="#1E1D1A" stroke-width="12"/>`,
      );
      const a = g.arrow;
      out.push(
        `<polygon class="stair-arrow" points="${pts([a.tip, a.left, a.right])}" fill="#1E1D1A"/>`,
      );
      out.push(
        `<line class="stair-cut" x1="${f(g.cut[0].x)}" y1="${f(g.cut[0].y)}" x2="${f(g.cut[1].x)}" y2="${f(g.cut[1].y)}" stroke="#1E1D1A" stroke-width="20"/>`,
      );
    }
    const label = g.walking_line[0]!;
    out.push(
      `<text class="stair-label" x="${f(label.x)}" y="${f(label.y)}" font-size="180" text-anchor="middle" fill="#1E1D1A">${up ? 'UP' : 'DN'}</text>`,
    );
  }
  return out;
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
  for (const band of squareWallBands(scene, an, levelId))
    for (const piece of band) poly('WALLS', piece);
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
// 3D. DS-014: `wallSolids` extrudes the face polygons (openings cut, sills, lintels and glass as
// before); `wallBoxes` keeps PS-1's boxes for callers that still read boxes.

export interface WallSolid {
  wall_id: string;
  /** The wall's type: its 3D material (`WALL_TYPES[kind].material`). */
  wall_kind: WallKind;
  /** `glass` is a window pane; a glass wall's own solid is `wall` with `wall_kind` glass. */
  kind: 'wall' | 'sill' | 'lintel' | 'glass';
  /** Plan outline (mm), extruded from z0 to z1 (floor is 0). */
  polygon: Point[];
  z0: number;
  z1: number;
}

/** Window glass thickness in 3D (PS-1's 20 mm, a drawing value). */
const PANE_MM = 20;

export function wallSolids(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): WallSolid[] {
  const plan = levelView(scene, levelId);
  const an = analysis ?? analysePlan(scene, levelId);
  const H = levelWallHeight(scene, levelId).value_mm;
  const faces = wallFaces(scene, an, levelId);
  const openings = new Map(plan.openings.map((o) => [o.id, o]));
  const out: WallSolid[] = [];
  const push = (s: WallSolid) => {
    if (s.z1 - s.z0 < 1 || s.polygon.length < 3) return;
    out.push(s);
  };
  for (const f of [...faces.faces].sort(
    (a, b) => compareWall(a.wall_id, b.wall_id) || a.t0 - b.t0,
  )) {
    for (const polygon of f.solids)
      push({ wall_id: f.wall_id, wall_kind: f.kind, kind: 'wall', polygon, z0: 0, z1: H });
    const g = an.walls.get(f.wall_id)!;
    for (const gap of f.gaps) {
      const o = openings.get(gap.opening_id);
      if (!o) continue;
      const head = Math.min(H, o.sill_mm + o.height_mm);
      const base = { wall_id: f.wall_id, wall_kind: f.kind, polygon: gap.polygon };
      push({ ...base, kind: 'sill', z0: 0, z1: o.sill_mm });
      push({ ...base, kind: 'lintel', z0: head, z1: H });
      if (o.kind === 'window' && gap.t1 - gap.t0 >= 1) {
        const p = pointAt(g, gap.t0);
        const q = pointAt(g, gap.t1);
        const nx = (-g.dir.y * PANE_MM) / 2;
        const ny = (g.dir.x * PANE_MM) / 2;
        push({
          ...base,
          kind: 'glass',
          polygon: [
            { x: p.x - nx, y: p.y - ny },
            { x: q.x - nx, y: q.y - ny },
            { x: q.x + nx, y: q.y + ny },
            { x: p.x + nx, y: p.y + ny },
          ],
          z0: o.sill_mm,
          z1: head,
        });
      }
    }
  }
  return out;
}

const compareWall = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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

/** PS-1's 3D boxes (each wall stretched by half its thickness at its ends). Kept unchanged for
 * callers that read boxes (the golden outputs); the 3D view uses `wallSolids` since DS-014. */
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
