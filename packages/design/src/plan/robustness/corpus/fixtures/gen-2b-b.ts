import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-2b-b.json';

export default fixture({
  id: 'gen-2b-b',
  category: 'generator',
  description:
    'PS-1 generator variant B for a 2-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 9,
    faces: 9,
    areas: {
      living: 24_252_500,
      dining: 14_170_000,
      kitchen: 10_627_500,
      passage: 9_450_000,
      bed1: 16_975_000,
      bath1: 4_200_000,
      bath2: 6_600_000,
      pooja: 5_500_000,
      bed2: 16_225_000,
    },
    // DS-014 (D-DS-113): room minimums read the true width inside the wall faces, so a narrow-room
    // warning bounded by a 115 mm wall clears (the same change as the DS-006 golden outputs).
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-02',
      'RM-04',
      'PL-KIT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
