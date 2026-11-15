import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-3b-b.json';

export default fixture({
  id: 'gen-3b-b',
  category: 'generator',
  description:
    'PS-1 generator variant B for a 3-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 13,
    faces: 13,
    areas: {
      living: 18_810_000,
      dining: 11_020_000,
      balcony: 4_940_000,
      kitchen: 6_100_000,
      pooja: 2_000_000,
      utility: 3_900_000,
      bath3: 4_200_000,
      passage: 11_707_500,
      bed1: 15_420_000,
      bath1: 3_840_000,
      bed2: 13_492_500,
      bath2: 3_360_000,
      bed3: 12_840_000,
    },
    // DS-014 (D-DS-113): room minimums read the true width inside the wall faces, so a narrow-room
    // warning bounded by a 115 mm wall clears (the same change as the DS-006 golden outputs).
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-VENT-01',
      'PL-VENT-01',

      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-01',
      'RM-02',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
