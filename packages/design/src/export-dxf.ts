import type { DesignSceneAny, DesignSceneV2, Measurement, RoomCorner } from '@tatva/contracts';
import { footprint, type Point, type Polygon } from './geometry';
import {
  beamRect,
  beamsOf,
  columnRect,
  columnsOf,
  notchRects,
  rectPolygon,
  roomOutline,
  upgradeScene,
} from './outline';
import { furnitureBlocks } from './dxf/furniture';
import { standardLayers } from './dxf/layers';
import {
  DEFAULT_DXF_VERSION,
  dimension,
  dxfDocument,
  type DxfVersion,
  type DxfWriter,
} from './dxf/writer';
import { RULES_VERSION } from './rules';
import { ENGINE } from './validate';

/**
 * Plan drawing export (TB-10, D-TB-90): ASCII DXF, R2000 (AC1015, `$INSUNITS` 4) by default or
 * R12 (AC1009) with `version: 'R12'` (W1.05), written here in TypeScript, so no
 * new runtime (the ezdxf named in 27/15 is Python, and the worker is Node). Millimetres. Only LINE
 * and TEXT entities, on seven layers, so the file opens in free viewers such as LibreCAD and QCAD.
 * DS-062: written through the shared writer in `./dxf/writer.ts` with the layer standard in
 * `./dxf/layers.ts`; the R12 bytes are frozen by `./dxf/room-golden.test.ts`. The option
 * `{ furniture: 'blocks' }` writes furniture as BLOCK and INSERT entities instead of lines.
 * Every size in the file comes from the scene; a size whose measurement is estimated is written
 * with " est.". The output is a pure function of the scene: no timestamps, no handles, no random
 * ids, so the same scene always gives the same bytes.
 *
 * Coordinates: the plan has its origin at the north-west inner corner with y running south, while
 * DXF has y running up. Every plan point (x, y) is written as (x, D - y), D being the room depth, so
 * north stays at the top of the drawing and the south-west inner corner sits at the DXF origin.
 */

export const DXF_LAYERS = [
  { name: 'WALLS', color: 7 },
  { name: 'OPENINGS', color: 4 },
  { name: 'STRUCTURE', color: 8 },
  { name: 'SERVICES', color: 1 },
  { name: 'FURNITURE', color: 3 },
  { name: 'DIMS', color: 2 },
  { name: 'NOTES', color: 7 },
] as const;
export type DxfLayer = (typeof DXF_LAYERS)[number]['name'];

/** Text heights and offsets in millimetres: drawing conventions only, not engineering values. */
const TEXT_MM = 100;
const NOTE_TEXT_MM = 150;
const DIM_OFFSET_MM = 300;
const OUTER_DIM_OFFSET_MM = 700;
const JAMB_MM = 120;
const SERVICE_MARK_MM = 75;

const isEstimated = (m: Measurement) => m.state === 'estimated';
/** The size as text, with " est." when any measurement it depends on is estimated. */
export function sizeText(valueMm: number, depends: readonly Measurement[]): string {
  return `${Math.round(valueMm)}${depends.some(isEstimated) ? ' est.' : ''}`;
}

/** Every measurement in the scene (room, openings, notches, structure, services). */
export function sceneMeasurements(input: DesignSceneAny): Measurement[] {
  const scene = upgradeScene(input);
  const { room } = scene;
  return [
    room.width,
    room.depth,
    room.ceiling_height,
    ...room.openings.map((o) => o.width),
    ...room.notches.flatMap((n) => [n.width, n.depth]),
    ...scene.structure.flatMap((e) => (e.kind === 'column' ? [e.width, e.depth] : [e.depth_below])),
    ...scene.services.map((s) => s.position),
  ];
}

/** How many measurements in the scene are estimated (what the export marks " est."). */
export function estimatedMeasurementCount(scene: DesignSceneAny): number {
  return sceneMeasurements(scene).filter(isEstimated).length;
}

const CORNERS_OF_WALL: Record<'north' | 'south' | 'east' | 'west', [RoomCorner, RoomCorner]> = {
  north: ['nw', 'ne'],
  south: ['sw', 'se'],
  west: ['nw', 'sw'],
  east: ['ne', 'se'],
};

interface OutlineSegment {
  a: Point;
  b: Point;
  length_mm: number;
  /** The measurements its length is computed from. */
  depends: Measurement[];
}

/** The outline edges with the measurements each length comes from: an outer edge from the room
 * width or depth less the notches at its ends, an inner (notch) edge from that notch's size. */
