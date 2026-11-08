import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'unreach-01',
  category: 'unreachable',
  description: 'Two rooms; only the first has a door, to the outside.',
  plan: buildPlan({
    segs: [...rect(0, 0, 8000, 4000), [4000, 0, 4000, 4000]],
    rooms: [
      { name: 'Front', at: [2000, 2000] },
      { name: 'Back', at: [6000, 2000] },
    ],
    openings: [{ wall: 'w1', at: 2000, width: 1000 }],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 16_000_000, room2: 16_000_000 },
    findings: ['PL-GEO-04'],
  },
});
