import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-2b-a.json';

export default fixture({
  id: 'gen-2b-a',
  category: 'generator',
  description:
    'PS-1 generator variant A for a 2-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 9,
    faces: 9,
    areas: {
      living: 24_012_500,
      dining: 14_237_500,
      kitchen: 5_775_000,
      bath2: 2_625_000,
      pooja: 8_295_000,
      passage: 11_655_000,
      bed1: 20_750_000,
      bath1: 4_320_000,
      bed2: 16_330_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-02',
      'RM-04',
      'PL-VENT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
