/**
 * Licence permissions at the AI gateway (Track C Part 15, D-EV-06). A library asset's licence
 * carries `allowed_ai_features` and `allowed_ai_training` (migration 0031, both false by default).
 * Permission to display is never permission for AI (the founder's rule, Part 8):
 *
 * - `features` (an AI capability reads the image or its facts): only when the licence allows AI
 *   features.
 * - `training` (a model learns from it): refused always. No training pipeline exists, so even a
 *   licence that allows it is not acted on until a founder decision builds one.
 *
 * Pure, so the API and any later worker read the same rule.
 */
export type AiUse = 'features' | 'training';

export interface LibraryAiLicence {
  allowed_ai_features: boolean;
  allowed_ai_training: boolean;
}

export type AiUseRefusal = 'licence' | 'training';

/** Null when the use is allowed, else why it is refused. */
export function libraryAiRefusal(licence: LibraryAiLicence, use: AiUse): AiUseRefusal | null {
  if (use === 'training') return 'training';
  return licence.allowed_ai_features === true ? null : 'licence';
}
