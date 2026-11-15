import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-4b-b.json';

export default fixture({
  id: 'gen-4b-b',
  category: 'generator',
  description:
    'PS-1 generator variant B for a 4-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 14,
    faces: 14,
    areas: {
      living: 20_445_000,
      dining: 16_920_000,
      kitchen: 12_690_000,
      study: 16_920_000,
      bed4: 17_625_000,
      passage: 12_600_000,
      bed1: 18_945_000,
      bath1: 3_480_000,
      bath4: 8_280_000,
      store: 6_900_000,
      bed2: 18_945_000,
      bath2: 3_480_000,
      bed3: 19_170_000,
      bath3: 3_600_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'PL-WIN-01',
      'RM-01',
      'RM-01',
      'RM-01',
      'RM-02',
      'RM-04',
      'PL-KIT-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
