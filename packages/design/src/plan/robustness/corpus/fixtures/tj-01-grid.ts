import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'tj-01-grid',
  category: 't_junctions',
  description:
    'A 3 by 3 grid: two full-height walls and six short walls each ending on a wall (no shared nodes).',
  plan: buildPlan({
    segs: [
      ...rect(0, 0, 9000, 9000),
      [3000, 0, 3000, 9000],
      [6000, 0, 6000, 9000],
      [0, 3000, 3000, 3000],
      [3000, 3000, 6000, 3000],
      [6000, 3000, 9000, 3000],
      [0, 6000, 3000, 6000],
      [3000, 6000, 6000, 6000],
      [6000, 6000, 9000, 6000],
    ],
    rooms: [
      [1500, 1500],
      [4500, 1500],
      [7500, 1500],
      [1500, 4500],
      [4500, 4500],
      [7500, 4500],
      [1500, 7500],
      [4500, 7500],
      [7500, 7500],
    ].map((at, i) => ({ name: `Cell ${i + 1}`, at: at as [number, number] })),
  }),
  expected: {
    rooms: 9,
    faces: 9,
    areas: {
      room1: 9_000_000,
      room2: 9_000_000,
      room3: 9_000_000,
      room4: 9_000_000,
      room5: 9_000_000,
      room6: 9_000_000,
      room7: 9_000_000,
      room8: 9_000_000,
      room9: 9_000_000,
    },
    findings: ['PL-GEO-04'],
  },
});
