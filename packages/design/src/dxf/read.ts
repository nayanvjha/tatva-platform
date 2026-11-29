import {
  joinWallPiecesWithGaps,
  mergeCollinear,
  onWall,
  pairWalls,
  type PlanReading,
  type ReadLabel,
  type ReadOpening,
  type ReadSeg,
} from '../plan/reading';

/**
 * G-21 task 4: a DXF reader, TypeScript and browser-safe, no dependency. It reads model space only:
 * LINE, LWPOLYLINE, POLYLINE (with VERTEX), ARC (as short straight pieces), INSERT (blocks expanded
 * with their move, scale and turn, at most `maxDepth` deep), TEXT and MTEXT (room-name hints only),
 * and counts DIMENSION entities without reading their numbers. Units come from `$INSUNITS`; a file
 * without it (Tatva's own R12 files state "Units: millimetres" in a NOTES text) uses that note, and
 * with neither the person sets the scale. Walls are inferred from parallel line pairs; openings from
 * door and window blocks, and from short lines on an openings layer lying on a wall.
 *
 * Bounded against parser bombs: the caller's byte cap is checked first, then an entity cap and the
 * block depth. Nothing is executed; every value is a number or plain text.
 */

export interface DxfReadLimits {
  maxBytes: number;
  maxEntities: number;
  maxDepth?: number;
}
/** Estimates set at build (seed 083 `plans.input`): a house plan DXF is usually far below these. */
export const DXF_READ_LIMITS: DxfReadLimits = {
  maxBytes: 10 * 1024 * 1024,
  maxEntities: 50_000,
  maxDepth: 4,
};

export class DxfReadError extends Error {
  override name = 'DxfReadError';
  constructor(readonly code: 'too_large' | 'too_many_entities' | 'not_dxf' | 'binary') {
    super(code);
  }
}

/** `$INSUNITS` codes to millimetres (AutoCAD DXF reference, header variables). 0 is "unitless". */
const INSUNITS_MM: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 14: 100 };

type Pairs = [number, string][];

interface Entity {
  type: string;
  layer: string;
  g: Map<number, string[]>;
  /** POLYLINE vertices, collected from the VERTEX entities that follow it. */
  vertices?: { x: number; y: number }[];
  paper: boolean;
}

interface Transform {
  (p: { x: number; y: number }): { x: number; y: number };
  scale: number;
}

const identity: Transform = Object.assign((p: { x: number; y: number }) => p, { scale: 1 });

function pairsOf(text: string): Pairs {
  const lines = text.split(/\r\n|\n|\r/);
  const out: Pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i]!.trim(), 10);
    if (Number.isNaN(code)) break;
    out.push([code, lines[i + 1]!.trim()]);
  }
  return out;
}

/** Groups pairs into entities between `0` codes. */
function entitiesOf(
  pairs: Pairs,
  start: number,
  end: number,
  cap: { n: number; max: number },
): Entity[] {
  const out: Entity[] = [];
  let cur: Entity | null = null;
  for (let i = start; i < end; i++) {
    const [code, value] = pairs[i]!;
    if (code === 0) {
      if (cur) out.push(cur);
      if (++cap.n > cap.max) throw new DxfReadError('too_many_entities');
      cur = { type: value, layer: '0', g: new Map(), paper: false };
      continue;
    }
    if (!cur) continue;
    if (code === 8) cur.layer = value;
    if (code === 67) cur.paper = value === '1';
    const list = cur.g.get(code) ?? [];
    list.push(value);
    cur.g.set(code, list);
  }
  if (cur) out.push(cur);
  // POLYLINE ... VERTEX ... SEQEND becomes one entity with its vertices.
  const folded: Entity[] = [];
  for (let i = 0; i < out.length; i++) {
    const e = out[i]!;
    if (e.type !== 'POLYLINE') {
      if (e.type !== 'VERTEX' && e.type !== 'SEQEND') folded.push(e);
      continue;
    }
    const vertices: { x: number; y: number }[] = [];
    while (i + 1 < out.length && out[i + 1]!.type === 'VERTEX') {
      const v = out[++i]!;
      vertices.push({ x: num(v, 10), y: num(v, 20) });
    }
    folded.push({ ...e, vertices });
  }
  return folded;
}

const num = (e: Entity, code: number, k = 0, fallback = 0) => {
  const v = Number.parseFloat(e.g.get(code)?.[k] ?? '');
  return Number.isFinite(v) ? v : fallback;
};

