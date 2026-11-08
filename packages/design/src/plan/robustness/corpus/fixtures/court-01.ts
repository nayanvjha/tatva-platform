import { buildPlan, fixture, rect } from '../define';

export default fixture({
  id: 'court-01',
  category: 'courtyards',
  description: 'A 10 m square home round a 2 m courtyard: the courtyard is a hole in the room.',
  plan: buildPlan({
    segs: [...rect(0, 0, 10000, 10000), ...rect(4000, 4000, 2000, 2000)],
    rooms: [{ name: 'Home', at: [1000, 1000] }],
  }),
  expected: {
    rooms: 1,
    faces: 2,
    areas: { room1: 96_000_000 },
    findings: ['PL-GEO-04'],
  },
});
