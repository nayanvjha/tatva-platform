import { buildPlan, fixture, rect } from '../define';

/** Found by property 3.5 (seed 1605 in a 1,500-run hunt), shrunk by fast-check. */
export default fixture({
  id: 'bug-02-overlap-cuts',
  category: 'regressions',
  description:
    'A short wall 1 mm off the right wall (so on top of it) and a second wall 2 to 3 mm beside both: the overlapping walls are cut differently and two pieces cover one span.',
  plan: buildPlan({
    segs: [...rect(0, 0, 3000, 3000), [3000, 0, 3001, 303], [2997, 0, 2998, 300]],
    rooms: [{ name: 'Room', at: [150, 150] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 8_999_550 },
    findings: ['PL-GEO-02', 'PL-GEO-04'],
  },
  knownBug: 'BUG-02',
});
