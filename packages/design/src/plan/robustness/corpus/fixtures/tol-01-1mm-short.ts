import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'tol-01-1mm-short',
  category: 'tolerance',
  description: 'A divider stopping 1 mm short of the far wall joins it.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [3000, 0, 3000, 2999]],
    rooms: [
      { name: 'West', at: [1500, 1500] },
      { name: 'East', at: [4500, 1500] },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 9_000_000, room2: 9_000_000 },
    findings: ['PL-GEO-04'],
  },
});
