import { rotatedRect } from '../../../fixtures/angled-plans';
import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'ang-60',
  category: 'angles',
  description: 'A 4 by 3 m room turned 60 degrees (corners rounded to whole millimetres).',
  plan: buildPlan({
    segs: ring(rotatedRect([5000, 5000], 4000, 3000, 60)),
    rooms: [{ name: 'Turned', at: [7299, 4018] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 11_999_472 },
    findings: ['PL-GEO-04'],
  },
});
