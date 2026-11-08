import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'ov-01-doubled',
  category: 'overlaps',
  description: 'A wall drawn twice over the same line.',
  plan: buildPlan({
    segs: [...rect(0, 0, 4000, 3000), [0, 0, 4000, 0]],
    rooms: [{ name: 'Room', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: ['PL-GEO-02', 'PL-GEO-04'],
  },
});
