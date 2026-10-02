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

/** Loads the caller's professional profile; `null` means not started yet (404 not_started). */
export function useProfessional() {
  const [pro, setPro] = useState<ProfessionalSelf | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .request('/professionals/me', { schema: ProfessionalSelf })
      .then((p) => active && setPro(p))
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) setPro(null);
        else setError(messageFor(err));
      });
    return () => {
      active = false;
    };
  }, [version]);
  const reload = useCallback(() => {
    setError(null);
    setPro(undefined);
    setVersion((v) => v + 1);
  }, []);
  return { pro, setPro, error, reload, loading: pro === undefined && !error };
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
 * Where each saved step resumes. P-05 (portfolio, P6) and P-06 (verification, P7) are not built
 * yet, so they resume at the preview (D-P4-05).
 */
export function routeForStep(step: string | null | undefined): Href {
  switch (step) {
    case 'P-03':
      return '/onboarding/pro/area';
    case 'P-04':
      return '/onboarding/pro/services';
    case 'P-05':
    case 'P-06':
    case 'P-07':
      return '/onboarding/pro/preview';
    default:
      return '/onboarding/pro/category';
  }
}

/** Named completeness items (REQ-PRO-008), never a percentage. */
export const MISSING_LABEL: Record<MissingItem, string> = {
  business_name: 'Add your business name',
  bio: 'Add a short bio',
  primary_category: 'Choose a main category that is still offered',
  services: 'Choose the services you offer',
  localities: 'Choose where you work',
  portfolio_images: 'Add at least 3 photos of your work',
  verification_documents: 'Submit your verification documents',
};

/** Items that later builds make possible; the app says so instead of offering a dead end. */
export const MISSING_LATER: Partial<Record<MissingItem, string>> = {
  portfolio_images: 'Adding photos arrives in the next build.',
  verification_documents: 'Verification arrives in a later build.',
};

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
