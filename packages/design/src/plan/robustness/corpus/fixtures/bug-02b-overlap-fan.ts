import { buildPlan, fixture, rect } from '../define';

/** Found by property 3.5 (seed 11 in a 3,000-run hunt), shrunk by fast-check. */
export default fixture({
  id: 'bug-02b-overlap-fan',
  category: 'regressions',
  description:
    'Two short walls fanning out from a corner, each within 2 mm of the top wall: both lie on top of it but end at different cuts.',
  plan: buildPlan({
    segs: [...rect(0, 0, 3000, 3000), [0, 0, 300, -1], [0, 0, 303, 2]],
    rooms: [{ name: 'Room', at: [150, 150] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 9_000_000 },
    findings: ['PL-GEO-02', 'PL-GEO-02', 'PL-GEO-04'],
  },
  knownBug: 'BUG-02',
});
