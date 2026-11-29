import {
  PLAN_PRECISION_SENTENCE,
  type PlanSceneAny,
  type PlanLevel,
  type PlanScene,
} from '@tatva/contracts';
import { furnitureBlocks } from '../dxf/furniture';
import { type DxfLayerName, standardLayers } from '../dxf/layers';
import { dimension, dxfDocument, type DxfWriter } from '../dxf/writer';
import type { Point } from '../geometry';
import { pointInPolygon } from '../geometry';
import { analysePlan, interiorPoint, type PlanAnalysis, pointAt, type WallGeom } from './analyse';
import { columnPolygon } from './columns';
import { dimensionGeom, noteLeaderEnd, roomSizeLines } from './dimensions';
import { levelsByElevation } from './levels';
import { DEFAULT_LEVEL_ID, DEFAULT_LEVEL_NAME, levelView, planLevel, stateOfSource } from './model';
import { planBounds, wallBands, type Bounds } from './outputs';
import { stairGeometry } from './stairs';
import { upgradePlan } from './upgrade';
import { runningDimensionLines } from './view3d-extras';
import { PLAN_RULES_VERSION } from './validate';
import { levelVoids } from './voids';

/**
 * Plan Studio DXF (DS-062; PS-1's `planDxf` moved here from `outputs.ts`). Written through the
 * shared writer in `../dxf/writer.ts` with the layer standard in `../dxf/layers.ts`, the same as
 * the room designer's `../export-dxf.ts`: R12 (AC1009), millimetres stated in a NOTES text (no
 * `$INSUNITS`, D-DS-211), numbers with at most three decimals.
 *
 * One file per level (D-DS-213): each holds that level's walls (the DS-014 wall faces), openings,
 * columns, rooms with name and area, stairs and floor openings, furniture blocks, dimensions
 * (exterior walls, rectangular rooms' width and depth, and the member's own DS-029 dimension
 * lines) and notes. Every level uses the same frame, so the files stack when overlaid.
 *
 * Axis (D-DS-212): the plan's y runs down the sheet, DXF's runs up, so every point is flipped
 * about the whole plan's largest y (`toDxfPoint`), as TB-10 flips about the room depth; x is kept.
 */

/** The plan layers, in the standard's order: every layer except SERVICES (plans have none). */
export const PLAN_DXF_LAYERS: readonly DxfLayerName[] = [
  'WALLS',
  'OPENINGS',
  'STRUCTURE',
  'FURNITURE',
  'DIMS',
  'NOTES',
  'ROOMS',
  'STAIRS',
];

/** The disclaimer `planSvg` writes on its title line. */
export const PLAN_DXF_DISCLAIMER =
  'Concept drawing: not for construction until professionally reviewed and site verified.';

/** Drawing values in millimetres (conventions, not engineering values). */
const ROOM_NAME_MM = 200;
const ROOM_AREA_MM = 150;
const NOTE_TEXT_MM = 150;
const FURNITURE_TEXT_MM = 100;
const SIDE_MARGIN_MM = 1_500;
const EXTERIOR_DIM_GAP_MM = 600;
const NOTE_SIZE_MM = { small: 150, medium: 250, large: 350 } as const;

export interface PlanDxfOptions {
  /** The status step label the caller shows (`STEP_LABEL[status]`); the engine never works out
   * status itself here. Written in the notes. */
  status?: string;
  /** G-23: also write the running dimensions (every wall's length, the overall width and depth)
   * on their own DIMENSIONS layer, as the G-22 "Wall lengths" switch draws them on screen. Off by
   * default, and the file is then byte for byte what it was before. */
  runningDims?: boolean;
}

export interface PlanDxfFile {
  level_id: string;
  level_name: string;
  /** A file-name part for this level (`ground-floor`), unique within the plan. */
  filename_suffix: string;
  dxf: string;
  /** Walls on this level that could not be drawn (a missing node; impossible after parsing). */
  skipped: number;
  /** True when the level has no walls: the file then holds only notes and any other parts. */
  empty: boolean;
}

/** Plan point to DXF point: y flipped about the bounds' largest y (D-DS-212). */
export function toDxfPoint(bounds: Pick<Bounds, 'maxY'>): (p: Point) => Point {
  return (p) => ({ x: p.x, y: bounds.maxY - p.y });
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const mm = (v: number) => `${Math.round(v)}`;

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'level'
  );
}

/** The level file-name parts, in the order given, made unique with the level's order number. */
function suffixes(levels: readonly PlanLevel[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const l of levels) {
    let s = slug(l.name);
    if (used.has(s)) s = `${s}-${l.order}`;
    let i = 2;
    while (used.has(s)) s = `${slug(l.name)}-${i++}`;
    used.add(s);
    out.set(l.id, s);
  }
  return out;
}