export function outlineSegments(input: DesignSceneAny): OutlineSegment[] {
  const scene: DesignSceneV2 = upgradeScene(input);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const outline = roomOutline(scene);
  const notches = notchRects(scene);
  return outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const horizontal = a.y === b.y;
    const length_mm = Math.abs(horizontal ? b.x - a.x : b.y - a.y);
    const wall = horizontal
      ? a.y === 0
        ? 'north'
        : a.y === D
          ? 'south'
          : null
      : a.x === 0
        ? 'west'
        : a.x === W
          ? 'east'
          : null;
    let depends: Measurement[];
    if (wall) {
      const ends = CORNERS_OF_WALL[wall];
      const cut = notches.filter((n) => ends.includes(n.notch.corner)).map((n) => n.notch);
      depends = horizontal
        ? [scene.room.width, ...cut.map((n) => n.width)]
        : [scene.room.depth, ...cut.map((n) => n.depth)];
    } else {
      const on = notches.find(({ rect: r }) =>
        horizontal
          ? (a.y === r.minY || a.y === r.maxY) &&
            Math.min(a.x, b.x) >= r.minX &&
            Math.max(a.x, b.x) <= r.maxX
          : (a.x === r.minX || a.x === r.maxX) &&
            Math.min(a.y, b.y) >= r.minY &&
            Math.max(a.y, b.y) <= r.maxY,
      );
      depends = on ? [horizontal ? on.notch.width : on.notch.depth] : [];
    }
    return { a, b, length_mm, depends };
  });
}

export interface SceneToDxfOptions {
  /** `lines` (the default, TB-10's bytes): each object's footprint as four lines. `blocks`: one
   * BLOCK per kind and footprint and one INSERT per object (DS-062, D-DS-215). */
  furniture?: 'lines' | 'blocks';
  /** W1.05: `R2000` (the default: `$INSUNITS` millimetres) or `R12`, TB-10's bytes. */
  version?: DxfVersion;
}

/** The plan as a DXF drawing in millimetres (D-TB-90): R2000 with `$INSUNITS` 4 by default,
 * R12 (TB-10's bytes) when asked (W1.05). v1 scenes are upgraded first. */
export function sceneToDxf(input: DesignSceneAny, options: SceneToDxfOptions = {}): string {
  const scene = upgradeScene(input);
  const { room } = scene;
  const W = room.width.value_mm;
  const D = room.depth.value_mm;
  // Plan y runs south, DXF y runs up: flip about the room depth (see the file comment).
  const P = (pt: Point): Point => ({ x: pt.x, y: D - pt.y });
  const poly = (pl: Polygon): Polygon => pl.map(P);
  const furniture =
    options.furniture === 'blocks'
      ? furnitureBlocks(
          scene.objects.map((o) => ({
            id: o.id,
            kind: o.catalog_id || o.category,
            label: o.label,
            x_mm: o.x_mm,
            y_mm: o.y_mm,
            rotation_deg: o.rotation_deg,
            width_mm: o.width_mm,
            depth_mm: o.depth_mm,
          })),
          P,
          TEXT_MM,
        )
      : null;

  // HEADER: the version, plus the drawing extents; R2000 also states millimetres ($INSUNITS 4).
  // R12 has no units variable, so the units are also stated in a NOTES text. TABLES: line types
  // (continuous, and dashed for beams overhead), then the seven room layers.
  return dxfDocument({
    version: options.version ?? DEFAULT_DXF_VERSION,
    extents: {
      min: { x: -OUTER_DIM_OFFSET_MM - 500, y: -OUTER_DIM_OFFSET_MM - 1_000 },
      max: { x: W + OUTER_DIM_OFFSET_MM + 500, y: D + OUTER_DIM_OFFSET_MM + 500 },
    },
    layers: standardLayers(DXF_LAYERS.map((l) => l.name)),
    blocks: furniture?.blocks,
    entities: (w) => roomEntities(w, scene, P, poly, furniture?.draw ?? null),
  });
}

