import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'rect-02-split',
  category: 'rectangles',
  description:
    'A 6 m by 3 m box split in two by a wall drawn from the top wall to the bottom wall (T-junctions at both ends).',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [3000, 0, 3000, 3000]],
    rooms: [
      { name: 'West', at: [1500, 1500] },
      { name: 'East', at: [4500, 1500] },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 9_000_000, room2: 9_000_000 },
    findings: ['PL-GEO-04'],
  },
});