/** One DXF file per level, lowest first (D-DS-213). Never throws for a plan with no walls or no
 * levels: such a file holds the notes only. */
export function planDxfByLevel(input: PlanSceneAny, options: PlanDxfOptions = {}): PlanDxfFile[] {
  const scene = upgradePlan(input);
  if (!scene.levels.length) {
    return [
      {
        level_id: DEFAULT_LEVEL_ID,
        level_name: DEFAULT_LEVEL_NAME,
        filename_suffix: slug(DEFAULT_LEVEL_NAME),
        dxf: notesOnly(scene, DEFAULT_LEVEL_NAME, options),
        skipped: 0,
        empty: true,
      },
    ];
  }
  const levels = levelsByElevation(scene);
  const names = suffixes(levels);
  return levels.map((l) => ({
    ...levelFile(scene, l, options),
    filename_suffix: names.get(l.id)!,
  }));
}

/** The DXF for one level: `levelId`, or the lowest level (the ground floor of a single-level
 * plan). Accepts `plan-1` and `plan-2`. */
export function planDxf(
  input: PlanSceneAny,
  levelId?: string | null,
  options: PlanDxfOptions = {},
): string {
  const scene = upgradePlan(input);
  if (!scene.levels.length) return notesOnly(scene, DEFAULT_LEVEL_NAME, options);
  return levelFile(scene, planLevel(scene, levelId), options).dxf;
}

function notesOnly(scene: PlanScene, levelName: string, options: PlanDxfOptions): string {
  const bounds = planBounds(scene);
  return document(scene, bounds, levelName, options, null, () => undefined);
}

function levelFile(
  scene: PlanScene,
  level: PlanLevel,
  options: PlanDxfOptions,
): Omit<PlanDxfFile, 'filename_suffix'> {
  const bounds = planBounds(scene);
  const view = levelView(scene, level.id);
  const an = analysePlan(scene, level.id);
  const skipped = view.walls.filter((w) => !an.walls.has(w.id)).length;
  const P = toDxfPoint(bounds);
  const furniture = furnitureBlocks(
    scene.furniture
      .filter((f) => f.level_id === level.id)
      .map((f) => ({
        id: f.id,
        kind: f.item.ref || f.category,
        label: f.item.label,
        x_mm: f.x_mm,
        y_mm: f.y_mm,
        rotation_deg: f.rotation_deg,
        width_mm: f.size.width_mm,
        depth_mm: f.size.depth_mm,
      })),
    P,
    FURNITURE_TEXT_MM,
  );
  const dxf = document(scene, bounds, level.name, options, furniture.blocks, (w) => {
    levelEntities(w, scene, view, level, an, P);
    if (options.runningDims) runningDimensionEntities(w, an, P);
    furniture.draw(w);
  });
  return {
    level_id: level.id,
    level_name: level.name,
    dxf,
    skipped,
    empty: view.walls.length === 0,
  };
}

function document(
  scene: PlanScene,
  bounds: Bounds,
  levelName: string,
  options: PlanDxfOptions,
  blocks: ReturnType<typeof furnitureBlocks>['blocks'] | null,
  draw: (w: DxfWriter) => void,
): string {
  const P = toDxfPoint(bounds);
  const notes = [
    `Units: millimetres. Tatva Plan Studio, rules ${PLAN_RULES_VERSION}. Sizes marked est. are estimates.`,
    `${scene.name}: ${levelName}`,
    `Status: ${options.status ?? 'not given'}`,
    PLAN_DXF_DISCLAIMER,
    // G-23: the precision sentence in the title block notes.
    PLAN_PRECISION_SENTENCE,
  ];
  const height = bounds.maxY - bounds.minY;
  const notesTop = -SIDE_MARGIN_MM;
  return dxfDocument({
    extents: {
      min: {
        x: bounds.minX - SIDE_MARGIN_MM,
        y: notesTop - notes.length * 2 * NOTE_TEXT_MM - 500,
      },
      max: { x: bounds.maxX + SIDE_MARGIN_MM, y: height + SIDE_MARGIN_MM },
    },
    layers: standardLayers(
      options.runningDims ? [...PLAN_DXF_LAYERS, 'DIMENSIONS'] : PLAN_DXF_LAYERS,
    ),
    blocks: blocks ?? undefined,
    entities: (w) => {
      draw(w);
      notes.forEach((t, i) =>
        w.text(
          'NOTES',
          { x: P({ x: bounds.minX, y: 0 }).x, y: notesTop - i * 2 * NOTE_TEXT_MM },
          t,
          NOTE_TEXT_MM,
          0,
          false,
        ),
      );
    },
  });
}

