import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-v2-3b-splayed.json';

export default fixture({
  id: 'gen-v2-3b-splayed',
  category: 'generator',
  description:
    'Generator v2 (DS-019) variant A for a 3-bedroom brief on a splayed plot, rooms clipped to the angled side (benchmark t02), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 10,
    faces: 10,
    areas: {
      living: 30_882_600,
      dining: 19_135_000,
      kitchen: 14_720_000,
      pooja: 4_210_370,
      bed1: 33_874_500,
      bed2: 20_512_288,
      bed3: 21_356_000,
      bath1: 3_780_000,
      bath2: 6_670_000,
      passage: 9_135_000,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',

      'PL-MEAS-01',
      'PL-SITE-02',
      'PL-VASTU-01',
      'PL-VASTU-02',
      'PL-VASTU-03',
      'PL-VENT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
