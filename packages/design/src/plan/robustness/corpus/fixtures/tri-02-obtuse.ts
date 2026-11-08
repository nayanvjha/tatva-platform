import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'tri-02-obtuse',
  category: 'triangles',
  description: 'An obtuse triangle.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [6000, 0],
      [1000, 2000],
    ]),
    rooms: [{ name: 'Room', at: [2300, 600] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 6_000_000 },
    findings: ['PL-GEO-04'],
  },
});
