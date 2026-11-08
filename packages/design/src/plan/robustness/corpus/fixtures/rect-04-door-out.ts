import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'rect-04-door-out',
  category: 'rectangles',
  description: 'A living room with a 1 m front door and a 1.5 m window: no findings.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000),
    rooms: [{ name: 'Living', at: [2000, 1500], type: 'living' }],
    openings: [
      { wall: 'w1', at: 2000, width: 1000 },
      { wall: 'w3', at: 2000, width: 1500, kind: 'window' },
    ],
  }),
  expected: {
    rooms: 1,
    faces: 1,
    areas: { room1: 12_000_000 },
    findings: [],
  },
});
