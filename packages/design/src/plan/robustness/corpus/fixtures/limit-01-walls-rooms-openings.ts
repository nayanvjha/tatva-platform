import { gridPlan } from '../../../fixtures/large-plans';
import { fixture } from '../define';

/** DS-027's 400-wall grid: 400 walls, 100 rooms and 200 openings on one level (the per-level
 * limits for walls, rooms and openings). */
export default fixture({
  id: 'limit-01-walls-rooms-openings',
  category: 'limits',
  description:
    'A grid of 3 m cells at the per-level wall, room and opening limits (400, 100, 200).',
  plan: gridPlan(400),
  expected: {
    rooms: 100,
    faces: 182,
    // Every named cell is 3 m square.
    areas: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`r${i + 1}`, 9_000_000])),
    findings: [
      'PL-GEO-04',
      ...Array<string>(60).fill('PL-WIN-01'),
      ...Array<string>(66).fill('RM-01'),
    ],
  },
});
