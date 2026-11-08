import { buildPlan, fixture, rect, ring } from '../define';

export default fixture({
  id: 'island-03-diamond',
  category: 'islands',
  description: 'A 6 m square room with a diamond-shaped island turned 45 degrees.',
  plan: buildPlan({
    segs: [
      ...rect(0, 0, 6000, 6000),
      ...ring([
        [3000, 2000],
        [4000, 3000],
        [3000, 4000],
        [2000, 3000],
      ]),
    ],
    rooms: [{ name: 'Hall', at: [500, 500] }],
  }),
  expected: {
    rooms: 1,
    faces: 2,
    areas: { room1: 34_000_000 },
    findings: ['PL-GEO-04'],
  },
});
