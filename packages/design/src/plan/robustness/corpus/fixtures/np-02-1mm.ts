import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'np-02-1mm',
  category: 'near_parallel',
  description:
    'A wall 1 mm below the top wall: on top of it within the 2 mm tolerance (PL-GEO-02).',
  plan: buildPlan({
    segs: [...rect(0, 0, 4000, 3000), [500, 1, 3500, 1]],
    rooms: [{ name: 'Room', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-02', 'PL-GEO-04'],
  },
});
