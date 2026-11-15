import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-1b-c.json';

export default fixture({
  id: 'gen-1b-c',
  category: 'generator',
  description:
    'PS-1 generator variant C for a 1-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 6,
    faces: 6,
    areas: {
      living: 17_077_500,
      dining: 10_005_000,
      kitchen: 7_417_500,
      passage: 10_500_000,
      bed1: 24_150_000,
      bath1: 5_850_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-DOOR-01',
      'PL-MEAS-01',
      'RM-01',
    ],
  },
});
