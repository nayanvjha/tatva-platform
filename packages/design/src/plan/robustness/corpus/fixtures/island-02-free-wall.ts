import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'island-02-free-wall',
  category: 'islands',
  description:
    'A room with one free-standing wall inside, which cannot bound anything and is dropped.',
  plan: buildPlan({
    segs: [...rect(0, 0, 4000, 3000), [1000, 1500, 3000, 1500]],
    rooms: [{ name: 'Room', at: [2000, 700] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-04'],
  },
});
