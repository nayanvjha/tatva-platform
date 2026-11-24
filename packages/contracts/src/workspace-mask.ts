import type { MaskPart, MaskSelection } from './workspace';

/**
 * ARD 09 (P09, D-ARD-10): the one mask geometry the worker, the API and both clients share. Pure:
 * no I/O, no image library. A selection is a list of parts in normalised image coordinates (0 to 1
 * of the base display's width and height), painted in order: `paint` adds to the mask, `erase`
 * removes from it. Brush widths are a share of the picture's short edge.
 *
 * The canonical stored mask (`files.purpose = 'ai_mask'`) is a single-channel 8-bit PNG at the base
 * display's size, white 255 = edit, black 0 = keep. The worker renders `selectionToSvg` with sharp
 * and thresholds it at 128, so every pixel is 0 or 255.
 */

export interface MaskBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SelectionIssue {
  path: string;
  rule: 'mask_empty' | 'out_of_range' | 'too_many_parts' | 'segment_unknown';
}

/** A segment part is drawn from its stored mask; the caller gives its picture and bounds. */
export interface SegmentLookup {
  /** A data URI (or any href the SVG renderer reads) of the segment's canonical mask. */
  href?: (part: Extract<MaskPart, { kind: 'segment' }>) => string | null;
  bounds?: (part: Extract<MaskPart, { kind: 'segment' }>) => MaskBounds | null;
  /** Whether a normalised point is inside the segment (the hit grid), for coverage. */
  hit?: (part: Extract<MaskPart, { kind: 'segment' }>, x: number, y: number) => boolean;
}

/** Parts of a selection in paint order (a single part, or a composite's parts). */
export function selectionParts(selection: MaskSelection): MaskPart[] {
  return selection.kind === 'composite' ? selection.parts : [selection];
}

const inUnit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

function partPaints(part: MaskPart): boolean {
  switch (part.kind) {
    case 'brush':
      return part.strokes.some((s) => s.mode === 'paint' && s.points.length >= 2);
    case 'box':
      return part.mode === 'paint' && part.w > 0 && part.h > 0;
    case 'lasso':
      return part.mode === 'paint' && polygonArea(part.points) > 0;
    case 'segment':
      return true;
  }
}

