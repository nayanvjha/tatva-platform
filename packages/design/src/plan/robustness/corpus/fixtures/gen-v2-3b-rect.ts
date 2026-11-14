import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-v2-3b-rect.json';

export default fixture({
  id: 'gen-v2-3b-rect',
  category: 'generator',
  description:
    'Generator v2 (DS-019) variant A for a 3-bedroom brief with pooja and utility, 10 m by 14 m (benchmark r08), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 11,
    faces: 11,
    areas: {
      living: 29_610_000,
      dining: 17_390_000,
      kitchen: 11_137_500,
      utility: 4_812_500,
      pooja: 3_575_000,
      bed1: 20_420_000,
      bed2: 15_400_000,
      bed3: 15_400_000,
      bath1: 3_780_000,
      bath2: 5_087_500,
      passage: 13_387_500,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-MEAS-01',
      'PL-VENT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
