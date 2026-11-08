import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'np-01-3mm',
  category: 'near_parallel',
  description: 'A wall 3 mm below the top wall, touching nothing: dropped as dangling; no overlap.',
  plan: buildPlan({
    segs: [...rect(0, 0, 4000, 3000), [500, 3, 3500, 3]],
    rooms: [{ name: 'Room', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04'],
  },
});