/** Finds `0 SECTION / 2 <name>` and returns the pair range up to its ENDSEC. */
function section(pairs: Pairs, name: string): [number, number] | null {
  for (let i = 0; i + 1 < pairs.length; i++) {
    if (
      pairs[i]![0] === 0 &&
      pairs[i]![1] === 'SECTION' &&
      pairs[i + 1]![0] === 2 &&
      pairs[i + 1]![1] === name
    ) {
      for (let j = i + 2; j < pairs.length; j++)
        if (pairs[j]![0] === 0 && pairs[j]![1] === 'ENDSEC') return [i + 2, j];
      return [i + 2, pairs.length];
    }
  }
  return null;
}

export interface DxfParsed {
  insunits: number | null;
  segments: ReadSeg[];
  inserts: { name: string; layer: string; at: { x: number; y: number }; scale: number }[];
  texts: ReadLabel[];
  dimensions: number;
  paperOnly: boolean;
  arcs: number;
}

/** Parses a DXF text into flat model-space segments, block inserts and texts. */
export function parseDxf(text: string, limits: DxfReadLimits = DXF_READ_LIMITS): DxfParsed {
  if (text.length > limits.maxBytes) throw new DxfReadError('too_large');
  if (text.startsWith('AutoCAD Binary DXF')) throw new DxfReadError('binary');
  const pairs = pairsOf(text);
  const ents = section(pairs, 'ENTITIES');
  if (!ents) throw new DxfReadError('not_dxf');
  const cap = { n: 0, max: limits.maxEntities };

  let insunits: number | null = null;
  const header = section(pairs, 'HEADER');
  if (header) {
    for (let i = header[0]; i < header[1] - 1; i++) {
      if (pairs[i]![0] === 9 && pairs[i]![1] === '$INSUNITS' && pairs[i + 1]![0] === 70) {
        insunits = Number.parseInt(pairs[i + 1]![1], 10);
      }
    }
  }

  const blocks = new Map<string, Entity[]>();
  const blk = section(pairs, 'BLOCKS');
  if (blk) {
    const all = entitiesOf(pairs, blk[0], blk[1], cap);
    let name: string | null = null;
    let body: Entity[] = [];
    for (const e of all) {
      if (e.type === 'BLOCK') {
        name = e.g.get(2)?.[0] ?? null;
        body = [];
      } else if (e.type === 'ENDBLK') {
        if (name && !name.startsWith('*')) blocks.set(name, body);
        name = null;
      } else if (name) body.push(e);
    }
  }

  const out: DxfParsed = {
    insunits,
    segments: [],
    inserts: [],
    texts: [],
    dimensions: 0,
    paperOnly: false,
    arcs: 0,
  };
  const top = entitiesOf(pairs, ents[0], ents[1], cap);
  const model = top.filter((e) => !e.paper);
  out.paperOnly = top.length > 0 && model.length === 0;
  const maxDepth = limits.maxDepth ?? 4;

  const walk = (list: Entity[], tf: Transform, depth: number, layerOverride: string | null) => {
    for (const e of list) {
      // Entities on layer 0 inside a block take the insert's layer (DXF convention).
      const layer = e.layer === '0' && layerOverride ? layerOverride : e.layer;
      const seg = (p: { x: number; y: number }, q: { x: number; y: number }) => {
        const a = tf(p);
        const b = tf(q);
        out.segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, layer });
      };
      switch (e.type) {
        case 'LINE':
          seg({ x: num(e, 10), y: num(e, 20) }, { x: num(e, 11), y: num(e, 21) });
          break;
        case 'LWPOLYLINE':
        case 'POLYLINE': {
          const pts =
            e.vertices ??
            (e.g.get(10) ?? []).map((_, k) => ({ x: num(e, 10, k), y: num(e, 20, k) }));
          const closed = (Number.parseInt(e.g.get(70)?.[0] ?? '0', 10) & 1) === 1;
          for (let k = 1; k < pts.length; k++) seg(pts[k - 1]!, pts[k]!);
          if (closed && pts.length > 2) seg(pts[pts.length - 1]!, pts[0]!);
          break;
        }
        case 'ARC': {
          out.arcs++;
          const c = { x: num(e, 10), y: num(e, 20) };
          const r = num(e, 40);
          let s = (num(e, 50) * Math.PI) / 180;
          let t = (num(e, 51) * Math.PI) / 180;
          if (t < s) t += 2 * Math.PI;
          const steps = Math.max(2, Math.min(32, Math.ceil(((t - s) * 180) / Math.PI / 15)));
          for (let k = 0; k < steps; k++) {
            const a0 = s + ((t - s) * k) / steps;
            const a1 = s + ((t - s) * (k + 1)) / steps;
            seg(
              { x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) },
              { x: c.x + r * Math.cos(a1), y: c.y + r * Math.sin(a1) },
            );
          }
          s = 0;
          break;
        }
        case 'TEXT':
        case 'MTEXT': {
          const raw = [...(e.g.get(3) ?? []), ...(e.g.get(1) ?? [])].join('');
          // MTEXT formatting codes (\P, \f...;, braces) are dropped; only the words stay.
          const text = raw
            .replace(/\\[A-Za-z][^;\\]*;|\\P|[{}]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80);
          if (text) out.texts.push({ text, at: tf({ x: num(e, 10), y: num(e, 20) }) });
          break;
        }
        case 'DIMENSION':
          out.dimensions++;
          break;
        case 'INSERT': {
          const name = e.g.get(2)?.[0] ?? '';
          const at = { x: num(e, 10), y: num(e, 20) };
          const sx = num(e, 41, 0, 1) || 1;
          const sy = num(e, 42, 0, sx) || sx;
          const rot = (num(e, 50) * Math.PI) / 180;
          const [cos, sin] = [Math.cos(rot), Math.sin(rot)];
          const inner: Transform = Object.assign(
            (p: { x: number; y: number }) =>
              tf({
                x: at.x + (p.x * sx * cos - p.y * sy * sin),
                y: at.y + (p.x * sx * sin + p.y * sy * cos),
              }),
            { scale: tf.scale * Math.abs(sx) },
          );
          out.inserts.push({ name, layer, at: tf(at), scale: tf.scale * Math.abs(sx) });
          const body = blocks.get(name);
          if (body && depth < maxDepth) walk(body, inner, depth + 1, layer);
          break;
        }
        default:
          break;
      }
    }
  };
  walk(model, identity, 0, null);
  return out;
}

