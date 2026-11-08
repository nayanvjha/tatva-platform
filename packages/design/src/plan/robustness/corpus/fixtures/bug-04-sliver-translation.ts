import { analysePlan } from '../../../analyse';
import { translatePlan } from '../../invariants';
import { buildPlan, fixture } from '../define';

/** Found by property 3.3 (seed 12 in a 3,000-run hunt), shrunk by fast-check. */
export default fixture({
  id: 'bug-04-sliver-translation',
  category: 'regressions',
  description:
    'Four short walls within 3 mm of each other near one corner: moving the plan 4,202 mm up changes the sliver faces (one of about 1 mm² appears).',
  plan: buildPlan({
    segs: [
      [0, 200, 2, 0],
      [0, 0, 3, 100],
      [0, 0, 0, 105],
      [3, 2, 0, 147],
    ],
  }),
  expected: {
    rooms: 0,
    faces: null,
    areas: {},
    findings: null,
  },
  knownBug: 'BUG-04',
  check: (plan) => {
    const areas = (p: typeof plan) =>
      analysePlan(p)
        .faces.map((f) => Math.round(f.area_mm2))
        .sort((x, y) => x - y)
        .join(', ');
    const a = areas(plan);
    const b = areas(translatePlan(plan, 0, -4202));
    return a === b ? null : `Moving the plan changed the face areas from [${a}] to [${b}].`;
  },
});
