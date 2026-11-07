import { describe, expect, it } from 'vitest';
import {
  alignmentGuides,
  analysePlan,
  applyPlanCommand,
  boxGuidePoints,
  buildPlanSpatialIndex,
  createBlankPlan,
  type PlanSpatialIndex,
} from './index';

const extent = { x0: -10_000, y0: -10_000, x1: 20_000, y1: 20_000 };

function setup() {
  const p = applyPlanCommand(createBlankPlan('Guides'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'A',
    room_type: 'bedroom',
  });
  const index = buildPlanSpatialIndex(p.nodes, analysePlan(p));
  let calls = 0;
  const spy: PlanSpatialIndex = {
    ...index,
    analysis: index.analysis,
    wallsInRect(r) {
      calls++;
      return index.wallsInRect(r);
    },
  };
  return { spy, calls: () => calls };
}

describe('alignment guides (DS-028)', () => {
  it('finds a corner in line within the tolerance and gives the correction', () => {
    const { spy, calls } = setup();
    // A point 80 mm right of the box's right side and well below it.
    const g = alignmentGuides(spy, [{ x: 4_080, y: 7_000 }], { tol: 120, extent });
    expect(g.dx).toBe(-80);
    expect(g.lines[0]).toMatchObject({ axis: 'x', at: 4_000 });
    expect(calls()).toBeGreaterThan(0);
  });

  it('finds nothing beyond the tolerance, and skips moving corners', () => {
    const { spy } = setup();
    expect(alignmentGuides(spy, [{ x: 4_200, y: 7_000 }], { tol: 120, extent })).toEqual({
      dx: 0,
      dy: 0,
      lines: [],
    });
    const nodes = new Set(['n2', 'n3']);
    const g = alignmentGuides(spy, [{ x: 4_050, y: 7_000 }], {
      tol: 120,
      extent,
      excludeNodes: nodes,
    });
    expect(g.lines).toEqual([]);
  });

  it('lines up room centres and box edges on both axes', () => {
    const { spy } = setup();
    const moving = boxGuidePoints([
      { x: 6_000, y: 1_040 },
      { x: 9_000, y: 2_040 },
    ]);
    const g = alignmentGuides(spy, moving, { tol: 120, extent });
    // The moving box's centre (y 1,540) is 40 mm off the room's centre (y 1,500).
    expect(g.dy).toBe(-40);
    expect(g.lines.some((l) => l.axis === 'y' && l.at === 1_500)).toBe(true);
  });
});
