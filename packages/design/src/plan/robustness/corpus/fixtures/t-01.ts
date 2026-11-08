import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 't-01',
  category: 'l_u_t',
  description: 'A T-shaped room.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [9000, 0],
      [9000, 3000],
      [6000, 3000],
      [6000, 7000],
      [3000, 7000],
      [3000, 3000],
      [0, 3000],
    ]),
    rooms: [{ name: 'T', at: [4500, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 39_000_000 },
    findings: ['PL-GEO-04'],
  },
});
