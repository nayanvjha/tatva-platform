import { describe, expect, it } from 'vitest';
import { furnitureFootprint } from './clearance';
import { modelPlacement, modelSizeMismatch, placePoint } from './models';

// A sofa 2,000 wide, 900 deep and 800 high (width differs from depth, so a wrong turn shows).
const piece = (rotation_deg: number, elevation_mm = 0) => ({
  x_mm: 2000,
  y_mm: 1500,
  rotation_deg,
  elevation_mm,
  size: { width_mm: 2000, depth_mm: 900, height_mm: 800 },
});

// A model in metres that is off-centre, lifted and a different size from the piece.
const bounds = { min: { x: -0.4, y: 0.1, z: -0.2 }, max: { x: 1.2, y: 0.9, z: 0.6 } };

describe('W2.09 model placement (AC-01)', () => {
  it.each([0, 90, 180, 270])(
    'rotation %i: the model corner at its back left lands on the footprint corner',
    (deg) => {
      const f = piece(deg);
      const t = modelPlacement(f, bounds)!;
      const foot = furnitureFootprint(f);
      // Footprint corner 0 is local (-w/2, -d/2): left and away from the front (+y is the front).
      // In the model that is min x and min z (front is +Z). Corner 2 is (+w/2, +d/2).
      const a = placePoint({ x: bounds.min.x, y: bounds.min.y, z: bounds.min.z }, t);
      const c = placePoint({ x: bounds.max.x, y: bounds.max.y, z: bounds.max.z }, t);
      expect(a.x * 1000).toBeCloseTo(foot[0]!.x, 6);
      expect(a.z * 1000).toBeCloseTo(foot[0]!.y, 6);
      expect(c.x * 1000).toBeCloseTo(foot[2]!.x, 6);
      expect(c.z * 1000).toBeCloseTo(foot[2]!.y, 6);
      // Bottom on the floor, top at the piece's height (within 1 mm).
      expect(a.y * 1000).toBeCloseTo(0, 6);
      expect(c.y * 1000).toBeCloseTo(800, 6);
    },
  );

  it('the model front faces the plan front of the piece', () => {
    const f = piece(90);
    const t = modelPlacement(f, bounds)!;
    const foot = furnitureFootprint(f);
    // Model front centre (+Z face) matches the middle of footprint edge 2 to 3 (local +y side).
    const front = placePoint({ x: 0.4, y: 0.1, z: bounds.max.z }, t);
    expect(front.x * 1000).toBeCloseTo((foot[2]!.x + foot[3]!.x) / 2, 6);
    expect(front.z * 1000).toBeCloseTo((foot[2]!.y + foot[3]!.y) / 2, 6);
  });

  it('an elevation lifts the base', () => {
    const t = modelPlacement(piece(0, 450), bounds)!;
    expect(placePoint({ x: 0, y: bounds.min.y, z: 0 }, t).y * 1000).toBeCloseTo(450, 6);
    expect(placePoint({ x: 0, y: bounds.max.y, z: 0 }, t).y * 1000).toBeCloseTo(1250, 6);
  });

  it('a flat model cannot be placed', () => {
    expect(
      modelPlacement(piece(0), { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 0, z: 1 } }),
    ).toBeNull();
  });
});

describe('W2.09 model size check', () => {
  const size = { width_mm: 2000, depth_mm: 900, height_mm: 800 };
  it('accepts a model within the tolerance', () => {
    expect(modelSizeMismatch({ width_mm: 2100, depth_mm: 880, height_mm: 790 }, size)).toBeNull();
  });
  it('names the side that is off', () => {
    expect(modelSizeMismatch({ width_mm: 2000, depth_mm: 600, height_mm: 800 }, size)).toBe(
      "The model's depth is 600 mm; the product lists 900 mm.",
    );
  });
});