function polygonArea(points: readonly (readonly [number, number])[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[(i + 1) % points.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
}

/**
 * Structural checks beyond the schema: coordinates inside 0 to 1 (a box must also end inside the
 * picture), and at least one part that paints something. `mask_empty` also covers a selection whose
 * paint is all erased again (estimated on a grid by `coverageEstimate`).
 */
export function validateSelection(
  selection: MaskSelection,
  opts: { aspect?: number; lookup?: SegmentLookup } = {},
): SelectionIssue[] {
  const issues: SelectionIssue[] = [];
  const parts = selectionParts(selection);
  if (parts.length > 20) issues.push({ path: '$.selection.parts', rule: 'too_many_parts' });
  parts.forEach((p, i) => {
    const path = selection.kind === 'composite' ? `$.selection.parts[${i}]` : '$.selection';
    const bad =
      p.kind === 'brush'
        ? p.strokes.some((s) => s.points.some(([x, y]) => !inUnit(x) || !inUnit(y)))
        : p.kind === 'box'
          ? ![p.x, p.y, p.w, p.h].every(inUnit) || p.x + p.w > 1 + 1e-9 || p.y + p.h > 1 + 1e-9
          : p.kind === 'lasso'
            ? p.points.some(([x, y]) => !inUnit(x) || !inUnit(y))
            : false;
    if (bad) issues.push({ path, rule: 'out_of_range' });
  });
  if (issues.length) return issues;
  if (!parts.some(partPaints) || coverageEstimate(selection, opts) === 0) {
    issues.push({ path: '$.selection', rule: 'mask_empty' });
  }
  return issues;
}

const fmt = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Number.isInteger(r) ? String(r) : r.toFixed(3).replace(/0+$/, '');
};

/**
 * The selection as an SVG at `width` x `height`: a black background, then each part in order,
 * paint in white and erase in black. Brush strokes are round-capped polylines whose width is the
 * stroke's share of the short edge; a stroke of one point pair is a dot. Segment parts are drawn
 * from `lookup.href` (an `<image>` of the stored mask, paint white), or skipped when absent.
 */
export function selectionToSvg(
  selection: MaskSelection,
  width: number,
  height: number,
  lookup: SegmentLookup = {},
): string {
  const short = Math.min(width, height);
  const colour = (mode: 'paint' | 'erase') => (mode === 'paint' ? '#ffffff' : '#000000');
  const body: string[] = [];
  for (const part of selectionParts(selection)) {
    switch (part.kind) {
      case 'brush':
        for (const s of part.strokes) {
          const pts = s.points.map(([x, y]) => `${fmt(x * width)},${fmt(y * height)}`).join(' ');
          body.push(
            `<polyline points="${pts}" fill="none" stroke="${colour(s.mode)}" stroke-width="${fmt(
              Math.max(1, s.width * short),
            )}" stroke-linecap="round" stroke-linejoin="round"/>`,
          );
        }
        break;
      case 'box':
        body.push(
          `<rect x="${fmt(part.x * width)}" y="${fmt(part.y * height)}" width="${fmt(
            part.w * width,
          )}" height="${fmt(part.h * height)}" fill="${colour(part.mode)}"/>`,
        );
        break;
      case 'lasso':
        body.push(
          `<polygon points="${part.points
            .map(([x, y]) => `${fmt(x * width)},${fmt(y * height)}`)
            .join(' ')}" fill="${colour(part.mode)}"/>`,
        );
        break;
      case 'segment': {
        const href = lookup.href?.(part) ?? null;
        if (href) {
          body.push(
            `<image x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" href="${href}"/>`,
          );
        }
        break;
      }
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#000000"/>${body.join('')}</svg>`
  );
}

/** The box around every painted part (erase parts do not shrink it), or null when nothing paints. */
export function selectionBounds(
  selection: MaskSelection,
  opts: { aspect?: number; lookup?: SegmentLookup } = {},
): MaskBounds | null {
  const aspect = opts.aspect ?? 4 / 3;
  let b: MaskBounds | null = null;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const c = (v: number) => Math.min(1, Math.max(0, v));
    const n = { x0: c(x0), y0: c(y0), x1: c(x1), y1: c(y1) };
    b = b
      ? {
          x0: Math.min(b.x0, n.x0),
          y0: Math.min(b.y0, n.y0),
          x1: Math.max(b.x1, n.x1),
          y1: Math.max(b.y1, n.y1),
        }
      : n;
  };
  for (const part of selectionParts(selection)) {
    if (part.kind === 'brush') {
      for (const s of part.strokes) {
        if (s.mode !== 'paint') continue;
        // Half the width in each axis (the width is a share of the short edge).
        const hx = (s.width / 2) * (aspect >= 1 ? 1 / aspect : 1);
        const hy = (s.width / 2) * (aspect >= 1 ? 1 : aspect);
        const xs = s.points.map((p) => p[0]);
        const ys = s.points.map((p) => p[1]);
        add(Math.min(...xs) - hx, Math.min(...ys) - hy, Math.max(...xs) + hx, Math.max(...ys) + hy);
      }
    } else if (part.kind === 'box') {
      if (part.mode === 'paint' && part.w > 0 && part.h > 0)
        add(part.x, part.y, part.x + part.w, part.y + part.h);
    } else if (part.kind === 'lasso') {
      if (part.mode !== 'paint') continue;
      const xs = part.points.map((p) => p[0]);
      const ys = part.points.map((p) => p[1]);
      add(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    } else {
      const sb = opts.lookup?.bounds?.(part);
      if (sb) add(sb.x0, sb.y0, sb.x1, sb.y1);
    }
  }
  return b;
}

function insidePolygon(x: number, y: number, pts: readonly (readonly [number, number])[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (px, py) to the segment (ax, ay)-(bx, by), all in the same units. */
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Whether a normalised point ends painted after every part in order. Distances are measured with
 * the short edge as 1, so a brush width means the same on a wide or a tall picture.
 */
export function selectionCovers(
  selection: MaskSelection,
  x: number,
  y: number,
  opts: { aspect?: number; lookup?: SegmentLookup; minHalfWidth?: number } = {},
): boolean {
  const aspect = opts.aspect ?? 4 / 3;
  const sx = aspect >= 1 ? aspect : 1;
  const sy = aspect >= 1 ? 1 : 1 / aspect;
  let on = false;
  for (const part of selectionParts(selection)) {
    let hit = false;
    let mode: 'paint' | 'erase' = 'paint';
    if (part.kind === 'box') {
      mode = part.mode;
      hit = x >= part.x && x <= part.x + part.w && y >= part.y && y <= part.y + part.h;
    } else if (part.kind === 'lasso') {
      mode = part.mode;
      hit = insidePolygon(x, y, part.points);
    } else if (part.kind === 'segment') {
      hit = opts.lookup?.hit?.(part, x, y) ?? false;
    } else {
      for (const s of part.strokes) {
        const half = Math.max(s.width / 2, opts.minHalfWidth ?? 0);
        let near = false;
        for (let k = 0; k < s.points.length - 1 && !near; k++) {
          const [ax, ay] = s.points[k]!;
          const [bx, by] = s.points[k + 1]!;
          near = segmentDistance(x * sx, y * sy, ax * sx, ay * sy, bx * sx, by * sy) <= half;
        }
        if (near) on = s.mode === 'paint';
      }
      continue;
    }
    if (hit) on = mode === 'paint';
  }
  return on;
}

/**
 * The share of the picture the selection covers (0 to 1), sampled on a `grid` x `grid` lattice of
 * cell centres. An estimate for the screens and the API's scope rules; the worker measures the real
 * raster. Thin strokes count at least half a cell wide so a fine line is never "empty".
 */
export function coverageEstimate(
  selection: MaskSelection,
  opts: { aspect?: number; lookup?: SegmentLookup; grid?: number } = {},
): number {
  const grid = opts.grid ?? 96;
  const aspect = opts.aspect ?? 4 / 3;
  const cell = 1 / grid / Math.min(aspect >= 1 ? 1 : aspect, aspect >= 1 ? aspect : 1);
  let n = 0;
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      if (
        selectionCovers(selection, (i + 0.5) / grid, (j + 0.5) / grid, {
          ...opts,
          minHalfWidth: cell * 0.75,
        })
      )
        n += 1;
    }
  }
  return n / (grid * grid);
}

// ---- segment hit grid --------------------------------------------------------------------------

/** Columns of every segment hit grid (prompt 09 E.AI.8). */
export const HIT_GRID_COLS = 96;

/**
 * A run-length encoded downsample of a segment mask: `rows` x `cols` cells read row by row,
 * `runs` alternate off and on starting with off (a first run of 0 means the first cell is on).
 */
export interface HitGrid {
  cols: number;
  rows: number;
  runs: number[];
}

export function encodeHitGrid(
  bits: ArrayLike<number | boolean>,
  cols: number,
  rows: number,
): HitGrid {
  const runs: number[] = [];
  let current = false;
  let count = 0;
  for (let i = 0; i < cols * rows; i++) {
    const v = Boolean(bits[i]);
    if (v === current) count += 1;
    else {
      runs.push(count);
      current = v;
      count = 1;
    }
  }
  runs.push(count);
  return { cols, rows, runs };
}

export function decodeHitGrid(grid: HitGrid): Uint8Array {
  const out = new Uint8Array(grid.cols * grid.rows);
  let at = 0;
  let on = false;
  for (const r of grid.runs) {
    if (on) out.fill(1, at, Math.min(out.length, at + r));
    at += r;
    on = !on;
  }
  return out;
}

/** Whether a normalised point falls in an "on" cell of the grid. */
export function hitTest(grid: HitGrid, x: number, y: number, decoded?: Uint8Array): boolean {
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return false;
  const bits = decoded ?? decodeHitGrid(grid);
  const c = Math.min(grid.cols - 1, Math.floor(x * grid.cols));
  const r = Math.min(grid.rows - 1, Math.floor(y * grid.rows));
  return bits[r * grid.cols + c] === 1;
}

/** Rows for a 96-column grid of a picture with this aspect (width over height), at least 1. */
export function hitGridRows(aspect: number, cols = HIT_GRID_COLS): number {
  return Math.max(1, Math.round(cols / aspect));
}
