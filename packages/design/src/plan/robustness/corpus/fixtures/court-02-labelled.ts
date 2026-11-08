import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'court-02-labelled',
  category: 'courtyards',
  description: 'The same with the courtyard labelled as its own area.',
  plan: buildPlan({
    segs: [...rect(0, 0, 10000, 10000), ...rect(4000, 4000, 2000, 2000)],
    rooms: [
      { name: 'Home', at: [1000, 1000] },
      { name: 'Courtyard', at: [5000, 5000] },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 96_000_000, room2: 4_000_000 },
    findings: ['PL-GEO-04'],
  },
});
