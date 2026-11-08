import { describe, expect, it } from 'vitest';
import {
  classifySegments,
  compareIds,
  convexHull,
  cornerAngles,
  isConvex,
  lineIntersection,
  orient,
  polygonMinWidth,
  selfIntersects,
  simplifyPolygon,
  VertexIndex,
} from './robust';

const P = (x: number, y: number) => ({ x, y });

describe('orient (DS-013)', () => {
  it('reads left, right and on, with a tolerance that is a distance', () => {
    expect(orient(P(0, 0), P(10, 0), P(5, 1))).toBe(1);
    expect(orient(P(0, 0), P(10, 0), P(5, -1))).toBe(-1);
    expect(orient(P(0, 0), P(10, 0), P(5, 0))).toBe(0);
    // 1.5 mm off a long segment and a short one: the same answer, because the test is a distance.
    expect(orient(P(0, 0), P(100_000, 0), P(50_000, 1.5), 2)).toBe(0);
    expect(orient(P(0, 0), P(10, 0), P(5, 1.5), 2)).toBe(0);
    expect(orient(P(0, 0), P(100_000, 0), P(50_000, 2.5), 2)).toBe(1);
  });
});

describe('classifySegments (DS-013)', () => {
  it('finds no meeting for apart segments', () => {
    expect(classifySegments(P(0, 0), P(1000, 0), P(0, 100), P(1000, 100), 2).kind).toBe('none');
    expect(classifySegments(P(0, 0), P(1000, 0), P(2000, 0), P(3000, 0), 2).kind).toBe('none');
  });

  it('finds a crossing point with distances along each', () => {
    const r = classifySegments(P(0, 0), P(1000, 1000), P(0, 1000), P(1000, 0), 2);
    expect(r.kind).toBe('point');
    if (r.kind !== 'point') return;
    expect(r.t).toBeCloseTo(Math.SQRT2 * 500, 6);
    expect(r.u).toBeCloseTo(Math.SQRT2 * 500, 6);
  });

  it('finds a touch for an end on, or within tolerance of, the other segment', () => {
    const t = classifySegments(P(500, 0), P(500, 1000), P(0, 0), P(1000, 0), 2);
    expect(t).toEqual({ kind: 'touch', t: 0, u: 500 });
    // 1.5 mm short at a 30 degree approach still touches; 3 mm short does not.
    const dir = { x: Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6) };
    const near = classifySegments(
      P(0, -1.5),
      P(-dir.x * 2000, -1.5 - dir.y * 2000),
      P(-3000, 0),
      P(3000, 0),
      2,
    );
    expect(near.kind).toBe('touch');
    const far = classifySegments(
      P(0, -3),
      P(-dir.x * 2000, -3 - dir.y * 2000),
      P(-3000, 0),
      P(3000, 0),
      2,
    );
    expect(far.kind).toBe('none');
  });

  it('finds an overlap for collinear segments sharing a span, measured as a distance', () => {
    const r = classifySegments(P(0, 0), P(4000, 0), P(1000, 1), P(6000, 1), 2);
    expect(r.kind).toBe('overlap');
    if (r.kind !== 'overlap') return;
    expect(r.t0).toBeCloseTo(1000, 6);
    expect(r.t1).toBeCloseTo(4000, 6);
    expect(r.u0).toBeCloseTo(0, 6);
    expect(r.u1).toBeCloseTo(3000, 6);
    // End to end on one line is a touch, not an overlap.
    expect(classifySegments(P(0, 0), P(1000, 0), P(1000, 0), P(2000, 0), 2).kind).toBe('touch');
  });

  it('treats near-parallel walls 1 mm apart over 5 m as collinear (no angle test)', () => {
    const r = classifySegments(P(0, 0), P(5000, 0), P(0, 1), P(5000, 0), 2);
    expect(r.kind).toBe('overlap');
  });
});

describe('VertexIndex (DS-013)', () => {
  it('merges points 0.4 mm apart either side of a half millimetre', () => {
    const v = new VertexIndex(2);
    const a = v.add(P(100.3, 50));
    const b = v.add(P(100.7, 50));
    expect(a).toBe(b);
    expect(v.points[a]).toEqual(P(100.3, 50));
  });

  it('keeps the first point inserted and joins the nearest vertex', () => {
    const v = new VertexIndex(2);
    const a = v.add(P(0, 0));
    const b = v.add(P(3, 0));
    expect(v.add(P(1.8, 0))).toBe(b);
    expect(v.add(P(1.2, 0))).toBe(a);
    expect(v.points).toEqual([P(0, 0), P(3, 0)]);
    expect(new Set(v.keys).size).toBe(2);
  });

  it('gives the same vertices for the same insertion order (deterministic)', () => {
    const pts = Array.from({ length: 200 }, (_, i) => P((i * 37) % 101, (i * 53) % 97));
    const run = () => {
      const v = new VertexIndex(2);
      return pts.map((p) => v.add(p));
    };
    expect(run()).toEqual(run());
  });
});

describe('polygon measures (DS-013)', () => {
  it('gives the least caliper width of a rotated rectangle', () => {
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const rect = [
      P(0, 0),
      P(4000 * c, 4000 * s),
      P(4000 * c - 3000 * s, 4000 * s + 3000 * c),
      P(-3000 * s, 3000 * c),
    ];
    expect(polygonMinWidth(rect)).toBeCloseTo(3000, 6);
    expect(cornerAngles(rect).every((a) => Math.abs(a - 90) < 1e-9)).toBe(true);
  });

  it('simplifies with a tolerance relative to the chord', () => {
    const poly = [P(0, 0), P(2000, 0.6), P(4000, 0), P(4000, 3000), P(0, 3000)];
    expect(simplifyPolygon(poly)).toHaveLength(4);
    const kept = [P(0, 0), P(2000, 5), P(4000, 0), P(4000, 3000), P(0, 3000)];
    expect(simplifyPolygon(kept)).toHaveLength(5);
  });

  it('knows convex, hull and self-intersection', () => {
    const L = [P(0, 0), P(4000, 0), P(4000, 2000), P(2000, 2000), P(2000, 4000), P(0, 4000)];
    expect(isConvex(L)).toBe(false);
    expect(convexHull(L)).toHaveLength(5);
    expect(selfIntersects(L)).toBe(false);
    expect(selfIntersects([P(0, 0), P(1000, 1000), P(1000, 0), P(0, 1000)])).toBe(true);
  });

  it('meets lines unless they are within a degree of parallel', () => {
    expect(lineIntersection(P(0, 0), P(1, 0), P(500, -100), P(0, 1))).toEqual(P(500, 0));
    expect(lineIntersection(P(0, 0), P(1, 0), P(0, 10), P(1, 0.01))).toBeNull();
  });

  it('orders ids naturally', () => {
    expect(['w10', 'w2', 'w1', 'n3'].sort(compareIds)).toEqual(['n3', 'w1', 'w2', 'w10']);
  });
});
