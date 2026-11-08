import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'door-01-too-wide',
  category: 'doors',
  description: 'A 3 m door on a 2.5 m wall.',
  plan: buildPlan({
    segs: rect(0, 0, 2500, 3000),
    rooms: [{ name: 'Room', at: [1250, 1500] }],
    openings: [{ wall: 'w1', at: 1250, width: 3000 }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 7_500_000 },
    findings: ['PL-GEO-03'],
  },
});