function roomEntities(
  w: DxfWriter,
  scene: DesignSceneV2,
  P: (pt: Point) => Point,
  poly: (pl: Polygon) => Polygon,
  furnitureBlocksDraw: ((w: DxfWriter) => void) | null,
) {
  const { room } = scene;
  const W = room.width.value_mm;
  const D = room.depth.value_mm;

  // WALLS: the inner wall faces along the outline, so notches show.
  const segments = outlineSegments(scene);
  for (const s of segments) w.line('WALLS', P(s.a), P(s.b));

  // OPENINGS: the opening across its wall, with jambs into the room and a label.
  for (const op of room.openings) {
    const a = op.offset_mm;
    const b = op.offset_mm + op.width.value_mm;
    // A point `t` along the wall from its start and `n` into the room, on the plan.
    const at = (t: number, n: number): Point =>
      op.wall === 'north'
        ? { x: t, y: n }
        : op.wall === 'south'
          ? { x: t, y: D - n }
          : op.wall === 'west'
            ? { x: n, y: t }
            : { x: W - n, y: t };
    w.line('OPENINGS', P(at(a, 0)), P(at(b, 0)));
    w.line('OPENINGS', P(at(a, 0)), P(at(a, JAMB_MM)));
    w.line('OPENINGS', P(at(b, 0)), P(at(b, JAMB_MM)));
    const label = `${op.kind === 'door' ? 'Door' : 'Window'} ${sizeText(op.width.value_mm, [op.width])}`;
    const vertical = op.wall === 'east' || op.wall === 'west';
    w.text('OPENINGS', P(at((a + b) / 2, JAMB_MM + TEXT_MM)), label, TEXT_MM, vertical ? 90 : 0);
  }

  // STRUCTURE: columns as outlines, beams overhead as dashed outlines, each with its sizes.
  for (const c of columnsOf(scene)) {
    w.polygon('STRUCTURE', poly(rectPolygon(columnRect(c))));
    w.text(
      'STRUCTURE',
      P({ x: c.x_mm, y: c.y_mm - c.depth.value_mm / 2 - TEXT_MM }),
      `Column ${sizeText(c.width.value_mm, [c.width])} x ${sizeText(c.depth.value_mm, [c.depth])}`,
    );
  }
  for (const b of beamsOf(scene)) {
    const r = beamRect(scene, b);
    w.polygon('STRUCTURE', poly(rectPolygon(r)), 'DASHED');
    w.text(
      'STRUCTURE',
      P({ x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 }),
      `Beam ${b.width_mm} wide, ${sizeText(b.depth_below.value_mm, [b.depth_below])} below ceiling`,
      TEXT_MM,
      b.axis === 'y' ? 90 : 0,
    );
  }

  // SERVICES: a small cross on the wall face at the point, with its kind, position and height.
  for (const s of scene.services) {
    const t = s.position.value_mm;
    const pt =
      s.wall === 'north'
        ? { x: t, y: 0 }
        : s.wall === 'south'
          ? { x: t, y: D }
          : s.wall === 'west'
            ? { x: 0, y: t }
            : { x: W, y: t };
    const m = SERVICE_MARK_MM;
    w.line('SERVICES', P({ x: pt.x - m, y: pt.y - m }), P({ x: pt.x + m, y: pt.y + m }));
    w.line('SERVICES', P({ x: pt.x - m, y: pt.y + m }), P({ x: pt.x + m, y: pt.y - m }));
    const inward =
      s.wall === 'north'
        ? { x: 0, y: 1 }
        : s.wall === 'south'
          ? { x: 0, y: -1 }
          : s.wall === 'west'
            ? { x: 1, y: 0 }
            : { x: -1, y: 0 };
    const k = 2 * m + TEXT_MM;
    w.text(
      'SERVICES',
      P({ x: pt.x + inward.x * k, y: pt.y + inward.y * k }),
      `${s.kind.replace(/_/g, ' ')} at ${sizeText(t, [s.position])}, ${s.height_mm} high`,
    );
  }

  // FURNITURE: every object's footprint, with its name at its centre (or, with the blocks
  // option, one INSERT per object and its name).
  if (furnitureBlocksDraw) furnitureBlocksDraw(w);
  else
    for (const o of scene.objects) {
      w.polygon('FURNITURE', poly(footprint(o)));
      w.text('FURNITURE', P({ x: o.x_mm, y: o.y_mm }), o.label);
    }

  // DIMS: overall width and depth outside the plan, then each outline edge just outside it.
  // TB-10 passed "vertical" itself; the shared `dimension` reads it from the line, and every
  // line here is horizontal or vertical, so the bytes are the same.
  const dim = (a: Point, b: Point, value: string, _vertical: boolean) =>
    dimension(w, a, b, value, TEXT_MM);
  dim(
    { x: 0, y: D + OUTER_DIM_OFFSET_MM },
    { x: W, y: D + OUTER_DIM_OFFSET_MM },
    sizeText(W, [room.width]),
    false,
  );
  dim(
    { x: -OUTER_DIM_OFFSET_MM, y: 0 },
    { x: -OUTER_DIM_OFFSET_MM, y: D },
    sizeText(D, [room.depth]),
    true,
  );
  // On the plan the room lies to the left of each outline edge (x east, y south); flipping y
  // mirrors that, so in DXF the room lies to the right and the outside to the left.
  for (const s of segments) {
    const a = P(s.a);
    const b = P(s.b);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const out = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    const shift = (pt: Point) => ({
      x: pt.x + out.x * DIM_OFFSET_MM,
      y: pt.y + out.y * DIM_OFFSET_MM,
    });
    dim(shift(a), shift(b), sizeText(s.length_mm, s.depends), a.x === b.x);
  }

  // NOTES: units, engine and the estimate key, and the ceiling height.
  w.text(
    'NOTES',
    { x: 0, y: -OUTER_DIM_OFFSET_MM },
    `Units: millimetres. Tatva ${ENGINE} ${RULES_VERSION}. Sizes marked est. are estimates.`,
    NOTE_TEXT_MM,
    0,
    false,
  );
  w.text(
    'NOTES',
    { x: 0, y: -OUTER_DIM_OFFSET_MM - 2 * NOTE_TEXT_MM },
    `${room.name}: ceiling height ${sizeText(room.ceiling_height.value_mm, [room.ceiling_height])}`,
    NOTE_TEXT_MM,
    0,
    false,
  );
}
