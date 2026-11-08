import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'open-01-three-sides',
  category: 'open_rooms',
  description: 'A room with only three walls.',
  plan: buildPlan({
    segs: rect(0, 0, 4000, 3000).slice(0, 3),
    rooms: [{ name: 'Open', at: [2000, 1500] }],
  }),
  expected: {
    rooms: 0,
    faces: 0,
    areas: { room1: null },
    findings: ['PL-GEO-01'],
  },
});
