import { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, PlanCommandError } from '../../../commands';
import { buildPlan, fixture, rect } from '../define';

/** Found by property 4.2 with edge values (seed 1648), shrunk by fast-check. */
export default fixture({
  id: 'bug-06-out-of-sheet',
  category: 'regressions',
  description:
    'Adding a wall to y = 250,000 mm, beyond the 200 m sheet, should be refused with a PlanCommandError, not return a plan the contract refuses.',
  plan: buildPlan({ segs: rect(0, 0, 4000, 3000), rooms: [{ name: 'Room', at: [2000, 1500] }] }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04'],
  },
  knownBug: 'BUG-06',
  check: (plan) => {
    try {
      const next = applyPlanCommand(plan, {
        type: 'add_wall',
        a: { x: 0, y: 250_000 },
        b: { x: 0, y: 0 },
      });
      return PlanScene.safeParse(next).success
        ? null
        : 'add_wall to y = 250,000 mm returned a plan the contract refuses.';
    } catch (e) {
      return e instanceof PlanCommandError ? null : `add_wall threw ${String(e)}.`;
    }
  },
});
