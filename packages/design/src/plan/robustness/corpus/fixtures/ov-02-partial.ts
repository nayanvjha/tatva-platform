import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'ov-02-partial',
  category: 'overlaps',
  description: 'A wall overlapping part of the top wall and running past the corner.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [2000, 0, 8000, 0]],
    rooms: [{ name: 'Room', at: [3000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 18_000_000 },
    findings: ['PL-GEO-02', 'PL-GEO-04'],
  },
});