/** True when the length's provenance maps to the estimated state (D-DS-214). */
const estimated = (source: Parameters<typeof stateOfSource>[0]) =>
  stateOfSource(source) === 'estimated';

function levelEntities(
  w: DxfWriter,
  scene: PlanScene,
  view: PlanScene,
  level: PlanLevel,
  an: PlanAnalysis,
  P: (p: Point) => Point,
) {
  const poly = (pts: Point[]) => pts.map(P);

  // WALLS: the DS-014 wall faces with their joins, cut at openings (D-DS-217).
  const bands = [...wallBands(scene, an, level.id)].sort((a, b) =>
    a.wall_id < b.wall_id ? -1 : a.wall_id > b.wall_id ? 1 : 0,
  );
  for (const band of bands) for (const piece of band.pieces) w.polygon('WALLS', poly(piece));

  // OPENINGS: the opening across its wall on the centre line; a swinging door's leaf.
  for (const o of [...an.openings].sort((a, b) => byId(a.opening, b.opening))) {
    if (!o.wall) continue;
    const g = o.wall;
    const a = pointAt(g, o.opening.offset_mm - o.opening.width_mm / 2);
    const c = pointAt(g, o.opening.offset_mm + o.opening.width_mm / 2);
    w.line('OPENINGS', P(a), P(c));
    if (o.opening.kind === 'door' && (o.opening.swing === 'left' || o.opening.swing === 'right')) {
      const s = o.opening.side;
      const hinge = o.opening.swing === 'left' ? a : c;
      const tip = {
        x: hinge.x - g.dir.y * s * o.opening.width_mm,
        y: hinge.y + g.dir.x * s * o.opening.width_mm,
      };
      w.line('OPENINGS', P(hinge), P(tip));
    }
  }

  // STRUCTURE: columns (drawn, never sized: D-DS-110).
  for (const c of [...view.columns].sort(byId)) w.polygon('STRUCTURE', poly(columnPolygon(c)));

  // ROOMS: the floor outline inside the wall faces (the centre-line outline when that could not
  // be built), with the name and the area.
  for (const r of [...an.rooms].sort((a, b) => byId(a.room, b.room))) {
    if (!r.polygon) continue;
    const outline = r.inner_polygon.length >= 3 ? r.inner_polygon : r.polygon;
    w.polygon('ROOMS', poly(outline));
    const p = P(interiorPoint(r.polygon));
    w.text('ROOMS', { x: p.x, y: p.y + ROOM_NAME_MM }, r.room.name, ROOM_NAME_MM);
    w.text(
      'ROOMS',
      { x: p.x, y: p.y - ROOM_AREA_MM },
      `${(r.net_area_mm2 / 1_000_000).toFixed(1)} m2`,
      ROOM_AREA_MM,
    );
  }

  // STAIRS: floor openings dashed with a cross; stairs going up drawn solid with their walking
  // line, arrow, cut line and "UP"; stairs arriving from below dashed with "DN".
  for (const v of [...levelVoids(scene, level.id)].sort(byId)) {
    const outline = v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm }));
    w.polygon('STAIRS', poly(outline), 'DASHED');
    if (outline.length >= 4) w.line('STAIRS', P(outline[0]!), P(outline[2]!), 'DASHED');
  }
  for (const s of [...scene.stairs].sort(byId)) {
    if (s.kind === 'spiral') continue;
    const up = s.from_level_id === level.id;
    const down = s.to_level_id === level.id;
    if (!up && !down) continue;
    const g = stairGeometry(s, scene.levels);
    const lt = up ? undefined : 'DASHED';
    w.polygon('STAIRS', poly(g.footprint), lt);
    for (const fl of g.flights)
      for (const [a, b] of fl.riser_lines) w.line('STAIRS', P(a), P(b), lt);
    if (up) {
      w.polyline('STAIRS', poly(g.walking_line));
      w.polygon('STAIRS', poly([g.arrow.tip, g.arrow.left, g.arrow.right]));
      w.line('STAIRS', P(g.cut[0]), P(g.cut[1]));
    }
    w.text('STAIRS', P(g.walking_line[0]!), up ? 'UP' : 'DN', ROOM_AREA_MM);
  }

  // DIMS: exterior walls along their direction, outside the building; rectangular rooms' inside
  // width and depth; the member's own dimension lines (DS-029).
  exteriorDimensions(w, view, an, P);
  for (const r of [...an.rooms].sort((a, b) => byId(a.room, b.room))) {
    const lines = roomSizeLines(an, r.room.id);
    if (!lines.length || lines[0]!.overall) continue;
    const ring = r.face === null ? [] : (an.faces[r.face]?.ring_walls ?? []);
    const est = ring.some((id) => {
      const g = an.walls.get(id);
      return g ? estimated(g.wall.length.source) : false;
    });
    for (const l of lines) dimension(w, P(l.a), P(l.b), `${mm(l.value_mm)}${est ? ' est.' : ''}`);
  }
  for (const d of [...scene.dimensions].filter((x) => x.level_id === level.id).sort(byId)) {
    const g = dimensionGeom(view, d);
    if (!g || g.value_mm <= 0) continue;
    // A stored dimension is a measurement only when both ends sit on wall corners whose walls are
    // all measured; otherwise its number is marked " est." (D-DS-214).
    const nodeIds = [d.a, d.b].map((x) => (x.type === 'node' ? x.node_id : null));
    const measured =
      nodeIds.every((id) => id !== null) &&
      [...an.walls.values()]
        .filter((wg) => nodeIds.includes(wg.wall.a) || nodeIds.includes(wg.wall.b))
        .every((wg) => !estimated(wg.wall.length.source));
    w.line('DIMS', P(g.a), P(g.la));
    w.line('DIMS', P(g.b), P(g.lb));
    dimension(w, P(g.la), P(g.lb), `${mm(g.value_mm)}${measured ? '' : ' est.'}`);
  }

  // NOTES: the member's notes on this level, with leaders.
  for (const n of [...scene.annotations].filter((x) => x.level_id === level.id).sort(byId)) {
    const at = P({ x: n.at.x_mm, y: n.at.y_mm });
    const end = noteLeaderEnd(view, n);
    if (end) w.line('NOTES', at, P(end));
    w.text('NOTES', at, n.text, NOTE_SIZE_MM[n.size], (360 - n.rotation_deg) % 360);
  }
}

