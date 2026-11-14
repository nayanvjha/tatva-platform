import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-4b-c.json';

export default fixture({
  id: 'gen-4b-c',
  category: 'generator',
  description:
    'PS-1 generator variant C for a 4-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 14,
    faces: 14,
    areas: {
      living: 28_350_000,
      dining: 16_650_000,
      kitchen: 9_360_000,
      store: 3_240_000,
      bath4: 12_510_000,
      passage: 17_640_000,
      bed1: 17_685_000,
      bath1: 3_840_000,
      bed2: 16_695_000,
      bath2: 3_600_000,
      bed3: 16_695_000,
      bath3: 3_600_000,
      bed4: 15_375_000,
      study: 14_760_000,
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
      'PL-MEAS-01',
      'PL-WIN-01',
      'PL-WIN-01',
      'RM-01',
      'RM-01',
      'RM-02',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
    ],
  },
});
