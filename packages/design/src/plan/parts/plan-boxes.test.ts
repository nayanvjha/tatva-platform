import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../index';
import { planWithTable } from './__fixtures__/plan-with-table';
import { partPlanBoxes } from './plan-boxes';

// AHS-P05.2: parts placed on the plan from the plan's own part spec.

const withSpec = () =>
  applyPlanCommands(planWithTable(), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
  ]);

const xs = (b: { polygon: readonly { x: number; y: number }[] }) => b.polygon.map((p) => p.x);
const ys = (b: { polygon: readonly { x: number; y: number }[] }) => b.polygon.map((p) => p.y);

describe('partPlanBoxes', () => {
  it('is empty for a piece without a part spec', () => {
    expect(partPlanBoxes(planWithTable().furniture[0]!)).toEqual([]);
  });

  it('places every part inside the piece footprint, one box per part id', () => {
    const f = withSpec().furniture[0]!;
    const boxes = partPlanBoxes(f);
    expect(boxes.map((b) => b.part_id)).toEqual(f.part_spec!.parts.map((p) => p.id));
    for (const b of boxes) {
      expect(Math.min(...xs(b))).toBeGreaterThanOrEqual(2_500 - 600);
      expect(Math.max(...xs(b))).toBeLessThanOrEqual(2_500 + 600);
      expect(Math.min(...ys(b))).toBeGreaterThanOrEqual(2_000 - 300);
      expect(Math.max(...ys(b))).toBeLessThanOrEqual(2_000 + 300);
      expect(b.z1).toBeLessThanOrEqual(750);
      expect(b.z0).toBeGreaterThanOrEqual(0);
    }
  });

  it('turns with the piece (a quarter turn swaps the footprint axes)', () => {
    const p = applyPlanCommands(withSpec(), [
      { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 },
    ]);
    for (const b of partPlanBoxes(p.furniture[0]!)) {
      expect(Math.max(...xs(b)) - 2_500).toBeLessThanOrEqual(300 + 1e-6);
      expect(Math.max(...ys(b)) - 2_000).toBeLessThanOrEqual(600 + 1e-6);
    }
  });
});