const WALL_LAYER = /^(walls?|a-wall.*|.*\bwall\b.*|.*-wall.*)$/i;
const OPENING_LAYER =
  /^(openings?|doors?|windows?|a-door.*|a-glaz.*|a-wind.*|.*door.*|.*window.*)$/i;
const DOOR_NAME = /door|dr\b|^d\d/i;
const WINDOW_NAME = /window|win|wdw|^w\d/i;

export interface DxfToReadingOptions {
  /** When the file gives no units, the drawing unit the caller assumes until the person sets scale. */
  assumeMmPerUnit?: number;
}

/**
 * The DXF as a plan reading (walls, openings, room-name hints). Layers matching the DS-062 standard
 * (`WALLS`, `OPENINGS`) or common names (`A-WALL`, `DOOR`, `WINDOW`) are used first; a file with no
 * wall layer reads every line, at lower confidence.
 */
export function readDxfPlan(
  text: string,
  limits: DxfReadLimits = DXF_READ_LIMITS,
  o: DxfToReadingOptions = {},
): PlanReading {
  const p = parseDxf(text, limits);
  const warnings: string[] = [];
  const noted = p.texts.some((t) => /units:\s*millimet/i.test(t.text));
  const mmPerUnit =
    p.insunits && INSUNITS_MM[p.insunits] ? INSUNITS_MM[p.insunits]! : noted ? 1 : null;
  if (mmPerUnit === null)
    warnings.push(
      'This drawing does not say its units. Set the scale by marking one length you know.',
    );
  if (p.paperOnly)
    warnings.push(
      'This drawing has only a paper layout, no model. Export the model space and try again.',
    );
  if (p.arcs > 0)
    warnings.push('Curved lines were read as short straight pieces. Check curved walls.');
  if (p.dimensions > 0)
    warnings.push('Dimension numbers were not read. Every length comes from the drawn lines.');
  const k = mmPerUnit ?? o.assumeMmPerUnit ?? 1;

  const hasWallLayer = p.segments.some((s) => WALL_LAYER.test(s.layer ?? ''));
  const wallSegs = p.segments.filter((s) =>
    hasWallLayer ? WALL_LAYER.test(s.layer ?? '') : !OPENING_LAYER.test(s.layer ?? ''),
  );
  const tol = 5 / k;
  const merged = mergeCollinear(wallSegs, tol);
  const paired = pairWalls(merged, {
    minThickness: 50 / k,
    maxThickness: 450 / k,
    minLength: 200 / k,
    layerConfidence: (layer) => (hasWallLayer && WALL_LAYER.test(layer ?? '') ? 1 : 0.75),
  });
  const { walls, gaps } = joinWallPiecesWithGaps(paired, 2_500 / k, 10 / k);
  if (!walls.length)
    warnings.push('No walls were found as pairs of lines. Trace the walls over the drawing.');

  const openings: ReadOpening[] = [];
  // One opening per place: a door block and its own leaf line are the same door.
  const add = (o2: ReadOpening) => {
    if (openings.some((x) => x.wall === o2.wall && Math.abs(x.offset - o2.offset) * k < 600))
      return;
    openings.push(o2);
  };
  // Door and window blocks: the insert point is the opening's position on its wall.
  for (const ins of p.inserts) {
    const kind = DOOR_NAME.test(ins.name)
      ? 'door'
      : WINDOW_NAME.test(ins.name)
        ? 'window'
        : OPENING_LAYER.test(ins.layer)
          ? /window|glaz|wind/i.test(ins.layer)
            ? 'window'
            : 'door'
          : null;
    if (!kind) continue;
    const hit = onWall(walls, ins.at);
    if (!hit) continue;
    add({
      wall: hit.wall,
      kind,
      offset: hit.offset,
      width: (kind === 'door' ? 900 : 1200) / k,
      confidence: 0.5,
    });
  }
  // A wall cut on its own line: a door when a swing (an arc or a leaf) is drawn in the gap, a window
  // when lines run along the gap (glazing), otherwise a plain opening.
  const openingSegs = p.segments.filter((s2) => OPENING_LAYER.test(s2.layer ?? ''));
  for (const g of gaps) {
    if (g.width * k < 300 || g.width * k > 6000) continue;
    const w = walls[g.wall]!;
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const ux = (w.b.x - w.a.x) / L;
    const uy = (w.b.y - w.a.y) / L;
    const c = { x: w.a.x + ux * g.offset, y: w.a.y + uy * g.offset };
    const near = openingSegs.filter((s2) => {
      const m = { x: (s2.x1 + s2.x2) / 2, y: (s2.y1 + s2.y2) / 2 };
      return Math.hypot(m.x - c.x, m.y - c.y) <= g.width;
    });
    const along = near.filter((s2) => {
      const l2 = Math.hypot(s2.x2 - s2.x1, s2.y2 - s2.y1);
      return (
        l2 > 0 &&
        Math.abs(((s2.x2 - s2.x1) * ux + (s2.y2 - s2.y1) * uy) / l2) > 0.98 &&
        l2 >= g.width * 0.6
      );
    });
    const swing =
      near.some((s2) => {
        const l2 = Math.hypot(s2.x2 - s2.x1, s2.y2 - s2.y1);
        const cos = l2 > 0 ? Math.abs(((s2.x2 - s2.x1) * ux + (s2.y2 - s2.y1) * uy) / l2) : 1;
        return cos < 0.9 && l2 >= g.width * 0.6;
      }) ||
      (p.arcs > 0 && near.length > 2);
    const kind = swing ? 'door' : along.length ? 'window' : 'opening';
    add({
      wall: g.wall,
      kind,
      offset: g.offset,
      width: g.width,
      confidence: near.length ? 0.75 : 0.55,
    });
  }

  const scaleW = (n: number) => n * k;
  const pt = (q: { x: number; y: number }) => ({ x: q.x * k, y: -q.y * k });
  // DXF y grows upwards; the plan's y grows downwards.
  return {
    source: 'dxf',
    mm_per_unit: mmPerUnit,
    walls: walls.map((w) => ({
      a: pt(w.a),
      b: pt(w.b),
      thickness: scaleW(w.thickness),
      confidence: mmPerUnit ? w.confidence : Math.min(w.confidence, 0.6),
    })),
    openings: openings.map((x) => ({ ...x, offset: scaleW(x.offset), width: scaleW(x.width) })),
    labels: p.texts
      .filter((t) => !/units:|tatva|est\.|^\d/i.test(t.text))
      .map((t) => ({ text: t.text, at: pt(t.at) })),
    warnings,
  };
}
