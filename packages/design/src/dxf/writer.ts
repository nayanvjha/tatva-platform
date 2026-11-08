import type { Point, Polygon } from '../geometry';
import { DXF_LINETYPES, type DxfLayerDef, type DxfLinetypeDef } from './layers';

/**
 * The one DXF writer in `@tatva/design` (DS-062). ASCII DXF R12 (AC1009), millimetres, written
 * here in TypeScript with no runtime dependency. Only LINE, TEXT, BLOCK and INSERT entities, so
 * files open in free viewers such as LibreCAD and QCAD. Output is a pure function of its input:
 * no handles, no timestamps, no random ids.
 *
 * R12 has no units header variable (`$INSUNITS` arrived with R2000; D-DS-211), so callers state
 * the units in a NOTES text. The layer standard is in `./layers.ts`.
 *
 * The room writer (`../export-dxf.ts`, TB-10) and the plan writer (`../plan/dxf.ts`) both use
 * `dxfDocument`, which writes the sections in the group-code order TB-10 always wrote, so the
 * room bytes did not change (`room-golden.test.ts`).
 */

/** Default text height in millimetres (TB-10's drawing value, not an engineering value). */
export const DXF_TEXT_MM = 100;

/** Numbers as DXF text: at most three decimals, no exponent, no negative zero. */
export function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return (Object.is(r, -0) ? 0 : r).toString();
}

/** DXF R12 text is plain ASCII on one line. */
export function ascii(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '?');
}

/** A block name from any text: upper case, `[A-Z0-9_]` only, at most 31 characters (D-DS-215). */
export function blockName(raw: string, maxLength = 31): string {
  const clean = raw
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return (clean || 'BLOCK').slice(0, maxLength).replace(/_$/, '');
}

