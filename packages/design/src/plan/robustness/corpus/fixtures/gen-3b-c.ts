import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-3b-c.json';

export default fixture({
  id: 'gen-3b-c',
  category: 'generator',
  description:
    'PS-1 generator variant C for a 3-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 13,
    faces: 13,
    areas: {
      living: 19_800_000,
      dining: 11_550_000,
      balcony: 5_250_000,
      kitchen: 7_650_000,
      pooja: 2_430_000,
      utility: 4_860_000,
      bath3: 5_130_000,
      passage: 14_700_000,
      bed1: 12_225_000,
      bath1: 3_780_000,
      bed2: 10_080_000,
      bath2: 3_780_000,
      bed3: 10_395_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-01',
      'RM-01',
      'RM-02',
      'PL-KIT-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
