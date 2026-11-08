import { buildPlan, fixture, rect } from '../define';

/** Found by property 3.7 (seed 12 in a 3,000-run hunt), shrunk by fast-check. */
export default fixture({
  id: 'bug-05-chained-tolerance',
  category: 'regressions',
  description:
    'A wall ending 1 mm from the right wall and a wall running 2 to 3 mm beside it: the junction is merged into the corner on one wall but kept apart in the vertex index, so a piece runs through a vertex and the outline crosses itself.',
  plan: buildPlan({
    segs: [
      ...rect(0, 0, 3000, 3000),
      [2999, 840, 1121, 840],
      [2700, 2999, 2700, 842],
      [2997, 0, 2998, 843],
      [736, 1500, 2264, 1500],
      [1118, 838, 1882, 2162],
      [1882, 838, 1118, 2162],
    ],
    rooms: [{ name: 'Room', at: [150, 150] }],
  }),
  expected: {
    rooms: 1,
    faces: null,
    areas: {},
    findings: ['PL-GEO-04'],
  },
  knownBug: 'BUG-05',
});
