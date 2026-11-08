import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'court-03-two-holes',
  category: 'courtyards',
  description: 'A 12 by 8 m home with two courtyards (2 by 2 m and 2 by 3 m).',
  plan: buildPlan({
    segs: [
      ...rect(0, 0, 12000, 8000),
      ...rect(2000, 2000, 2000, 2000),
      ...rect(8000, 2000, 2000, 3000),
    ],
    rooms: [{ name: 'Home', at: [6000, 7000] }],
  }),
  expected: {
    rooms: 1,
    faces: 3,
    areas: { room1: 86_000_000 },
    findings: ['PL-GEO-04'],
  },
});
