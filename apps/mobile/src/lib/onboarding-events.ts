import { track } from './analytics';

/** The P-01 to P-07 steps and their order (13 §2.3.3, D-P7-23). */
const STEP = {
  intro: { index: 1, screen: 'P-01' },
  category: { index: 2, screen: 'P-02' },
  area: { index: 3, screen: 'P-03' },
  services: { index: 4, screen: 'P-04' },
  portfolio: { index: 5, screen: 'P-05' },
  verification: { index: 6, screen: 'P-06' },
  preview: { index: 7, screen: 'P-07' },
} as const;

/**
 * `pro_onboarding_step_completed` (13 §2.3.3; P15 7.9): the professional leaves a step forward
 * after its API call succeeded. Ids and counts only. Editing a step later from P-12 is the
 * server's `pro_profile_edited`, not this.
 */
export function trackProStep(
  step: keyof typeof STEP,
  extra: { category_id?: string; additional_category_count?: number; locality_count?: number } = {},
): void {
  const s = STEP[step];
  track('pro_onboarding_step_completed', { step, step_index: s.index, ...extra }, s.screen);
}

/**
 * `ho_onboarding_step_completed` for H-04, the one homeowner step left (D-P15-05): the area was
 * saved. Step `place`, the fourth step of 13's homeowner onboarding.
 */
export function trackHomeownerPlace(localityId: string | null): void {
  track(
    'ho_onboarding_step_completed',
    { step: 'place', step_index: 4, is_skipped: localityId === null, locality_id: localityId },
    'H-04',
  );
}
