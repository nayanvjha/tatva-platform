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
import { RULES_VERSION } from './rules';
import { ENGINE } from './validate';

/**
 * Plan drawing export (TB-10, D-TB-90): ASCII DXF R12 (AC1009) written here in TypeScript, so no
 * new runtime (the ezdxf named in 27/15 is Python, and the worker is Node). Millimetres. Only LINE
 * and TEXT entities, on seven layers, so the file opens in free viewers such as LibreCAD and QCAD.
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
const TICK_MM = 75;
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

/** Numbers as DXF text: at most three decimals, no exponent, no negative zero. */
function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return (Object.is(r, -0) ? 0 : r).toString();
}

/** DXF R12 text is plain ASCII on one line. */
function ascii(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '?');
}

class DxfWriter {
  private readonly out: string[] = [];
  pair(code: number, value: string | number) {
    this.out.push(String(code), typeof value === 'number' ? num(value) : value);
  }
  line(layer: DxfLayer, a: Point, b: Point, linetype?: string) {
    this.pair(0, 'LINE');
    this.pair(8, layer);
    if (linetype) this.pair(6, linetype);
    this.pair(10, a.x);
    this.pair(20, a.y);
    this.pair(30, 0);
    this.pair(11, b.x);
    this.pair(21, b.y);
    this.pair(31, 0);
  }
  polygon(layer: DxfLayer, poly: Polygon, linetype?: string) {
    poly.forEach((a, i) => this.line(layer, a, poly[(i + 1) % poly.length]!, linetype));
  }
  /** Text centred on `at` (horizontal 1, vertical 2, alignment point in 11 and 21), or with its
   * baseline starting at `at` when `centred` is false. */
  text(layer: DxfLayer, at: Point, value: string, height = TEXT_MM, rotation = 0, centred = true) {
    this.pair(0, 'TEXT');
    this.pair(8, layer);
    this.pair(10, at.x);
    this.pair(20, at.y);
    this.pair(30, 0);
    this.pair(40, height);
    this.pair(1, ascii(value));
    if (rotation) this.pair(50, rotation);
    if (!centred) return;
    this.pair(72, 1);
    this.pair(11, at.x);
    this.pair(21, at.y);
    this.pair(31, 0);
    this.pair(73, 2);
  }
  toString() {
    return `${this.out.join('\n')}\n`;
  }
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

/** The plan as an R12 DXF drawing in millimetres (D-TB-90). v1 scenes are upgraded first. */
export function sceneToDxf(input: DesignSceneAny): string {
  const scene = upgradeScene(input);
  const { room } = scene;
  const W = room.width.value_mm;
  const D = room.depth.value_mm;
  // Plan y runs south, DXF y runs up: flip about the room depth (see the file comment).
  const P = (pt: Point): Point => ({ x: pt.x, y: D - pt.y });
  const poly = (pl: Polygon): Polygon => pl.map(P);
  const w = new DxfWriter();

  // HEADER: the version only, plus the drawing extents. R12 has no units variable ($INSUNITS
  // arrived in R2000), so the units are stated in a NOTES text instead.
  w.pair(0, 'SECTION');
  w.pair(2, 'HEADER');
  w.pair(9, '$ACADVER');
  w.pair(1, 'AC1009');
  w.pair(9, '$EXTMIN');
  w.pair(10, -OUTER_DIM_OFFSET_MM - 500);
  w.pair(20, -OUTER_DIM_OFFSET_MM - 1_000);
  w.pair(30, 0);
  w.pair(9, '$EXTMAX');
  w.pair(10, W + OUTER_DIM_OFFSET_MM + 500);
  w.pair(20, D + OUTER_DIM_OFFSET_MM + 500);
  w.pair(30, 0);
  w.pair(0, 'ENDSEC');

  // TABLES: line types (continuous, and dashed for beams overhead), then the layers.
  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');
  w.pair(0, 'TABLE');
  w.pair(2, 'LTYPE');
  w.pair(70, 2);
  w.pair(0, 'LTYPE');
  w.pair(2, 'CONTINUOUS');
  w.pair(70, 0);
  w.pair(3, 'Solid line');
  w.pair(72, 65);
  w.pair(73, 0);
  w.pair(40, 0);
  w.pair(0, 'LTYPE');
  w.pair(2, 'DASHED');
  w.pair(70, 0);
  w.pair(3, 'Dashed, overhead');
  w.pair(72, 65);
  w.pair(73, 2);
  w.pair(40, 150);
  w.pair(49, 100);
  w.pair(49, -50);
  w.pair(0, 'ENDTAB');
  w.pair(0, 'TABLE');
  w.pair(2, 'LAYER');
  w.pair(70, DXF_LAYERS.length);
  for (const layer of DXF_LAYERS) {
    w.pair(0, 'LAYER');
    w.pair(2, layer.name);
    w.pair(70, 0);
    w.pair(62, layer.color);
    w.pair(6, 'CONTINUOUS');
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');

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

  // FURNITURE: every object's footprint, with its name at its centre.
  for (const o of scene.objects) {
    w.polygon('FURNITURE', poly(footprint(o)));
    w.text('FURNITURE', P({ x: o.x_mm, y: o.y_mm }), o.label);
  }

  // DIMS: overall width and depth outside the plan, then each outline edge just outside it.
  const dim = (a: Point, b: Point, value: string, vertical: boolean) => {
    w.line('DIMS', a, b);
    const tick = vertical ? { x: TICK_MM, y: 0 } : { x: 0, y: TICK_MM };
    for (const e of [a, b]) {
      w.line('DIMS', { x: e.x - tick.x, y: e.y - tick.y }, { x: e.x + tick.x, y: e.y + tick.y });
    }
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const off = vertical ? { x: -TEXT_MM, y: 0 } : { x: 0, y: TEXT_MM };
    w.text('DIMS', { x: mid.x + off.x, y: mid.y + off.y }, value, TEXT_MM, vertical ? 90 : 0);
  };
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

  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.toString();
}
