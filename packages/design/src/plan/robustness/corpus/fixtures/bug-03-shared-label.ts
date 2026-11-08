import { analysePlan } from '../../../analyse';
import { roomAreas } from '../../invariants';
import { buildPlan, fixture, rect } from '../define';

/** Found by property 3.2 (seed 12 in a 3,000-run hunt). */
export default fixture({
  id: 'bug-03-shared-label',
  category: 'regressions',
  description:
    'Three labels in one closed area: which one gets the area should not depend on the rooms array order.',
  plan: buildPlan({
    segs: rect(0, 0, 3000, 3000),
    rooms: [
      { name: 'One', at: [150, 150] },
      { name: 'Two', at: [150, 150] },
      { name: 'Three', at: [150, 150] },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 9_000_000, room2: null, room3: null },
    findings: ['PL-GEO-01', 'PL-GEO-01', 'PL-GEO-04'],
  },
  knownBug: 'BUG-03',
  check: (plan) => {
    const a = roomAreas(analysePlan(plan));
    const b = roomAreas(analysePlan({ ...plan, rooms: [...plan.rooms].reverse() }));
    return JSON.stringify(a) === JSON.stringify(b)
      ? null
      : `Reversing the rooms changed the rooms from ${JSON.stringify(a)} to ${JSON.stringify(b)}.`;
  },
});
