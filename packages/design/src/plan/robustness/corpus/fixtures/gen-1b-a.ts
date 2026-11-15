import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-1b-a.json';

export default fixture({
  id: 'gen-1b-a',
  category: 'generator',
  description:
    'PS-1 generator variant A for a 1-bedroom brief (the golden-test brief), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 6,
    faces: 6,
    areas: {
      living: 19_035_000,
      dining: 11_340_000,
      kitchen: 6_175_000,
      bath1: 6_080_000,
      passage: 9_870_000,
      bed1: 22_500_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-MEAS-01',
      'RM-02',
    ],
  },
});
