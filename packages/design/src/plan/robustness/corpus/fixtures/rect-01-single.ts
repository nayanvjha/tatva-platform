import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'rect-01-single',
  category: 'rectangles',
  description: 'One 4 m by 3 m bedroom.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [{ name: 'Bedroom', at: [2000, 1500], type: 'bedroom' }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04', 'PL-WIN-01'],
  },
});
