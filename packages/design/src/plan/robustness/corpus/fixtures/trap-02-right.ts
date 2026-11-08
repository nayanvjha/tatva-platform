import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'trap-02-right',
  category: 'triangles',
  description: 'A right trapezoid.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [5000, 0],
      [5000, 3000],
      [2000, 3000],
    ]),
    rooms: [{ name: 'Room', at: [3000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04'],
  },
});
