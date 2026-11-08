import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'plot-02-inside',
  category: 'plot',
  description: 'A home inside its plot.',
  plan: buildPlan({
    segs: rect(0, 0, 8000, 8000),
    rooms: [{ name: 'Home', at: [4000, 4000] }],
    plot: [9000, 12000],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 64_000_000 },
    findings: ['PL-GEO-04'],
  },
});
