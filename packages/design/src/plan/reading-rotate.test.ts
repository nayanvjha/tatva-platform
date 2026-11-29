import { describe, expect, it } from 'vitest';
import {
  dominantWallAngle,
  rotateReading,
  straightenReading,
  type PlanReading,
  type ReadWall,
} from './reading';

/** G-21 gap: the rotate step for drawings read at an angle. */
const wall = (a: [number, number], b: [number, number], thickness = 230): ReadWall => ({
  a: { x: a[0], y: a[1] },
  b: { x: b[0], y: b[1] },
  thickness,
  confidence: 0.9,
});
const boxReading = (): PlanReading => ({
  source: 'dxf',
  mm_per_unit: 1,
  walls: [
    wall([0, 0], [4000, 0]),
    wall([4000, 0], [4000, 3000]),
    wall([4000, 3000], [0, 3000]),
    wall([0, 3000], [0, 0]),
  ],
  openings: [{ wall: 0, kind: 'door', offset: 1000, width: 900, confidence: 0.8 }],
  labels: [{ text: 'Bedroom', at: { x: 2000, y: 1500 } }],
  warnings: [],
});
const len = (w: ReadWall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

describe('dominant wall angle', () => {
  it('is 0 for a straight drawing and the lean for a turned one, walls at right angles agreeing', () => {
    expect(dominantWallAngle(boxReading().walls)).toBe(0);
    expect(dominantWallAngle(rotateReading(boxReading(), 12).walls)).toBeCloseTo(12, 6);
    expect(dominantWallAngle(rotateReading(boxReading(), -30).walls)).toBeCloseTo(-30, 6);
    // 100 degrees leans the same as 10 (a quarter turn plus 10).
    expect(dominantWallAngle(rotateReading(boxReading(), 100).walls)).toBeCloseTo(10, 6);
  });

  it('weights walls by length, so a short odd wall does not win', () => {
    const walls = [...boxReading().walls, wall([500, 500], [800, 800])];
    expect(Math.abs(dominantWallAngle(walls)!)).toBeLessThan(1);
  });

  it('is null with no walls with a length', () => {
    expect(dominantWallAngle([])).toBeNull();
    expect(dominantWallAngle([wall([5, 5], [5, 5])])).toBeNull();
  });
});

describe('rotate and straighten a reading', () => {
  it('quarter turns are exact: four give the same reading, right then left too', () => {
    const r = boxReading();
    let t = r;
    for (let i = 0; i < 4; i++) t = rotateReading(t, 90);
    expect(t).toEqual(r);
    expect(rotateReading(rotateReading(r, 90), -90)).toEqual(r);
    const q = rotateReading(r, 90);
    // A 4,000 by 3,000 box turned a quarter is 3,000 by 4,000 about the same middle.
    const xs = q.walls.flatMap((w) => [w.a.x, w.b.x]);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(3000);
    expect(q.labels[0]!.at).toEqual({ x: 2000, y: 1500 });
  });

  it('keeps lengths, thickness, openings and confidence', () => {
    const r = boxReading();
    const t = rotateReading(r, 17);
    t.walls.forEach((w, i) => {
      expect(len(w)).toBeCloseTo(len(r.walls[i]!), 6);
      expect(w.thickness).toBe(r.walls[i]!.thickness);
      expect(w.confidence).toBe(r.walls[i]!.confidence);
    });
    expect(t.openings).toEqual(r.openings);
  });

  it('straighten turns a leaning drawing back onto the axes, and leaves a straight one alone', () => {
    const leaning = rotateReading(boxReading(), 8);
    const s = straightenReading(leaning);
    expect(s.turned_deg).toBeCloseTo(-8, 6);
    expect(Math.abs(dominantWallAngle(s.reading.walls)!)).toBeLessThan(1e-6);
    for (const w of s.reading.walls) {
      const horizontal = Math.abs(w.b.y - w.a.y) < 1e-6;
      const vertical = Math.abs(w.b.x - w.a.x) < 1e-6;
      expect(horizontal || vertical).toBe(true);
    }
    const straight = boxReading();
    expect(straightenReading(straight)).toEqual({ reading: straight, turned_deg: 0 });
  });
});
