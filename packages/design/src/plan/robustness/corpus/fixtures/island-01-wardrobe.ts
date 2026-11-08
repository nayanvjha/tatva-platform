import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'island-01-wardrobe',
  category: 'islands',
  description: 'A room with a free-standing 1.5 by 0.6 m wardrobe box.',
  plan: buildPlan({
    segs: [...rect(0, 0, 5000, 4000), ...rect(500, 500, 1500, 600)],
    rooms: [{ name: 'Bedroom', at: [3500, 2500] }],
  }),
  expected: {
    rooms: 1,
    faces: 2,
    areas: { room1: 19_100_000 },
    findings: ['PL-GEO-04'],
  },
});
