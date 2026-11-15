import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-1b-b.json';

export default fixture({
  id: 'gen-1b-b',
  category: 'generator',
  description:
    'PS-1 generator variant B for a 1-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 6,
    faces: 6,
    areas: {
      living: 19_635_000,
      dining: 14_280_000,
      kitchen: 10_710_000,
      passage: 7_875_000,
      bed1: 18_150_000,
      bath1: 4_350_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-01',
      'RM-02',
      'PL-KIT-01',
    ],
  },
});
