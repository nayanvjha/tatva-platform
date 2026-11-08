import { validatePlan } from '../../../validate';
import { findingSet } from '../../invariants';
import { buildPlan, fixture, rect } from '../define';

/** Found by property 3.2 (seed 11 in a long run): three doors at the same place on one wall. */
export default fixture({
  id: 'bug-01-openings-order',
  category: 'regressions',
  description:
    'Three 900 mm doors centred at the same point of one wall: every overlapping pair should be reported whatever the openings order.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [{ name: 'Room', at: [2000, 1500] }],
    openings: [
      { wall: 'w1', at: 2000, width: 900 },
      { wall: 'w1', at: 2000, width: 900 },
      { wall: 'w1', at: 2000, width: 900 },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-03', 'PL-GEO-03', 'PL-GEO-03'],
  },
  knownBug: 'BUG-01',
  check: (plan) => {
    const a = findingSet(validatePlan(plan));
    const b = findingSet(validatePlan({ ...plan, openings: [...plan.openings].reverse() }));
    return JSON.stringify(a) === JSON.stringify(b)
      ? null
      : `Reversing the openings changed the findings from ${a.join(' ')} to ${b.join(' ')}.`;
  },
});
