import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'open-03-label-outside',
  category: 'open_rooms',
  description: 'A closed room and a second label outside every wall.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [
      { name: 'Inside', at: [2000, 1500] },
      { name: 'Outside', at: [6000, 1500] },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000, room2: null },
    findings: ['PL-GEO-01', 'PL-GEO-04'],
  },
});
