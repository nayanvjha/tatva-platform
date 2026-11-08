import { buildPlan, fixture } from '../define';

export default fixture({
  id: 'tol-06-corner-3mm',
  category: 'tolerance',
  description: 'A corner left open by 3 mm stays open.',
  plan: buildPlan({
    segs: [
      [0, 0, 4000, 0],
      [4000, 3, 4000, 3000],
      [4000, 3000, 0, 3000],
      [0, 3000, 0, 0],
    ],
    rooms: [{ name: 'Room', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 0,
    faces: 0,
    areas: { room1: null },
    findings: ['PL-GEO-01'],
  },
});
