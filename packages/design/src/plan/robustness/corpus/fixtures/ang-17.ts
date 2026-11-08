import { rotatedRect } from '../../../fixtures/angled-plans';
import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'ang-17',
  category: 'angles',
  description: 'A 4 by 3 m room turned 17 degrees (corners rounded to whole millimetres).',
  plan: buildPlan({
    segs: ring(rotatedRect([5000, 5000], 4000, 3000, 17)),
    rooms: [{ name: 'Turned', at: [7351, 5850] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 11_999_138 },
    findings: ['PL-GEO-04'],
  },
});
