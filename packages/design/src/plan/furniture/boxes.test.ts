import { describe, expect, it } from 'vitest';
import { bedroomPlan, piece } from '../__fixtures__/furniture-plans';
import { furnitureBoxes } from './boxes';

describe('BF-090 furniture boxes for 3D', () => {
  it('builds a box of true size from the plan, turned with the piece', () => {
    const p = { ...bedroomPlan(), furniture: [piece('bed_king', 'f1', 2_000, 1_500, 90)] };
    const [b] = furnitureBoxes(p);
    expect(b).toMatchObject({ id: 'f1', label: 'King-size bed', generic: true, z0: 0, z1: 450 });
    const xs = b!.polygon.map((q) => q.x);
    const ys = b!.polygon.map((q) => q.y);
    // Turned a quarter: the 2,050 mm depth runs along x and the 1,850 mm width along y.
    expect(Math.round(Math.max(...xs) - Math.min(...xs))).toBe(2_050);
    expect(Math.round(Math.max(...ys) - Math.min(...ys))).toBe(1_850);
  });

  it('shows only the pieces on the level asked for', () => {
    expect(furnitureBoxes(bedroomPlan())).toEqual([]);
  });
});
