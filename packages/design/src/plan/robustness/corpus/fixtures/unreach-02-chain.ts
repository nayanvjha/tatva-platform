import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'unreach-02-chain',
  category: 'unreachable',
  description: 'Three rooms in a row: outside to A, A to B, and C with no door.',
  plan: buildPlan({
    segs: [...rect(0, 0, 9000, 3000), [3000, 0, 3000, 3000], [6000, 0, 6000, 3000]],
    rooms: [
      { name: 'A', at: [1500, 1500] },
      { name: 'B', at: [4500, 1500] },
      { name: 'C', at: [7500, 1500] },
    ],
    openings: [
      { wall: 'w4', at: 1500, width: 1000 },
      { wall: 'w5', at: 1500, width: 900 },
    ],
  }),
  expected: {
    rooms: 3,
    faces: 3,
    areas: { room1: 9_000_000, room2: 9_000_000, room3: 9_000_000 },
    findings: ['PL-GEO-04'],
  },
});
