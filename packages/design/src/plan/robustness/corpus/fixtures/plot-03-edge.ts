import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'plot-03-edge',
  category: 'plot',
  description: 'A home 2 mm past the plot edge, within the tolerance.',
  plan: buildPlan({
    segs: rect(0, 0, 9002, 8000),
    rooms: [{ name: 'Home', at: [4000, 4000] }],
    plot: [9000, 12000],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 72_016_000 },
    findings: ['PL-GEO-04'],
  },
});
