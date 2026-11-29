import { EDGE_MIN_MAGNITUDE, edgeMap, round, sobel } from './edge';
import type { GreyRaster } from './raster';

/**
 * IE-M5 step 3 (code only): does a picture keep the plan's walls and openings where the plan's
 * line drawing puts them? The reference is the visible-mode line drawing of the same camera
 * (`sceneLineImage` in `@tatva/design`, passed here as plain lines so this package does not depend
 * on the design package). For each kind of line, `recall` is the share of points along the
 * reference lines that have a picture edge within `tolerance_px` whose direction runs along the
 * line (its gradient within `angle_deg` of the line's normal).
 *
 * A busy picture has edges everywhere, so recall alone can pass by chance. `shifted_recall` is the
 * same measure for the reference moved by `SHIFT_FACTOR` times the tolerance in eight directions,
 * averaged: the score a wrongly placed drawing would get on this picture. Read the two together;
 * only the gap between them says the picture follows the plan.
 *
 * This file sets no pass mark. Doc 07 step 4: the share of runs that must pass is to be agreed with
 * the founder. The defaults below are Tatva estimates, to be tuned on real benchmark runs.
 */
export const LINE_ALIGN_METHOD = 'line_align_v1';
/** Estimate: 3 px at the 256 px work width, about 1.2 percent of the picture width. */
export const LINE_ALIGN_TOLERANCE_PX = 3;
/** Estimate: a picture edge counts for a line when it runs within 30 degrees of the line. */
export const LINE_ALIGN_ANGLE_DEG = 30;
/** The chance baseline moves the reference by this many tolerances. */
export const SHIFT_FACTOR = 6;
/** The kinds scored by default: the fixed structure a design must not move. */
export const LINE_ALIGN_KINDS = ['wall', 'opening'] as const;

export interface ReferenceLine {
  kind: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface LineAlignmentOptions {
  /** The size of the drawing the lines are in; the picture must have the same aspect ratio. */
  reference_width_px: number;
  reference_height_px: number;
  tolerance_px?: number;
  angle_deg?: number;
  kinds?: readonly string[];
}

export interface KindAlignment {
  /** Points along the reference lines that fall inside the picture. */
  samples: number;
  recall: number;
  shifted_recall: number;
}

export interface LineAlignment {
  method_version: string;
  tolerance_px: number;
  angle_deg: number;
  /** Null for a kind with no reference line in the picture (nothing to score, not a pass). */
  kinds: Record<string, KindAlignment | null>;
}

interface Sample {
  x: number;
  y: number;
  /** Unit normal of the line. */
  nx: number;
  ny: number;
}

function scaled(lines: readonly ReferenceLine[], kind: string, sx: number, sy: number): Sample[] {
  const out: Sample[] = [];
  for (const l of lines) {
    if (l.kind !== kind) continue;
    const x1 = l.x1 * sx;
    const y1 = l.y1 * sy;
    const x2 = l.x2 * sx;
    const y2 = l.y2 * sy;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1) continue;
    const n = Math.ceil(len);
    const nx = -(y2 - y1) / len;
    const ny = (x2 - x1) / len;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      out.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t, nx, ny });
    }
  }
  return out;
}

/** Line alignment of a picture with a reference drawing (see the file comment). */
export function lineAlignment(
  lines: readonly ReferenceLine[],
  picture: GreyRaster,
  opts: LineAlignmentOptions,
): LineAlignment {
  const { width: w, height: h } = picture;
  const refAspect = opts.reference_width_px / opts.reference_height_px;
  if (Math.abs(refAspect - w / h) > 0.01 * refAspect) throw new Error('aspect_mismatch');
  const tol = opts.tolerance_px ?? LINE_ALIGN_TOLERANCE_PX;
  const angle = opts.angle_deg ?? LINE_ALIGN_ANGLE_DEG;
  const cosMin = Math.cos((angle * Math.PI) / 180);
  const sx = w / opts.reference_width_px;
  const sy = h / opts.reference_height_px;
  const edges = edgeMap(picture);
  const { gx, gy, mag } = sobel(picture);
  const r = Math.ceil(tol);

  const matches = (px: number, py: number, nx: number, ny: number): boolean | null => {
    const x0 = Math.round(px);
    const y0 = Math.round(py);
    if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return null;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > tol * tol) continue;
        const x = x0 + dx;
        const y = y0 + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const p = y * w + x;
        const m = mag[p]!;
        if (!edges[p] || m < EDGE_MIN_MAGNITUDE) continue;
        // The gradient runs across an edge, so it lines up with the normal of a matching line.
        if (Math.abs((gx[p]! * nx + gy[p]! * ny) / m) >= cosMin) return true;
      }
    return false;
  };
  const recallOf = (samples: Sample[], ox: number, oy: number): number | null => {
    let hit = 0;
    let n = 0;
    for (const s of samples) {
      const m = matches(s.x + ox, s.y + oy, s.nx, s.ny);
      if (m === null) continue;
      n++;
      if (m) hit++;
    }
    return n === 0 ? null : hit / n;
  };

  const shift = SHIFT_FACTOR * tol;
  const offsets: [number, number][] = [];
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    offsets.push([Math.round(Math.cos(a) * shift), Math.round(Math.sin(a) * shift)]);
  }
  const kinds: Record<string, KindAlignment | null> = {};
  for (const kind of opts.kinds ?? LINE_ALIGN_KINDS) {
    const samples = scaled(lines, kind, sx, sy);
    const inside = samples.filter((s) => s.x >= 0 && s.y >= 0 && s.x < w - 0.5 && s.y < h - 0.5);
    const recall = recallOf(inside, 0, 0);
    if (recall === null) {
      kinds[kind] = null;
      continue;
    }
    const shifted = offsets
      .map(([ox, oy]) => recallOf(inside, ox, oy))
      .filter((v): v is number => v !== null);
    kinds[kind] = {
      samples: inside.length,
      recall: round(recall),
      shifted_recall: round(
        shifted.length ? shifted.reduce((a, b) => a + b, 0) / shifted.length : 0,
      ),
    };
  }
  return { method_version: LINE_ALIGN_METHOD, tolerance_px: tol, angle_deg: angle, kinds };
}

/**
 * The lines drawn dark on a light picture (2 px wide), scaled from the reference size. The control
 * for `lineAlignment` (the drawing itself must score close to 1) and a reference raster for a later
 * image request.
 */
export function rasteriseLines(
  lines: readonly ReferenceLine[],
  width: number,
  height: number,
  reference?: { width_px: number; height_px: number },
): GreyRaster {
  const sx = reference ? width / reference.width_px : 1;
  const sy = reference ? height / reference.height_px : 1;
  const data = new Uint8Array(width * height).fill(255);
  for (const l of lines) {
    const x1 = l.x1 * sx;
    const y1 = l.y1 * sy;
    const x2 = l.x2 * sx;
    const y2 = l.y2 * sy;
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let i = 0; i <= n; i++) {
      const cx = x1 + ((x2 - x1) * i) / n;
      const cy = y1 + ((y2 - y1) * i) / n;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ] as const) {
        const x = Math.floor(cx - 0.5) + dx;
        const y = Math.floor(cy - 0.5) + dy;
        if (x >= 0 && y >= 0 && x < width && y < height) data[y * width + x] = 0;
      }
    }
  }
  return { width, height, data };
}
