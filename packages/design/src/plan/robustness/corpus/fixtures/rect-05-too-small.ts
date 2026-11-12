import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'rect-05-too-small',
  category: 'rectangles',
  description: 'A 1 m square bathroom, under the minimum area and width.',
  plan: buildPlan({
    segs: rect(0, 0, 1000, 1000),
    rooms: [{ name: 'Bath', at: [500, 500], type: 'bathroom' }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 1_000_000 },
    findings: ['PL-GEO-04', 'RM-04', 'PL-VENT-01'],
  },
});
