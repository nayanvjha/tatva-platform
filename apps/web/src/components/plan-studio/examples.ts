import type { PlanBrief, PlanFinding, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  builtUpArea,
  generatePlansMultiFloor,
  generatePlansV2,
  isMultiFloorBrief,
  validatePlan,
} from '@tatva/design';
import { withFloorSummary } from './FloorsStep';

/**
 * BF-012 (D-BF-0122): three example homes, made in the browser by the layout engine from fixed
 * briefs. The engine's seed is a hash of the brief (`seedFor`), so a fixed brief is a fixed seed
 * and the same example comes out every time. Each goes through the same path the wizard uses with
 * generator v2: one floor through `generatePlansV2`, two floors through `generatePlansMultiFloor`
 * with the wizard's floor summary. The first layout (the engine's best score) is the example.
 *
 * An example is shown only when `validatePlan` finds no error and no `PL-SITE-*` finding
 * (`exampleProblem`). The fixed briefs below pass that test (`examples.test.ts`).
 */
export interface ExampleBrief {
  id: 'flat-2bhk' | 'house-3bhk' | 'house-4bhk-two-floors';
  /** The plan's name when opened. */
  name: string;
  /** The brief in plain words, shown beside the example. */
  words: string;
  brief: PlanBrief;
}

const FT = 304.8;
const ft = (n: number) => Math.round((n * FT) / 50) * 50;

export const EXAMPLE_BRIEFS: readonly ExampleBrief[] = [
  {
    id: 'flat-2bhk',
    name: 'Example: 2BHK flat',
    words: 'A 2BHK flat about 30 by 40 feet, with two bedrooms, two bathrooms and an open kitchen.',
    brief: {
      home: 'apartment',
      plot_width_mm: ft(30),
      plot_depth_mm: ft(40),
      facing: null,
      bedrooms: 2,
      bathrooms: 2,
      kitchen: 'open',
      extras: [],
      priorities: [],
      vastu: false,
      budget: 'unknown',
    },
  },
  {
    id: 'house-3bhk',
    name: 'Example: 3BHK house',
    words:
      'A 3BHK independent house on a 30 by 40 feet plot, east facing, with three bedrooms, two bathrooms, a closed kitchen and a pooja room.',
    brief: {
      home: 'independent_house',
      plot_width_mm: ft(30),
      plot_depth_mm: ft(40),
      facing: 'east',
      bedrooms: 3,
      bathrooms: 2,
      kitchen: 'closed',
      extras: ['pooja'],
      priorities: [],
      vastu: false,
      budget: 'unknown',
    },
  },
  {
    id: 'house-4bhk-two-floors',
    name: 'Example: 4BHK house on two floors',
    words:
      'A 4BHK house on two floors on a 40 by 60 feet plot, north facing. Ground floor: two bedrooms, two bathrooms, a closed kitchen and a pooja room. First floor: two bedrooms, two bathrooms and a balcony. One home with a stair inside.',
    brief: withFloorSummary({
      home: 'independent_house',
      plot_width_mm: ft(40),
      plot_depth_mm: ft(60),
      facing: 'north',
      bedrooms: 4,
      bathrooms: 4,
      kitchen: 'closed',
      extras: [],
      priorities: [],
      vastu: false,
      budget: 'unknown',
      kind: 'duplex',
      stair: 'internal',
      floors: [
        { bedrooms: 2, bathrooms: 2, kitchen: 'closed', extras: ['pooja'] },
        { bedrooms: 2, bathrooms: 2, kitchen: 'none', extras: ['balcony'] },
      ],
    }),
  },
];

export interface ExampleHome {
  id: ExampleBrief['id'];
  name: string;
  words: string;
  scene: PlanScene;
  rooms: number;
  /** Built-up area over every floor, in square millimetres; null when it cannot be measured. */
  builtUpMm2: number | null;
}

/** Why a generated example may not be shown, or null when it may. */
export function exampleProblem(findings: readonly PlanFinding[]): string | null {
  const bad = findings.find((f) => f.severity === 'error' || f.rule_id.startsWith('PL-SITE-'));
  return bad ? bad.rule_id : null;
}

/** One example home, or null when the engine refuses or the checks fail. Never throws. */
export function makeExample(e: ExampleBrief): ExampleHome | null {
  try {
    const res = isMultiFloorBrief(e.brief)
      ? generatePlansMultiFloor({ brief: e.brief, site: null })
      : generatePlansV2({ brief: e.brief, site: null });
    if (!res.ok) return null;
    const first = res.variants[0];
    if (!first) return null;
    const scene: PlanScene = { ...first.scene, name: e.name };
    if (exampleProblem(validatePlan(scene))) return null;
    let total = 0;
    for (const level of scene.levels) {
      const a = builtUpArea(scene, analysePlan(scene, level.id), level.id);
      if (a.value_mm2 === null) {
        total = Number.NaN;
        break;
      }
      total += a.value_mm2;
    }
    return {
      id: e.id,
      name: e.name,
      words: e.words,
      scene,
      rooms: scene.rooms.length,
      builtUpMm2: Number.isFinite(total) ? total : null,
    };
  } catch {
    return null;
  }
}
