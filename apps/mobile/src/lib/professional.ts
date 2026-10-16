import {
  ProfessionalSelf,
  ProfessionalUpdateResult,
  type MissingItem,
  type OnboardingStep,
} from '@tatva/contracts';
import type { Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { messageFor } from './errors';

/** The last profile read in this session, for the offline preview (P-07 "Offline, cached"). */
let cached: { pro: ProfessionalSelf; at: number } | null = null;
export const cachedProfessional = () => cached;

/** Loads the caller's professional profile; `null` means not started yet (404 not_started). */
export function useProfessional() {
  const [pro, setPro] = useState<ProfessionalSelf | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .request('/professionals/me', { schema: ProfessionalSelf })
      .then((p) => {
        cached = { pro: p, at: Date.now() };
        if (active) setPro(p);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) setPro(null);
        else {
          setError(messageFor(err));
          setErrorCode(err instanceof ApiError ? err.code : null);
        }
      });
    return () => {
      active = false;
    };
  }, [version]);
  const reload = useCallback(() => {
    setError(null);
    setErrorCode(null);
    setPro(undefined);
    setVersion((v) => v + 1);
  }, []);
  /** Re-reads without clearing what is on screen (return from an edit screen). */
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { pro, setPro, error, errorCode, reload, refresh, loading: pro === undefined && !error };
}

/** Saves the onboarding step reached (PROFILE-012: resume where the professional left off). */
export async function saveStep(step: OnboardingStep): Promise<void> {
  await api.request('/professionals/me', {
    method: 'PATCH',
    body: { onboarding_step: step },
    schema: ProfessionalUpdateResult,
  });
}

/**
 * Where each saved step resumes: P-05 the first portfolio project (P6), P-06 verification (P7),
 * P-07 the preview. The order is P-04, P-05, P-06, P-07 (D-P7-23 retires the D-P6-11 skip).
 */
export function routeForStep(step: string | null | undefined): Href {
  switch (step) {
    case 'P-03':
      return '/onboarding/pro/area';
    case 'P-04':
      return '/onboarding/pro/services';
    case 'P-05':
      return '/onboarding/pro/portfolio';
    case 'P-06':
      return '/onboarding/pro/verification';
    case 'P-07':
      return '/onboarding/pro/preview';
    default:
      return '/onboarding/pro/category';
  }
}

/**
 * Named completeness items (REQ-PRO-008), never a percentage; wording and order from the
 * pro-profile sheet ("Finish your profile, all seven items", VERIFY-026).
 */
export const MISSING_LABEL: Record<MissingItem, string> = {
  business_name: 'Add your business name',
  bio: 'Add a short bio',
  primary_category: 'Choose your main category',
  services: 'Add the services you offer',
  localities: 'Add the areas you serve',
  portfolio_images: 'Add at least 3 project photos',
  verification_documents: 'Submit your verification documents',
};
export const MISSING_ORDER: MissingItem[] = [
  'business_name',
  'bio',
  'primary_category',
  'services',
  'localities',
  'portfolio_images',
  'verification_documents',
];

/** Where each item is fixed (pro-profile sheet): P-12 fields, P-02, P-04, P-03, P-13, P-06. */
export const MISSING_ROUTE: Partial<Record<MissingItem, Href>> = {
  primary_category: '/onboarding/pro/category?from=edit',
  services: '/onboarding/pro/services?from=edit',
  localities: '/onboarding/pro/area?from=edit',
  portfolio_images: '/portfolio',
  verification_documents: '/pro/verification/documents',
};

/**
 * Items that later builds make possible; the app says so instead of offering a dead end. Empty
 * since P7: project photos open the Portfolio tab (D-P6-95) and verification opens P-06.
 */
export const MISSING_LATER: Partial<Record<MissingItem, string>> = {};

/** Field-level message for a 400 VALIDATION_FAILED, keyed by field path. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return {};
  const fields = (err.details.fields ?? []) as { path: string; rule: string }[];
  const out: Record<string, string> = {};
  for (const f of fields) {
    out[f.path] =
      f.path === 'gstin'
        ? "This GSTIN doesn't look right. A GSTIN has 15 characters. Check it or leave the field empty."
        : 'Check this field.';
  }
  return out;
}
