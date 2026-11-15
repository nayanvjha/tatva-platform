import type { PlanBrief, VastuMode } from '@tatva/contracts';

/**
 * BF-192 Vastu modes in generation (spec `10` section 6). The person's answer decides how much
 * Vastu shapes a layout, never whether a layout is allowed:
 * - `follow`: a weighted goal in the v2 score (weight 25) and Vastu-led seeds first;
 * - `practical`: a smaller weight (10) and today's tie-break;
 * - `off`: generation exactly as before BF-192.
 * Hard checks and locks always win (`10` section 8): Vastu never re-admits a removed layout and
 * never changes a room minimum, coverage, FAR, setback, door, stair or lock.
 */

/** The modes generation reads (`unknown` is resolved first). */
export type GenerationVastuMode = 'follow' | 'practical' | 'off';

/**
 * SD-26 (the default when the person skips the Vastu question) is NOT decided. Until it is, a
 * skipped question behaves as `off`, the recommended option A. Change this constant only when the
 * founder records SD-26 in `13-PRODUCT-DECISION-REGISTER.md`.
 */
export const VASTU_MODE_WHEN_SKIPPED: GenerationVastuMode = 'off';

/** A requirement's mode with `unknown` resolved through SD-26's fallback. */
export function resolveVastuMode(mode: VastuMode | null | undefined): GenerationVastuMode {
  if (mode === 'follow' || mode === 'practical' || mode === 'off') return mode;
  return VASTU_MODE_WHEN_SKIPPED;
}

/** The mode a brief asks for: `vastu` off is off; on, `vastu_mode` (absent means follow). */
export function generationVastuMode(
  brief: Pick<PlanBrief, 'vastu' | 'vastu_mode'> | null | undefined,
): GenerationVastuMode {
  if (!brief?.vastu) return 'off';
  return brief.vastu_mode === 'practical' ? 'practical' : 'follow';
}

/** The Vastu score component's weight per mode (Tatva assumptions, D-BF-1920, from `10`
 * section 6). Against the six DS-019 weights that sum to 100, follow is "25 of 125". */
export const VASTU_GOAL_WEIGHTS: Record<'follow' | 'practical', number> = {
  follow: 25,
  practical: 10,
};

/** The share of each strategy's sample budget tried first with Vastu-led seeds in follow mode
 * (Tatva assumption, D-BF-1922: the first quarter). */
export const VASTU_SEED_SHARE = 0.25;

/** The score component's label. */
export const VASTU_COMPONENT_LABEL = 'Vastu preferences';

/** The progress words while generating with Vastu (follow or practical). */
export const VASTU_GENERATING_TEXT = 'Placing rooms with your Vastu preferences in mind';
