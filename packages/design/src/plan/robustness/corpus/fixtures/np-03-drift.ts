import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'np-03-drift',
  category: 'near_parallel',
  description: 'A dividing wall leaning 1 mm over 3 m.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [3000, 0, 3001, 3000]],
    rooms: [
      { name: 'West', at: [1500, 1500] },
      { name: 'East', at: [4500, 1500] },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 9_001_500, room2: 8_998_500 },
    findings: ['PL-GEO-04'],
  },
});
