import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'rect-06-negative',
  category: 'rectangles',
  description: 'A room entirely at negative coordinates.',
  plan: buildPlan({
    segs: rect(-5000, -4000, 3000, 2000),
    rooms: [{ name: 'Store', at: [-3500, -3000] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 6_000_000 },
    findings: ['PL-GEO-04'],
  },
});
