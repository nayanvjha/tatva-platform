import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'door-02-at-end',
  category: 'doors',
  description: 'A door 400 mm from the corner leaves no 50 mm clear end.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [{ name: 'Room', at: [2000, 1500] }],
    openings: [{ wall: 'w1', at: 400, width: 900 }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-03'],
  },
});
