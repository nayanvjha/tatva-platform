import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'l-02-split',
  category: 'l_u_t',
  description: 'An L split into a 3 by 6 m and a 3 by 3 m room.',
  plan: buildPlan({
    segs: [
      ...ring([
        [0, 0],
        [6000, 0],
        [6000, 3000],
        [3000, 3000],
        [3000, 6000],
        [0, 6000],
      ]),
      [3000, 0, 3000, 3000],
    ],
    rooms: [
      { name: 'Long', at: [1500, 3000] },
      { name: 'Square', at: [4500, 1500] },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 18_000_000, room2: 9_000_000 },
    findings: ['PL-GEO-04'],
  },
});
