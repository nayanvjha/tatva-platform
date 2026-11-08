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
    // Pinned on the fix (DS-014): the room and the 450 mm² triangle the second wall closes off
    // against the top and right walls (the room's 8,999,550 mm² already excludes it).
    faces: 2,
    areas: { room1: 8_999_550 },
    // DS-014 (D-DS-115): the face builder cannot draw these near-coincident joins cleanly, so it
    // falls back to PS-1's square bands for them and says so with info findings PL-GEO-06.
    findings: ['PL-GEO-02', 'PL-GEO-04', 'PL-GEO-06', 'PL-GEO-06'],
  },
  knownBug: 'BUG-02',
});
