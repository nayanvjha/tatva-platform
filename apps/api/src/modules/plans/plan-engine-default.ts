import type { PlanGeneratorEngine } from '@tatva/contracts';

/**
 * BF-046 (D-BF-0463, REVIEW): the engine `POST /plans/generate` uses when a request names none.
 * The setting `features.plan_generator_v2` on means v2 everywhere. With it off, local and test
 * servers use v2 (generator v1 refuses most briefs since BF-043, D-BF-0438), while staging and
 * production keep v1 until the founder turns the setting on (SD-15). Seed 033 is unchanged.
 */
export function planEngineDefault(settingOn: boolean, appEnv: string): PlanGeneratorEngine {
  if (settingOn) return 'v2';
  return appEnv === 'local' || appEnv === 'test' ? 'v2' : 'v1';
}
