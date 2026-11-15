import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-4b-a.json';

export default fixture({
  id: 'gen-4b-a',
  category: 'generator',
  description:
    'PS-1 generator variant A for a 4-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 14,
    faces: 14,
    areas: {
      living: 26_047_500,
      dining: 15_352_500,
      study: 7_650_000,
      kitchen: 5_850_000,
      store: 3_000_000,
      bath4: 16_350_000,
      passage: 15_750_000,
      bed1: 22_410_000,
      bath1: 3_840_000,
      bed2: 19_635_000,
      bath2: 3_240_000,
      bed3: 19_635_000,
      bath3: 3_240_000,
      bed4: 18_000_000,
    },
    // DS-014 (D-DS-113): room minimums read the true width inside the wall faces, so a narrow-room
    // warning bounded by a 115 mm wall clears (the same change as the DS-006 golden outputs).
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'PL-WIN-01',
      'PL-WIN-01',
      'PL-WIN-01',
      'RM-01',
      'RM-01',
      'RM-02',
      'PL-VENT-02',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
    ],
  },
});
