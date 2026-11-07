import type { PlanBrief } from '@tatva/contracts';
import { generatePlans } from '../generate';
import { DEFAULT_BRIEF } from '../language';
import { TATVA_DRAWN_LICENCE, type RecognitionLabel } from './labels';
import { type BenchLayout, HAND_LAYOUTS, layoutFromScene } from './layouts';
import { DRAW_PROFILES, type DrawProfile, type RenderedBenchImage } from './render';

/**
 * The DS-022 benchmark set `recognition-v0` (D-DS-076): 66 Tatva-drawn images, three per layout,
 * from 18 `generatePlans` layouts and 4 hand-written diagonal layouts. No founder-supplied,
 * licensed, web-found or member image is in this version.
 */

export const RECOGNITION_SET = 'recognition-v0';

export type BenchSplit = 'dev' | 'holdout';

/** Briefs whose three variants become layouts. */
export const BENCH_BRIEFS: { id: string; brief: PlanBrief }[] = [
  {
    id: 'gen-1bhk',
    brief: {
      ...DEFAULT_BRIEF,
      bedrooms: 1,
      bathrooms: 1,
      plot_width_mm: 7_500,
      plot_depth_mm: 10_000,
    },
  },
  { id: 'gen-2bhk', brief: { ...DEFAULT_BRIEF } },
  {
    id: 'gen-2bhk-open',
    brief: { ...DEFAULT_BRIEF, kitchen: 'open', plot_width_mm: 9_000, plot_depth_mm: 13_000 },
  },
  {
    id: 'gen-3bhk',
    brief: {
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 2,
      plot_width_mm: 10_000,
      plot_depth_mm: 14_000,
    },
  },
  {
    id: 'gen-3bhk-house',
    brief: {
      ...DEFAULT_BRIEF,
      home: 'independent_house',
      bedrooms: 3,
      bathrooms: 3,
      plot_width_mm: 10_000,
      plot_depth_mm: 15_000,
    },
  },
  {
    id: 'gen-4bhk',
    brief: {
      ...DEFAULT_BRIEF,
      bedrooms: 4,
      bathrooms: 4,
      plot_width_mm: 12_000,
      plot_depth_mm: 15_000,
    },
  },
];

/** Builds the 22 layouts. Run only when the set is (re)generated; the result is frozen as JSON. */
export function buildBenchLayouts(): BenchLayout[] {
  const out: BenchLayout[] = [];
  for (const { id, brief } of BENCH_BRIEFS) {
    const res = generatePlans(brief);
    if (!res.ok) throw new Error(`${id}: generatePlans refused the brief: ${res.reason}`);
    for (const v of res.variants)
      out.push(
        layoutFromScene(
          `${id}-${v.key.toLowerCase()}`,
          `generatePlans (DS-022 brief ${id}, variant ${v.key})`,
          v.scene,
        ),
      );
  }
  return [...out, ...HAND_LAYOUTS];
}

export interface BenchImageSpec {
  id: string;
  layout: string;
  profile: DrawProfile;
  seed: number;
  split: BenchSplit;
}

/** Three images per layout; profiles cycle; about 30% holdout (D-DS-076). */
export function benchImageSpecs(layoutIds: string[]): BenchImageSpec[] {
  const specs: BenchImageSpec[] = [];
  layoutIds.forEach((layout, li) => {
    for (let j = 0; j < 3; j++) {
      const i = li * 3 + j;
      specs.push({
        id: `rv0-${String(i + 1).padStart(3, '0')}`,
        layout,
        profile: DRAW_PROFILES[i % DRAW_PROFILES.length]!,
        seed: 1_000 + i * 7_919,
        split: [2, 5, 8].includes(i % 10) ? 'holdout' : 'dev',
      });
    }
  });
  return specs;
}

/** Assembles the full label of a drawn image once its pixels are hashed. */
export function benchLabel(
  spec: BenchImageSpec,
  rendered: RenderedBenchImage,
  sha256: string,
): RecognitionLabel {
  const { width, height, ...rest } = rendered.label;
  return {
    version: rest.version,
    id: spec.id,
    image: { file: `${spec.id}.png`, width, height, sha256, hash_of: 'grey_pixels' },
    licence: TATVA_DRAWN_LICENCE,
    scale: rest.scale,
    walls: rest.walls,
    openings: rest.openings,
    dimension_texts: rest.dimension_texts,
    tags: rest.tags,
  };
}
