import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'tj-03-cross',
  category: 't_junctions',
  description: 'Two walls crossing in the middle of a 6 m square: four rooms.',
  plan: buildPlan({
    segs: [...rect(0, 0, 6000, 6000), [0, 3000, 6000, 3000], [3000, 0, 3000, 6000]],
    rooms: [
      { name: 'NW', at: [1500, 1500] },
      { name: 'NE', at: [4500, 1500] },
      { name: 'SW', at: [1500, 4500] },
      { name: 'SE', at: [4500, 4500] },
    ],
  }),
  expected: {
    rooms: 4,
    faces: 4,
    areas: { room1: 9_000_000, room2: 9_000_000, room3: 9_000_000, room4: 9_000_000 },
    findings: ['PL-GEO-04'],
  },
});
