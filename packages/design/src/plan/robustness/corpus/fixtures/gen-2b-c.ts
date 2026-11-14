import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-2b-c.json';

export default fixture({
  id: 'gen-2b-c',
  category: 'generator',
  description:
    'PS-1 generator variant C for a 2-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 9,
    faces: 9,
    areas: {
      living: 23_027_500,
      dining: 13_572_500,
      kitchen: 6_840_000,
      bath2: 3_060_000,
      pooja: 9_810_000,
      passage: 14_490_000,
      bed1: 19_210_000,
      bath1: 3_420_000,
      bed2: 14_570_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-02',
      'PL-VENT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
