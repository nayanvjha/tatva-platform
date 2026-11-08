import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'door-03-overlap',
  category: 'doors',
  description: 'Two doors overlapping on one wall.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [{ name: 'Room', at: [2000, 1500] }],
    openings: [
      { wall: 'w1', at: 1500, width: 900 },
      { wall: 'w1', at: 2000, width: 900 },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-03'],
  },
});
