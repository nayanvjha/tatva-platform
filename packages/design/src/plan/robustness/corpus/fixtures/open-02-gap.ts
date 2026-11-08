import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'open-02-gap',
  category: 'open_rooms',
  description: 'A room with a 900 mm gap in one wall (drawn as two pieces).',
  plan: buildPlan({
    segs: [[0, 0, 1500, 0], [2400, 0, 4000, 0], ...rect(0, 0, 4000, 3000).slice(1)],
    rooms: [{ name: 'Open', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 0,
    faces: 0,
    areas: { room1: null },
    findings: ['PL-GEO-01'],
  },
});
