import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'door-04-narrow',
  category: 'doors',
  description: 'A 600 mm door between two bedrooms, under the 900 mm habitable minimum.',
  plan: buildPlan({
    segs: [...rect(0, 0, 8000, 4000), [4000, 0, 4000, 4000]],
    rooms: [
      { name: 'Bed 1', at: [2000, 2000], type: 'bedroom' },
      { name: 'Bed 2', at: [6000, 2000], type: 'bedroom' },
    ],
    openings: [
      { wall: 'w5', at: 2000, width: 600 },
      { wall: 'w1', at: 2000, width: 1000 },
    ],
  }),
  expected: {
    rooms: 2,
    faces: 2,
    areas: { room1: 16_000_000, room2: 16_000_000 },
    findings: ['PL-DOOR-01', 'PL-WIN-01', 'PL-WIN-01'],
  },
});