/** G-23: the running dimensions on DIMENSIONS, placed in plan coordinates before the y flip so each
 * line keeps its side of the wall; an estimated wall's length reads " est." (D-DS-214). */
function runningDimensionEntities(w: DxfWriter, an: PlanAnalysis, P: (p: Point) => Point) {
  for (const d of runningDimensionLines(an)) {
    const g = d.wall_id ? an.walls.get(d.wall_id) : undefined;
    const est =
      d.kind === 'wall' ? (g ? estimated(g.wall.length.source) : false) : anyEstimated(an);
    dimension(
      w,
      P(d.la),
      P(d.lb),
      `${mm(d.value_mm)}${est ? ' est.' : ''}`,
      undefined,
      'DIMENSIONS',
    );
  }
}

const anyEstimated = (an: PlanAnalysis) =>
  [...an.walls.values()].some((g) => estimated(g.wall.length.source));

/** Exterior walls: walls of kind `exterior` and walls on an outer outline, each dimensioned along
 * its own direction (angled walls too), on the side away from the building (D-DS-214). */
function exteriorDimensions(
  w: DxfWriter,
  view: PlanScene,
  an: PlanAnalysis,
  P: (p: Point) => Point,
) {
  const onOutline = new Set(an.outlines.flatMap((o) => o.ring_walls));
  const walls = [...an.walls.values()]
    .filter((g) => g.wall.kind === 'exterior' || onOutline.has(g.wall.id))
    .sort((a, b) => byId(a.wall, b.wall));
  const xs = view.nodes.map((n) => n.x_mm);
  const ys = view.nodes.map((n) => n.y_mm);
  const centre = xs.length
    ? {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2,
      }
    : { x: 0, y: 0 };
  for (const g of walls) {
    if (g.length_mm <= 0) continue;
    const off = g.wall.thickness_mm / 2 + EXTERIOR_DIM_GAP_MM;
    const n = outwardNormal(g, an, centre);
    const shift = (p: Point) => ({ x: p.x + n.x * off, y: p.y + n.y * off });
    const text = `${mm(g.length_mm)}${estimated(g.wall.length.source) ? ' est.' : ''}`;
    dimension(w, P(shift(g.a)), P(shift(g.b)), text);
  }
}

/** The wall's normal pointing out of the building: away from the inside of the outer outline it
 * lies on, or away from the level's centre when it lies on none. */
function outwardNormal(g: WallGeom, an: PlanAnalysis, centre: Point): Point {
  const n = { x: -g.dir.y, y: g.dir.x };
  const mid = pointAt(g, g.length_mm / 2);
  const probe = {
    x: mid.x + n.x * (g.wall.thickness_mm / 2 + 50),
    y: mid.y + n.y * (g.wall.thickness_mm / 2 + 50),
  };
  const outline = an.outlines.find((o) => o.ring_walls.includes(g.wall.id));
  if (outline) return pointInPolygon(probe, outline.polygon) ? { x: -n.x, y: -n.y } : n;
  const towards = (centre.x - mid.x) * n.x + (centre.y - mid.y) * n.y;
  return towards > 0 ? { x: -n.x, y: -n.y } : n;
}
