import {
  joinWallPiecesWithGaps,
  mergeCollinear,
  pairWalls,
  type PlanReading,
  type ReadLabel,
  type ReadSeg,
} from './reading';

/**
 * G-21 task 2: walls from the drawn lines of a PDF page (a CAD export), before falling back to the
 * raster wall finder. The caller (web, pdf.js `getOperatorList`) passes the page's operators; this
 * walks them with the transform stack and collects straight path pieces from strokes and fills.
 * Curves are skipped (curved walls come out as a gap to trace). No text is read as a dimension: page
 * words are room-name hints only. The page has no scale, so `mm_per_unit` is null and the person sets
 * it; thickness and length limits are taken from the page size until then.
 */
export interface PdfOps {
  save: number;
  restore: number;
  transform: number;
  constructPath: number;
  stroke: number;
  closeStroke: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
  closeFillStroke: number;
  closeEOFillStroke: number;
}

/** pdf.js 5 path data codes (`DrawOPS`). */
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: M, x: number, y: number) => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

/**
 * Straight pieces in viewport space (`viewport` is the pdf.js viewport transform, so the pieces line
 * up with the drawn page image). Bounded: at most `maxSegments` pieces.
 */
export function segmentsFromPdfOperators(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PdfOps,
  viewport: M,
  maxSegments = 100_000,
): ReadSeg[] {
  const out: ReadSeg[] = [];
  const stack: M[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const painting = new Set([
    ops.stroke,
    ops.closeStroke,
    ops.fill,
    ops.eoFill,
    ops.fillStroke,
    ops.eoFillStroke,
    ops.closeFillStroke,
    ops.closeEOFillStroke,
  ]);
  for (let i = 0; i < fnArray.length && out.length < maxSegments; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | null;
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === ops.transform && args && args.length === 6) ctm = mul(ctm, args as M);
    else if (fn === ops.constructPath && args) {
      const [paint, data] = args as [number, ArrayLike<number>[] | ArrayLike<number> | null];
      if (!painting.has(paint)) continue;
      const path = Array.isArray(data) ? data[0] : data;
      if (!path) continue;
      const m = mul(viewport, ctm);
      let start: { x: number; y: number } | null = null;
      let cur: { x: number; y: number } | null = null;
      for (let k = 0; k < path.length && out.length < maxSegments;) {
        const code = path[k++];
        if (code === MOVE) {
          cur = apply(m, path[k]!, path[k + 1]!);
          start = cur;
          k += 2;
        } else if (code === LINE) {
          const p = apply(m, path[k]!, path[k + 1]!);
          if (cur) out.push({ x1: cur.x, y1: cur.y, x2: p.x, y2: p.y });
          cur = p;
          k += 2;
        } else if (code === CURVE) {
          cur = apply(m, path[k + 4]!, path[k + 5]!);
          k += 6;
        } else if (code === QUAD) {
          cur = apply(m, path[k + 2]!, path[k + 3]!);
          k += 4;
        } else if (code === CLOSE) {
          if (cur && start && (cur.x !== start.x || cur.y !== start.y))
            out.push({ x1: cur.x, y1: cur.y, x2: start.x, y2: start.y });
          cur = start;
        } else break;
      }
    }
  }
  return out;
}

/** The page's lines as a plan reading, in the page image's pixels (the person sets the scale next). */
export function readPdfVector(
  segs: readonly ReadSeg[],
  page: { width: number; height: number },
  labels: ReadLabel[] = [],
): PlanReading {
  const long = Math.max(page.width, page.height);
  // On a printed house plan, walls are a few tenths of a per cent to about one and a half per cent of
  // the sheet's long edge thick, and at least two per cent long (estimates set at build, checked on
  // the fixtures; calibrated later through the spatial calibration page).
  const merged = mergeCollinear(segs, long * 0.001);
  const paired = pairWalls(merged, {
    minThickness: long * 0.002,
    maxThickness: long * 0.015,
    minLength: long * 0.02,
  });
  const { walls, gaps } = joinWallPiecesWithGaps(paired, long * 0.06, long * 0.002);
  const warnings: string[] = [];
  if (!walls.length)
    warnings.push(
      'No walls were found in the drawn lines of this page. The picture of the page is read instead.',
    );
  return {
    source: 'pdf_vector',
    mm_per_unit: null,
    // Without a scale the reading is at most "Check this".
    walls: walls.map((w) => ({ ...w, confidence: Math.min(w.confidence, 0.79) })),
    openings: gaps
      .filter((g) => g.width >= long * 0.01)
      .map((g) => ({
        wall: g.wall,
        kind: 'opening',
        offset: g.offset,
        width: g.width,
        confidence: 0.5,
      })),
    labels,
    warnings,
  };
}
