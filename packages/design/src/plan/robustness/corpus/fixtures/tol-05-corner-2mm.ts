import { buildPlan, fixture } from '../define';

export default fixture({
  id: 'tol-05-corner-2mm',
  category: 'tolerance',
  description: 'A corner left open by 2 mm closes.',
  plan: buildPlan({
    segs: [
      [0, 0, 4000, 0],
      [4000, 2, 4000, 3000],
      [4000, 3000, 0, 3000],
      [0, 3000, 0, 0],
    ],
    rooms: [{ name: 'Room', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04'],
  },
});
