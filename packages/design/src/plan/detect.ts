/**
 * Experimental wall finder for uploaded plans (spec §3.2, D-PS-11). Deterministic image
 * processing, not a learned model, and nothing is sent anywhere: it looks for long, straight,
 * horizontal and vertical runs of dark pixels about as thick as a wall, merges them into wall
 * centre lines, and gives each a confidence from how solid and how long the run is. Every result
 * is provenance `extracted` and must be checked by the person. Diagonal and curved walls are not
 * found.
 */

export interface GreyImage {
  width: number;
  height: number;
  /** One byte per pixel, 0 black to 255 white, row by row. */
  data: Uint8Array | Uint8ClampedArray;
}

export interface DetectedWall {
  /** Pixel coordinates of the centre line ends. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness_px: number;
  confidence: number;
}

export interface DetectOptions {
  /** Darker than this counts as ink (0 to 255). */
  threshold?: number;
  /** Shortest run kept, in pixels. */
  minLengthPx?: number;
  /** Thinnest and thickest band kept, in pixels (thin lines are dimensions and text). */
  minThicknessPx?: number;
  maxThicknessPx?: number;
}

/** RGBA pixels to grey (for a canvas ImageData). */
export function toGrey(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): GreyImage {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    const v = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
    data[i] = Math.round(v * a + 255 * (1 - a));
  }
  return { width, height, data };
}

interface Run {
  /** Row (horizontal) or column (vertical) index. */
  line: number;
  start: number;
  end: number;
}

function runs(img: GreyImage, horizontal: boolean, threshold: number, minLen: number): Run[] {
  const out: Run[] = [];
  const lines = horizontal ? img.height : img.width;
  const len = horizontal ? img.width : img.height;
  for (let l = 0; l < lines; l++) {
    let start = -1;
    let gap = 0;
    for (let i = 0; i <= len; i++) {
      const dark =
        i < len && img.data[horizontal ? l * img.width + i : i * img.width + l]! < threshold;
      if (dark) {
        if (start < 0) start = i;
        gap = 0;
      } else if (start >= 0) {
        // Allow a two-pixel break (scan noise) inside a run.
        if (gap < 2 && i < len) {
          gap++;
          continue;
        }
        const end = i - gap;
        if (end - start >= minLen) out.push({ line: l, start, end });
        start = -1;
        gap = 0;
      }
    }
  }
  return out;
}

/** Stacks runs on neighbouring lines that overlap into bands, one band per wall. */
function bands(
  list: Run[],
  minT: number,
  maxT: number,
  minLen: number,
): { from: number; to: number; start: number; end: number; fill: number }[] {
  const byLine = new Map<number, Run[]>();
  for (const r of list) byLine.set(r.line, [...(byLine.get(r.line) ?? []), r]);
  const open: { from: number; to: number; start: number; end: number; area: number }[] = [];
  const done: typeof open = [];
  const lines = [...byLine.keys()].sort((a, b) => a - b);
  let prev = -10;
  for (const l of lines) {
    if (l !== prev + 1) {
      done.push(...open.splice(0));
    }
    const rs = byLine.get(l)!;
    const used = new Set<number>();
    for (const b of open) {
      const i = rs.findIndex(
        (r, k) =>
          !used.has(k) &&
          Math.min(r.end, b.end) - Math.max(r.start, b.start) >
            0.6 * Math.min(r.end - r.start, b.end - b.start),
      );
      if (i >= 0) {
        const r = rs[i]!;
        used.add(i);
        b.to = l;
        b.start = Math.round((b.start + r.start) / 2);
        b.end = Math.round((b.end + r.end) / 2);
        b.area += r.end - r.start;
      } else {
        b.to = -b.to - 1; // mark closed
      }
    }
    for (let k = open.length - 1; k >= 0; k--)
      if (open[k]!.to < 0) {
        const b = open.splice(k, 1)[0]!;
        b.to = -b.to - 1;
        done.push(b);
      }
    rs.forEach((r, k) => {
      if (!used.has(k))
        open.push({ from: l, to: l, start: r.start, end: r.end, area: r.end - r.start });
    });
    prev = l;
  }
  done.push(...open);
  return done
    .map((b) => ({ ...b, thick: b.to - b.from + 1 }))
    .filter((b) => b.thick >= minT && b.thick <= maxT && b.end - b.start >= minLen)
    .map((b) => ({
      from: b.from,
      to: b.to,
      start: b.start,
      end: b.end,
      fill: Math.min(1, b.area / ((b.end - b.start) * (b.to - b.from + 1))),
    }));
}

