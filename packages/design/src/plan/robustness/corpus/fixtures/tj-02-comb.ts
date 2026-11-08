import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'tj-02-comb',
  category: 't_junctions',
  description:
    'Five walls from the top wall down to a spine wall: six 2 by 2.5 m rooms above a 1.5 m corridor.',
  plan: buildPlan({
    segs: [
      ...rect(0, 0, 12000, 4000),
      [0, 2500, 12000, 2500],
      ...[2000, 4000, 6000, 8000, 10000].map((x) => [x, 0, x, 2500] as const),
    ],
    rooms: [
      ...[1000, 3000, 5000, 7000, 9000, 11000].map((x, i) => ({
        name: `Bay ${i + 1}`,
        at: [x, 1200] as [number, number],
      })),
      { name: 'Corridor', at: [6000, 3200] },
    ],
  }),
  expected: {
    rooms: 7,
    faces: 7,
    areas: {
      room1: 5_000_000,
      room2: 5_000_000,
      room3: 5_000_000,
      room4: 5_000_000,
      room5: 5_000_000,
      room6: 5_000_000,
      room7: 18_000_000,
    },
    findings: ['PL-GEO-04'],
  },
});