export class DxfWriter {
  private readonly out: string[] = [];
  pair(code: number, value: string | number) {
    this.out.push(String(code), typeof value === 'number' ? num(value) : value);
  }
  line(layer: string, a: Point, b: Point, linetype?: string) {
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
  polygon(layer: string, poly: Polygon, linetype?: string) {
    poly.forEach((a, i) => this.line(layer, a, poly[(i + 1) % poly.length]!, linetype));
  }
  /** Lines through the points in order, not closed. */
  polyline(layer: string, pts: Polygon, linetype?: string) {
    for (let i = 1; i < pts.length; i++) this.line(layer, pts[i - 1]!, pts[i]!, linetype);
  }
  /** Text centred on `at` (horizontal 1, vertical 2, alignment point in 11 and 21), or with its
   * baseline starting at `at` when `centred` is false. */
  text(
    layer: string,
    at: Point,
    value: string,
    height = DXF_TEXT_MM,
    rotation = 0,
    centred = true,
  ) {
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
  /** An INSERT of a defined block at `at`, turned `rotation` degrees counter-clockwise. */
  insert(layer: string, block: string, at: Point, rotation = 0, scale = 1) {
    this.pair(0, 'INSERT');
    this.pair(8, layer);
    this.pair(2, blockName(block));
    this.pair(10, at.x);
    this.pair(20, at.y);
    this.pair(30, 0);
    if (scale !== 1) {
      this.pair(41, scale);
      this.pair(42, scale);
      this.pair(43, scale);
    }
    if (rotation) this.pair(50, rotation);
  }
  /** A BLOCK definition (for the BLOCKS section): base point at the origin, entities drawn by
   * `draw` in the block's own frame, on `layer`. */
  blockDefinition(name: string, layer: string, draw: (w: DxfWriter) => void) {
    const n = blockName(name);
    this.pair(0, 'BLOCK');
    this.pair(8, layer);
    this.pair(2, n);
    this.pair(70, 0);
    this.pair(10, 0);
    this.pair(20, 0);
    this.pair(30, 0);
    this.pair(3, n);
    draw(this);
    this.pair(0, 'ENDBLK');
    this.pair(8, layer);
  }
  toString() {
    return `${this.out.join('\n')}\n`;
  }
}

/** A block for `dxfDocument`: a name, the layer its entities sit on, and how to draw them. */
export interface DxfBlock {
  name: string;
  layer: string;
  draw: (w: DxfWriter) => void;
}

export interface DxfDocumentInput {
  extents: { min: Point; max: Point };
  layers: readonly DxfLayerDef[] | readonly { name: string; color: number; linetype?: string }[];
  linetypes?: readonly DxfLinetypeDef[];
  blocks?: readonly DxfBlock[];
  entities: (w: DxfWriter) => void;
}

/**
 * A whole R12 file: HEADER (`$ACADVER AC1009`, `$EXTMIN`, `$EXTMAX`), TABLES (LTYPE, LAYER),
 * BLOCKS (only when there are blocks), ENTITIES and EOF, in TB-10's group-code order.
 */
export function dxfDocument(input: DxfDocumentInput): string {
  const w = new DxfWriter();
  const linetypes = input.linetypes ?? DXF_LINETYPES;

  w.pair(0, 'SECTION');
  w.pair(2, 'HEADER');
  w.pair(9, '$ACADVER');
  w.pair(1, 'AC1009');
  w.pair(9, '$EXTMIN');
  w.pair(10, input.extents.min.x);
  w.pair(20, input.extents.min.y);
  w.pair(30, 0);
  w.pair(9, '$EXTMAX');
  w.pair(10, input.extents.max.x);
  w.pair(20, input.extents.max.y);
  w.pair(30, 0);
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');
  w.pair(0, 'TABLE');
  w.pair(2, 'LTYPE');
  w.pair(70, linetypes.length);
  for (const lt of linetypes) {
    w.pair(0, 'LTYPE');
    w.pair(2, lt.name);
    w.pair(70, 0);
    w.pair(3, lt.description);
    w.pair(72, 65);
    w.pair(73, lt.pattern.length);
    w.pair(
      40,
      lt.pattern.reduce((s, v) => s + Math.abs(v), 0),
    );
    for (const v of lt.pattern) w.pair(49, v);
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'TABLE');
  w.pair(2, 'LAYER');
  w.pair(70, input.layers.length);
  for (const layer of input.layers) {
    w.pair(0, 'LAYER');
    w.pair(2, layer.name);
    w.pair(70, 0);
    w.pair(62, layer.color);
    w.pair(6, layer.linetype ?? 'CONTINUOUS');
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  if (input.blocks?.length) {
    w.pair(0, 'SECTION');
    w.pair(2, 'BLOCKS');
    for (const b of input.blocks) w.blockDefinition(b.name, b.layer, b.draw);
    w.pair(0, 'ENDSEC');
  }

  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');
  input.entities(w);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.toString();
}

/** End-tick half length and text offset for `dimension` (TB-10's drawing values). */
const TICK_MM = 75;

/**
 * A dimension as lines and text (TB-10's pattern, moved here): the line a to b on DIMS, a tick
 * across each end, and the text centred `textOffset` beside the middle. Works at any angle: the
 * ticks are square to the line and the text turns with it (kept readable, never upside down).
 * TB-10's horizontal and vertical cases give exactly the bytes TB-10 wrote.
 */
export function dimension(
  w: DxfWriter,
  a: Point,
  b: Point,
  text: string,
  offset = DXF_TEXT_MM,
  layer = 'DIMS',
) {
  w.line(layer, a, b);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const vertical = a.x === b.x;
  const horizontal = a.y === b.y;
  let tick: Point;
  let off: Point;
  let rotation: number;
  if (vertical || horizontal || len === 0) {
    // TB-10's two cases, byte for byte.
    tick = vertical ? { x: TICK_MM, y: 0 } : { x: 0, y: TICK_MM };
    off = vertical ? { x: -offset, y: 0 } : { x: 0, y: offset };
    rotation = vertical ? 90 : 0;
  } else {
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let angle = (Math.atan2(d.y, d.x) * 180) / Math.PI;
    // Keep the text reading left to right or bottom to top.
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
    const r = (angle * Math.PI) / 180;
    const n = { x: -Math.sin(r), y: Math.cos(r) };
    tick = { x: n.x * TICK_MM, y: n.y * TICK_MM };
    off = { x: n.x * offset, y: n.y * offset };
    rotation = Math.round(angle * 1000) / 1000;
    if (rotation < 0) rotation += 360;
  }
  for (const e of [a, b]) {
    w.line(layer, { x: e.x - tick.x, y: e.y - tick.y }, { x: e.x + tick.x, y: e.y + tick.y });
  }
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  w.text(layer, { x: mid.x + off.x, y: mid.y + off.y }, text, DXF_TEXT_MM, rotation);
}
