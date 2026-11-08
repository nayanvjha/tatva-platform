import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'plot-01-overflow',
  category: 'plot',
  description: 'A 10 m wide home on a 9 m wide plot.',
  plan: buildPlan({
    segs: rect(0, 0, 10000, 8000),
    rooms: [{ name: 'Home', at: [5000, 4000] }],
    plot: [9000, 12000],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 80_000_000 },
    findings: ['PL-GEO-04', 'PL-GEO-05'],
  },
});
