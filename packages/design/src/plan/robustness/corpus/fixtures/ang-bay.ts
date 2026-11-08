import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'ang-bay',
  category: 'angles',
  description: 'A 6 m square room with a 45 degree bay on one side.',
  plan: buildPlan({
    segs: ring([
      [0, 0],
      [6000, 0],
      [6000, 1500],
      [6600, 2100],
      [6600, 3900],
      [6000, 4500],
      [6000, 6000],
      [0, 6000],
    ]),
    rooms: [{ name: 'Bay room', at: [3000, 3000] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 37_440_000 },
    findings: ['PL-GEO-04'],
  },
});
