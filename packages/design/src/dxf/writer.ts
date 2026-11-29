import type { Point, Polygon } from '../geometry';
import { DXF_LINETYPES, type DxfLayerDef, type DxfLinetypeDef } from './layers';

/**
 * The one DXF writer in `@tatva/design` (DS-062). ASCII DXF, millimetres, written here in
 * TypeScript with no runtime dependency. Only LINE, TEXT, BLOCK and INSERT entities, so files open
 * in free viewers such as LibreCAD and QCAD. Output is a pure function of its input: handles are a
 * counter (never random), no timestamps, no random ids.
 *
 * Two versions (W1.05, D-S2-0501, superseding D-DS-211):
 * - `R2000` (AC1015, the default): `$INSUNITS` 4 (millimetres) and `$MEASUREMENT` 1 (metric) in
 *   the header, so CAD tools open the drawing at true size without asking; deterministic hex
 *   handles with `$HANDSEED`, the AcDb subclass markers, the nine symbol tables, the model and
 *   paper space blocks, an empty CLASSES section and the root dictionary in OBJECTS.
 * - `R12` (AC1009): today's bytes exactly, for older tools. R12 has no units variable, so callers
 *   also state the units in a NOTES text (kept in both versions).
 *
 * The room writer (`../export-dxf.ts`, TB-10) and the plan writer (`../plan/dxf.ts`) both use
 * `dxfDocument`. With `version: 'R12'` it writes the sections in the group-code order TB-10 always
 * wrote, so the room bytes did not change (`room-golden.test.ts`).
 */

/** The DXF versions Tatva writes (W1.05). */
export type DxfVersion = 'R2000' | 'R12';
export const DXF_VERSIONS: readonly DxfVersion[] = ['R2000', 'R12'];
export const DEFAULT_DXF_VERSION: DxfVersion = 'R2000';

