import { describe, expect, it } from 'vitest';
import { detectSketchWalls, detectWalls } from './detect';
import { readPdfVector, segmentsFromPdfOperators, type PdfOps } from './pdf-vector';

/** G-21: walls from a PDF page's drawn lines (pdf.js 5 operator list shape). */
const OPS: PdfOps = {
  save: 10,
  restore: 11,
  transform: 12,
  constructPath: 91,
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
  closeFillStroke: 26,
  closeEOFillStroke: 27,
};
/** A filled rectangle (a solid wall) as pdf.js 5 path data: move, line, line, line, close. */
const rect = (x: number, y: number, w: number, h: number) => [
  0,
  x,
  y,
  1,
  x + w,
  y,
  1,
  x + w,
  y + h,
  1,
  x,
  y + h,
  4,
];

describe('segmentsFromPdfOperators', () => {
  it('walks paths with the transform stack, keeps straight pieces and skips curves', () => {
    const fn = [OPS.save, OPS.transform, OPS.constructPath, OPS.restore, OPS.constructPath];
    const args = [
      null,
      [2, 0, 0, 2, 10, 0],
      [OPS.fill, [rect(0, 0, 100, 5)], null],
      null,
      [OPS.stroke, [[0, 0, 0, 2, 1, 1, 2, 2, 3, 3, 1, 50, 0]], null],
    ];
    const segs = segmentsFromPdfOperators(fn, args, OPS, [1, 0, 0, 1, 0, 0]);
    // Four sides of the scaled rectangle, then the line after the curve (the curve itself is skipped).
    expect(segs).toHaveLength(5);
    expect(segs[0]).toEqual({ x1: 10, y1: 0, x2: 210, y2: 0 });
    expect(segs[4]).toEqual({ x1: 3, y1: 3, x2: 50, y2: 0 });
  });

  it('ignores paths that are only clips (not painted) and stops at the cap', () => {
    const clip = segmentsFromPdfOperators(
      [OPS.constructPath],
      [[99, [rect(0, 0, 10, 10)], null]],
      OPS,
      [1, 0, 0, 1, 0, 0],
    );
    expect(clip).toHaveLength(0);
    const capped = segmentsFromPdfOperators(
      [OPS.constructPath],
      [[OPS.fill, [rect(0, 0, 10, 10)], null]],
      OPS,
      [1, 0, 0, 1, 0, 0],
      2,
    );
    expect(capped).toHaveLength(2);
  });
});

describe('readPdfVector', () => {
  it('reads a room drawn as four solid walls with a door gap, as "Check this" without a scale', () => {
    // A 1000 x 800 page; walls 8 units thick; the bottom wall is cut for a 60-unit door.
    const paths = [
      rect(100, 100, 600, 8),
      rect(100, 100, 8, 400),
      rect(692, 100, 8, 400),
      rect(100, 492, 250, 8),
      rect(410, 492, 290, 8),
    ];
    const segs = segmentsFromPdfOperators(
      paths.map(() => OPS.constructPath),
      paths.map((p) => [OPS.fill, [p], null]),
      OPS,
      [1, 0, 0, 1, 0, 0],
    );
    const r = readPdfVector(segs, { width: 1000, height: 800 });
    expect(r.mm_per_unit).toBeNull();
    expect(r.walls).toHaveLength(4);
    expect(r.walls.every((w) => Math.abs(w.thickness - 8) < 0.01 && w.confidence <= 0.79)).toBe(
      true,
    );
    expect(r.openings).toEqual([expect.objectContaining({ width: 60 })]);
  });

  it('says so when the page has no wall lines (the picture is read instead)', () => {
    const r = readPdfVector([{ x1: 0, y1: 0, x2: 900, y2: 0 }], { width: 1000, height: 800 });
    expect(r.walls).toHaveLength(0);
    expect(r.warnings[0]).toMatch(/picture of the page is read instead/);
  });
});

describe('sketch mode (G-21 task 3)', () => {
  it('finds a light, thin pencil wall the printed-plan finder misses, at lowered confidence', () => {
    const W = 400;
    const H = 300;
    const data = new Uint8Array(W * H).fill(235);
    for (let y = 150; y < 152; y++) for (let x = 40; x < 360; x++) data[y * W + x] = 140;
    const img = { width: W, height: H, data };
    expect(detectWalls(img)).toHaveLength(0);
    const sketch = detectSketchWalls(img);
    expect(sketch.length).toBeGreaterThanOrEqual(1);
    expect(sketch.every((w) => w.confidence <= 0.7)).toBe(true);
  });
});
