import { rotatedRect } from '../../../fixtures/angled-plans';
import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'ang-45',
  category: 'angles',
  description: 'A 4 by 3 m room turned 45 degrees (corners rounded to whole millimetres).',
  plan: buildPlan({
    segs: ring(rotatedRect([5000, 5000], 4000, 3000, 45)),
    rooms: [{ name: 'Turned', at: [7474, 4646] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 11_996_376 },
    findings: ['PL-GEO-04'],
  },
});
