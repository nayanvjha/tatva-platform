import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'vastu-01-on',
  category: 'vastu',
  description: 'Vastu on and the facing set: preference findings appear.',
  plan: buildPlan({
    segs: [...rect(0, 0, 8000, 8000), [4000, 0, 4000, 8000], [0, 4000, 8000, 4000]],
    rooms: [
      { name: 'Kitchen', at: [2000, 2000], type: 'kitchen' },
      { name: 'Bedroom', at: [6000, 2000], type: 'master_bedroom' },
      { name: 'Pooja', at: [2000, 6000], type: 'pooja' },
      { name: 'Living', at: [6000, 6000], type: 'living' },
    ],
    facing: 'north',
    vastu: true,
  }),
  expected: {
    rooms: 4,
    faces: 4,
    areas: { room1: 16_000_000, room2: 16_000_000, room3: 16_000_000, room4: 16_000_000 },
    findings: [
      'PL-GEO-04',
      'PL-VASTU-01',
      'PL-VASTU-02',
      'PL-VASTU-03',
      'PL-WIN-01',
      'PL-WIN-01',
      'PL-WIN-01',
      'PL-VENT-02',
    ],
  },
});
