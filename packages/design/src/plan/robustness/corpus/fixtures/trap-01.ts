import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'trap-01',
  category: 'triangles',
  description: 'An isosceles trapezoid.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [6000, 0],
      [5000, 3000],
      [1000, 3000],
    ]),
    rooms: [{ name: 'Room', at: [3000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 15_000_000 },
    findings: ['PL-GEO-04'],
  },
});
