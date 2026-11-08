import { buildPlan, fixture, ring } from '../define';

export default fixture({
  id: 'ang-hexagon',
  category: 'angles',
  description: 'A hexagonal room of 3 m radius (corners rounded to whole millimetres).',
  plan: buildPlan({
    segs: ring([
      [8000, 5000],
      [6500, 7598],
      [3500, 7598],
      [2000, 5000],
      [3500, 2402],
      [6500, 2402],
    ]),
    rooms: [{ name: 'Hex', at: [5000, 5000] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 23_382_000 },
    findings: ['PL-GEO-04'],
  },
});
