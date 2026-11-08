import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'tri-01-right',
  category: 'triangles',
  description: 'A right triangle, 4 by 3 m.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [4000, 0],
      [0, 3000],
    ]),
    rooms: [{ name: 'Room', at: [1000, 800] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 6_000_000 },
    findings: ['PL-GEO-04'],
  },
});