/** Handle counter shared by the sections of one R2000 file (hex, upper case, from 0x10). */
class Handles {
  private next = 0x10;
  take(): string {
    return (this.next++).toString(16).toUpperCase();
  }
  /** The `$HANDSEED`: one past the last handle given. */
  seed(): string {
    return this.next.toString(16).toUpperCase();
  }
}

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
  /** R2000 only: the handle counter and the block record that owns the entities written now. */
  private readonly handles: Handles | null;
  owner = '0';
  constructor(
    readonly version: DxfVersion = 'R12',
    handles?: Handles,
  ) {
    this.handles = version === 'R2000' ? (handles ?? new Handles()) : null;
  }
  pair(code: number, value: string | number) {
    this.out.push(String(code), typeof value === 'number' ? num(value) : value);
  }
  /** A fresh handle (R2000). */
  handle(): string {
    if (!this.handles) throw new Error('R12 files have no handles');
    return this.handles.take();
  }
  /** The entity's type, then for R2000 its handle, owner and AcDbEntity marker, then the layer
   * (and line type), then for R2000 the entity's own subclass marker. */
  private head(type: string, layer: string, subclass: string, linetype?: string, paper = false) {
    this.pair(0, type);
    if (this.handles) {
      this.pair(5, this.handle());
      this.pair(330, this.owner);
      this.pair(100, 'AcDbEntity');
      if (paper) this.pair(67, 1);
    }
    this.pair(8, layer);
    if (linetype) this.pair(6, linetype);
    if (this.handles) this.pair(100, subclass);
  }
  line(layer: string, a: Point, b: Point, linetype?: string) {
    this.head('LINE', layer, 'AcDbLine', linetype);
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
    this.head('TEXT', layer, 'AcDbText');
    this.pair(10, at.x);
    this.pair(20, at.y);
    this.pair(30, 0);
    this.pair(40, height);
    this.pair(1, ascii(value));
    if (rotation) this.pair(50, rotation);
    if (!centred) {
      if (this.handles) this.pair(100, 'AcDbText');
      return;
    }
    this.pair(72, 1);
    this.pair(11, at.x);
    this.pair(21, at.y);
    this.pair(31, 0);
    if (this.handles) this.pair(100, 'AcDbText');
    this.pair(73, 2);
  }
  /** An INSERT of a defined block at `at`, turned `rotation` degrees counter-clockwise. */
  insert(layer: string, block: string, at: Point, rotation = 0, scale = 1) {
    this.head('INSERT', layer, 'AcDbBlockReference');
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
   * `draw` in the block's own frame, on `layer`. For R2000, `record` is the block's
   * BLOCK_RECORD handle, which owns the block and its entities. */
  blockDefinition(
    name: string,
    layer: string,
    draw: (w: DxfWriter) => void,
    record?: string,
    paper = false,
  ) {
    const n = name.startsWith('*') ? name : blockName(name);
    const outer = this.owner;
    if (record) this.owner = record;
    this.head('BLOCK', layer, 'AcDbBlockBegin', undefined, paper);
    this.pair(2, n);
    this.pair(70, 0);
    this.pair(10, 0);
    this.pair(20, 0);
    this.pair(30, 0);
    this.pair(3, n);
    if (this.handles) this.pair(1, '');
    draw(this);
    this.head('ENDBLK', layer, 'AcDbBlockEnd', undefined, paper);
    this.owner = outer;
  }
  /** Another writer's text, appended (the R2000 header is written after the body). */
  append(other: DxfWriter) {
    this.out.push(...other.out);
  }
  /** The `$HANDSEED` for an R2000 file once everything is written. */
  handseed(): string {
    if (!this.handles) throw new Error('R12 files have no handles');
    return this.handles.seed();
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
  /** W1.05: `R2000` (the default) or `R12` (today's bytes). */
  version?: DxfVersion;
}

/** A whole DXF file in `input.version` (R2000 by default; see the file comment). */
export function dxfDocument(input: DxfDocumentInput): string {
  return (input.version ?? DEFAULT_DXF_VERSION) === 'R12'
    ? r12Document(input)
    : r2000Document(input);
}

/**
 * A whole R12 file: HEADER (`$ACADVER AC1009`, `$EXTMIN`, `$EXTMAX`), TABLES (LTYPE, LAYER),
 * BLOCKS (only when there are blocks), ENTITIES and EOF, in TB-10's group-code order.
 */
function r12Document(input: DxfDocumentInput): string {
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

/** A symbol table for R2000: its head, then each record with its own fields. */
function table(
  w: DxfWriter,
  name: string,
  records: readonly { subclass: string; fields: (w: DxfWriter) => void }[],
) {
  const t = w.handle();
  w.pair(0, 'TABLE');
  w.pair(2, name);
  w.pair(5, t);
  w.pair(330, '0');
  w.pair(100, 'AcDbSymbolTable');
  w.pair(70, records.length);
  if (name === 'DIMSTYLE') w.pair(100, 'AcDbDimStyleTable');
  for (const r of records) {
    w.pair(0, name);
    w.pair(name === 'DIMSTYLE' ? 105 : 5, w.handle());
    w.pair(330, t);
    w.pair(100, 'AcDbSymbolTableRecord');
    w.pair(100, r.subclass);
    r.fields(w);
  }
  w.pair(0, 'ENDTAB');
}

/**
 * A whole R2000 (AC1015) file (W1.05): HEADER with `$ACADVER`, `$DWGCODEPAGE`, `$HANDSEED`,
 * `$INSUNITS` 4 (millimetres), `$MEASUREMENT` 1 (metric) and the extents; an empty CLASSES section;
 * the nine symbol tables (VPORT, LTYPE, LAYER, STYLE, VIEW, UCS, APPID, DIMSTYLE, BLOCK_RECORD);
 * BLOCKS with model and paper space and the drawing's blocks; ENTITIES owned by model space; and
 * OBJECTS with the root dictionary. Handles come from one counter in writing order, so the same
 * input gives the same bytes.
 */
function r2000Document(input: DxfDocumentInput): string {
  const handles = new Handles();
  const w = new DxfWriter('R2000', handles);
  const linetypes = input.linetypes ?? DXF_LINETYPES;
  const { min, max } = input.extents;

  w.pair(0, 'SECTION');
  w.pair(2, 'CLASSES');
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'TABLES');
  const width = Math.max(1, max.x - min.x);
  const height = Math.max(1, max.y - min.y);
  table(w, 'VPORT', [
    {
      subclass: 'AcDbViewportTableRecord',
      fields: (t) => {
        t.pair(2, '*ACTIVE');
        t.pair(70, 0);
        for (const [c, v] of [
          [10, 0],
          [20, 0],
          [11, 1],
          [21, 1],
          [12, (min.x + max.x) / 2],
          [22, (min.y + max.y) / 2],
          [13, 0],
          [23, 0],
          [14, 10],
          [24, 10],
          [15, 10],
          [25, 10],
          [16, 0],
          [26, 0],
          [36, 1],
          [17, 0],
          [27, 0],
          [37, 0],
          [40, height * 1.1],
          [41, width / height],
          [42, 50],
          [43, 0],
          [44, 0],
          [50, 0],
          [51, 0],
          [71, 0],
          [72, 100],
          [73, 1],
          [74, 3],
          [75, 0],
          [76, 0],
          [77, 0],
          [78, 0],
        ] as const)
          t.pair(c, v);
      },
    },
  ]);
  const ltype = (name: string, description: string, pattern: readonly number[]) => ({
    subclass: 'AcDbLinetypeTableRecord',
    fields: (t: DxfWriter) => {
      t.pair(2, name);
      t.pair(70, 0);
      t.pair(3, description);
      t.pair(72, 65);
      t.pair(73, pattern.length);
      t.pair(
        40,
        pattern.reduce((s, v) => s + Math.abs(v), 0),
      );
      for (const v of pattern) {
        t.pair(49, v);
        t.pair(74, 0);
      }
    },
  });
  table(w, 'LTYPE', [
    ltype('BYBLOCK', '', []),
    ltype('BYLAYER', '', []),
    ...linetypes.map((lt) => ltype(lt.name, lt.description, lt.pattern)),
  ]);
  const layers = [
    ...(input.layers.some((l) => l.name === '0')
      ? []
      : [{ name: '0', color: 7, linetype: 'CONTINUOUS' }]),
    ...input.layers,
  ];
  table(
    w,
    'LAYER',
    layers.map((layer) => ({
      subclass: 'AcDbLayerTableRecord',
      fields: (t: DxfWriter) => {
        t.pair(2, layer.name);
        t.pair(70, 0);
        t.pair(62, layer.color);
        t.pair(6, layer.linetype ?? 'CONTINUOUS');
      },
    })),
  );
  table(w, 'STYLE', [
    {
      subclass: 'AcDbTextStyleTableRecord',
      fields: (t) => {
        t.pair(2, 'STANDARD');
        t.pair(70, 0);
        t.pair(40, 0);
        t.pair(41, 1);
        t.pair(50, 0);
        t.pair(71, 0);
        t.pair(42, DXF_TEXT_MM);
        t.pair(3, 'txt');
        t.pair(4, '');
      },
    },
  ]);
  table(w, 'VIEW', []);
  table(w, 'UCS', []);
  table(w, 'APPID', [
    {
      subclass: 'AcDbRegAppTableRecord',
      fields: (t) => {
        t.pair(2, 'ACAD');
        t.pair(70, 0);
      },
    },
  ]);
  table(w, 'DIMSTYLE', [
    {
      subclass: 'AcDbDimStyleTableRecord',
      fields: (t) => {
        t.pair(2, 'STANDARD');
        t.pair(70, 0);
      },
    },
  ]);
  // Block records: model space, paper space, then the drawing's blocks; their handles own the
  // BLOCK entities below and everything drawn inside them.
  const records: { name: string; handle: string }[] = [];
  const blockNames = ['*Model_Space', '*Paper_Space', ...(input.blocks ?? []).map((b) => b.name)];
  const brTable = w.handle();
  w.pair(0, 'TABLE');
  w.pair(2, 'BLOCK_RECORD');
  w.pair(5, brTable);
  w.pair(330, '0');
  w.pair(100, 'AcDbSymbolTable');
  w.pair(70, blockNames.length);
  for (const raw of blockNames) {
    const name = raw.startsWith('*') ? raw : blockName(raw);
    const h = w.handle();
    records.push({ name, handle: h });
    w.pair(0, 'BLOCK_RECORD');
    w.pair(5, h);
    w.pair(330, brTable);
    w.pair(100, 'AcDbSymbolTableRecord');
    w.pair(100, 'AcDbBlockTableRecord');
    w.pair(2, name);
  }
  w.pair(0, 'ENDTAB');
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'BLOCKS');
  w.blockDefinition('*Model_Space', '0', () => undefined, records[0]!.handle);
  w.blockDefinition('*Paper_Space', '0', () => undefined, records[1]!.handle, true);
  (input.blocks ?? []).forEach((b, i) =>
    w.blockDefinition(b.name, b.layer, b.draw, records[i + 2]!.handle),
  );
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'ENTITIES');
  w.owner = records[0]!.handle;
  input.entities(w);
  w.owner = '0';
  w.pair(0, 'ENDSEC');

  w.pair(0, 'SECTION');
  w.pair(2, 'OBJECTS');
  const root = w.handle();
  const group = w.handle();
  w.pair(0, 'DICTIONARY');
  w.pair(5, root);
  w.pair(330, '0');
  w.pair(100, 'AcDbDictionary');
  w.pair(281, 1);
  w.pair(3, 'ACAD_GROUP');
  w.pair(350, group);
  w.pair(0, 'DICTIONARY');
  w.pair(5, group);
  w.pair(330, root);
  w.pair(100, 'AcDbDictionary');
  w.pair(281, 1);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');

  // The header comes first in the file but is written last, once `$HANDSEED` is known.
  const h = new DxfWriter('R12');
  h.pair(0, 'SECTION');
  h.pair(2, 'HEADER');
  h.pair(9, '$ACADVER');
  h.pair(1, 'AC1015');
  h.pair(9, '$DWGCODEPAGE');
  h.pair(3, 'ANSI_1252');
  h.pair(9, '$HANDSEED');
  h.pair(5, w.handseed());
  h.pair(9, '$INSUNITS');
  h.pair(70, 4);
  h.pair(9, '$MEASUREMENT');
  h.pair(70, 1);
  h.pair(9, '$EXTMIN');
  h.pair(10, min.x);
  h.pair(20, min.y);
  h.pair(30, 0);
  h.pair(9, '$EXTMAX');
  h.pair(10, max.x);
  h.pair(20, max.y);
  h.pair(30, 0);
  h.pair(0, 'ENDSEC');
  h.append(w);
  return h.toString();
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
