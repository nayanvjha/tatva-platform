import { PlanScene } from '@tatva/contracts';
import { fixture } from '../define';
import json from '../generator/gen-v2-2b-l-plot.json';

export default fixture({
  id: 'gen-v2-2b-l-plot',
  category: 'generator',
  description:
    'Generator v2 (DS-019) variant A for a 2-bedroom brief on an L-shaped plot with setbacks (benchmark l01), frozen on 8 Nov 2026.',
  plan: PlanScene.parse(json),
  expected: {
    rooms: 8,
    faces: 8,
    areas: {
      living: 34_085_000,
      dining: 20_187_500,
      kitchen: 14_892_500,
      bed1: 21_451_900,
      bed2: 17_635_500,
      bath1: 3_762_500,
      bath2: 6_789_500,
      passage: 11_653_500,
    },
    findings: [
      // BF-045: the frozen 600 by 450 mm ventilators (0.27 m²) are under the HBC 7.4(1) figure.
      'PL-VENT-01',
      'PL-MEAS-01',
      'RM-02',
      'PL-KIT-01',
      'PL-VENT-01',
      'PL-WET-01',
      'PL-WET-02',
    ],
  },
});
