import type { PlanNode, PlanRoom, PlanWall } from '@tatva/contracts';
import { createBlankPlan, DEFAULT_LEVEL_ID, INTERIOR_WALL_MM, provenance } from '../../../model';
import { fixture } from '../define';

/** 100 separate 3 m square rooms in a 10 by 10 grid with 1 m gaps, where every wall has its own
 * two nodes: 400 walls and 800 nodes (the per-level node limit). Coincident corners must merge. */
function nodeLimitPlan() {
  const nodes: PlanNode[] = [];
  const walls: PlanWall[] = [];
  const rooms: PlanRoom[] = [];
  const node = (x: number, y: number) => {
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, level_id: DEFAULT_LEVEL_ID, x_mm: x, y_mm: y });
    return id;
  };
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const [x, y] = [c * 4_000, r * 4_000];
      const corners: [number, number][] = [
        [x, y],
        [x + 3_000, y],
        [x + 3_000, y + 3_000],
        [x, y + 3_000],
      ];
      corners.forEach((p, i) => {
        const q = corners[(i + 1) % 4]!;
        walls.push({
          id: `w${walls.length + 1}`,
          a: node(p[0], p[1]),
          b: node(q[0], q[1]),
          thickness_mm: INTERIOR_WALL_MM,
          kind: 'interior',
          length: provenance('user', 3_000),
        });
      });
      rooms.push({
        id: `room${rooms.length + 1}`,
        level_id: DEFAULT_LEVEL_ID,
        name: `Room ${rooms.length + 1}`,
        type: 'other',
        anchor: { x_mm: x + 1_500, y_mm: y + 1_500 },
        finishes: null,
      });
    }
  }
  return { ...createBlankPlan('Node limit'), nodes, walls, rooms };
}

export default fixture({
  id: 'limit-02-nodes',
  category: 'limits',
  description: '100 separate rooms whose 400 walls each have their own two nodes: 800 nodes.',
  plan: nodeLimitPlan(),
  expected: {
    rooms: 100,
    faces: 100,
    areas: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`room${i + 1}`, 9_000_000])),
    findings: ['PL-GEO-04'],
  },
});
