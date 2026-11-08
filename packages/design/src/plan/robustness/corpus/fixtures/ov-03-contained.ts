import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'ov-03-contained',
  category: 'overlaps',
  description: 'A short wall lying inside the top wall.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [1000, 0, 2000, 0]],
    rooms: [{ name: 'Room', at: [3000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 18_000_000 },
    findings: ['PL-GEO-02', 'PL-GEO-04'],
  },
});
