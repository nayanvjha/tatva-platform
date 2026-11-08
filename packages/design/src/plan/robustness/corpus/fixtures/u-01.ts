import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'u-01',
  category: 'l_u_t',
  description: 'A U-shaped room.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [9000, 0],
      [9000, 6000],
      [6000, 6000],
      [6000, 3000],
      [3000, 3000],
      [3000, 6000],
      [0, 6000],
    ]),
    rooms: [{ name: 'U', at: [4500, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 45_000_000 },
    findings: ['PL-GEO-04'],
  },
});