export function detectWalls(img: GreyImage, options: DetectOptions = {}): DetectedWall[] {
  const threshold = options.threshold ?? 110;
  const minLen =
    options.minLengthPx ?? Math.max(20, Math.round(Math.min(img.width, img.height) * 0.04));
  const minT = options.minThicknessPx ?? 3;
  const maxT =
    options.maxThicknessPx ?? Math.max(8, Math.round(Math.min(img.width, img.height) * 0.04));
  const out: DetectedWall[] = [];
  const longest = Math.max(img.width, img.height);
  for (const horizontal of [true, false]) {
    for (const b of bands(runs(img, horizontal, threshold, minLen), minT, maxT, minLen)) {
      const mid = (b.from + b.to) / 2;
      const lengthScore = Math.min(1, (b.end - b.start) / (longest * 0.25));
      const confidence = Math.round((0.5 * b.fill + 0.5 * lengthScore) * 100) / 100;
      out.push(
        horizontal
          ? {
              x1: b.start,
              y1: mid,
              x2: b.end,
              y2: mid,
              thickness_px: b.to - b.from + 1,
              confidence,
            }
          : {
              x1: mid,
              y1: b.start,
              x2: mid,
              y2: b.end,
              thickness_px: b.to - b.from + 1,
              confidence,
            },
      );
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 300);
}

/** Pulls wall ends that nearly meet onto one corner (within `tol` pixels), so rooms close. */
export function joinWallEnds(walls: DetectedWall[], tol: number): DetectedWall[] {
  const ws = walls.map((w) => ({ ...w }));
  const vertical = (w: DetectedWall) => Math.abs(w.x1 - w.x2) < Math.abs(w.y1 - w.y2);
  for (const h of ws.filter((w) => !vertical(w))) {
    for (const v of ws.filter(vertical)) {
      const x = v.x1;
      const y = h.y1;
      const nearH = x >= Math.min(h.x1, h.x2) - tol && x <= Math.max(h.x1, h.x2) + tol;
      const nearV = y >= Math.min(v.y1, v.y2) - tol && y <= Math.max(v.y1, v.y2) + tol;
      if (!nearH || !nearV) continue;
      if (Math.abs(h.x1 - x) <= tol) h.x1 = x;
      if (Math.abs(h.x2 - x) <= tol) h.x2 = x;
      if (Math.abs(v.y1 - y) <= tol) v.y1 = y;
      if (Math.abs(v.y2 - y) <= tol) v.y2 = y;
    }
  }
  return ws;
}

/**
 * G-21 task 3: sketch mode, for a photo of a plan drawn by hand. Pencil and pen lines are lighter and
 * thinner than printed walls, and a photo is unevenly lit, so the ink threshold is higher, single
 * lines count as walls, and short wobbly pieces are kept. Confidence is lowered (times 0.7): a sketch
 * reading is expected to land in "Check this" or "Not sure" and to be corrected.
 */
export function sketchDetectOptions(img: Pick<GreyImage, 'width' | 'height'>): DetectOptions {
  const short = Math.min(img.width, img.height);
  return {
    threshold: 160,
    minLengthPx: Math.max(15, Math.round(short * 0.03)),
    minThicknessPx: 1,
    maxThicknessPx: Math.max(10, Math.round(short * 0.05)),
  };
}

export const SKETCH_CONFIDENCE_FACTOR = 0.7;

/** Walls from a sketch photo: the wall finder with sketch options, lowered confidence. */
export function detectSketchWalls(img: GreyImage): DetectedWall[] {
  return detectWalls(img, sketchDetectOptions(img)).map((w) => ({
    ...w,
    confidence: Math.round(w.confidence * SKETCH_CONFIDENCE_FACTOR * 100) / 100,
  }));
}
