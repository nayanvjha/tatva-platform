import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'np-04-wedge',
  category: 'near_parallel',
  description:
    'Two walls from one point diverging by about 1 degree: a 315,000 mm\u00b2 sliver room.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 3000), [0, 1500, 6000, 1500], [0, 1500, 6000, 1605]],
    rooms: [
      { name: 'Top', at: [3000, 700] },
      { name: 'Sliver', at: [5000, 1540] },
      { name: 'Bottom', at: [3000, 2300] },
    ],
  }),
  expected: {
    rooms: 3,
    faces: 3,
    areas: { room1: 9_000_000, room2: 315_000, room3: 8_685_000 },
    // DS-014 (D-DS-115): the face builder cannot draw these near-coincident joins cleanly, so it
    // falls back to PS-1's square bands for them and says so with info findings PL-GEO-06.
    findings: ['PL-GEO-04', 'PL-GEO-06', 'PL-GEO-06'],
  },
});
