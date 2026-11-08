import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'l-01',
  category: 'l_u_t',
  description: 'An L-shaped room.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [3000, 3000],
      [3000, 6000],
      [0, 6000],
    ]),
    rooms: [{ name: 'L', at: [1500, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 27_000_000 },
    findings: ['PL-GEO-04'],
  },
});
