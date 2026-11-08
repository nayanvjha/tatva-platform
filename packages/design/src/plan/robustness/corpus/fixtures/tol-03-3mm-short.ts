import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'tol-03-3mm-short',
  category: 'tolerance',
  description:
    'A divider stopping 3 mm short does not join: one area, and the second label has none.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [3000, 0, 3000, 2997]],
    rooms: [
      { name: 'West', at: [1500, 1500] },
      { name: 'East', at: [4500, 1500] },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 18_000_000, room2: null },
    findings: ['PL-GEO-01', 'PL-GEO-04'],
  },
});
