import { Me, VerificationRequirements, type ProfessionalSelf } from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import { FileText, IdCard, Image as ImageIcon, Users, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, NetworkError } from './api';
import { useAuth } from './auth';

/** "Step n of 7" for P-02 to P-07 (pro-onboarding sheet, step numbering table). */
export const STEP_TOTAL = 7;
export const STEP_NAME: Record<string, string> = {
  'P-02': 'Category',
  'P-03': 'Service area',
  'P-04': 'Services',
  'P-05': 'Your work',
  'P-06': 'Verification',
  'P-07': 'Preview',
};

/** Disabled reason while offline on P-02 (save and continue) and P-03, P-04, P-12 (save). */
export const OFFLINE_CONTINUE = 'Connect to the internet to save and continue.';
export const OFFLINE_SAVE = 'Connect to the internet to save.';

/** One requirement row on P-01: an icon and the words. */
export interface RequirementRow {
  icon: LucideIcon;
  label: string;
}

const PROOF_NAME: Record<string, string> = {
  gst: 'GST',
  trade_licence: 'trade licence',
  udyam: 'Udyam registration',
};
const NUMBER_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

const listOf = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;

/** Rows for P-01 from the requirements setting; unknown document types are left out. */
export function requirementRows(req: VerificationRequirements): RequirementRow[] {
  const rows: RequirementRow[] = [];
  for (const doc of req.documents) {
    if (doc.doc_type === 'government_photo_id') {
      rows.push({ icon: IdCard, label: 'A government photo ID' });
    } else if (doc.doc_type === 'business_proof') {
      const names = (doc.one_of ?? []).map((k) => PROOF_NAME[k]).filter(Boolean) as string[];
      rows.push({
        icon: FileText,
        label: names.length ? `Business proof: ${listOf(names)}` : 'Business proof',
      });
    } else if (doc.doc_type === 'coa_registration') {
      rows.push({
        icon: FileText,
        label: 'Council of Architecture registration number, for architects only',
      });
    }
  }
  const refs = req.references_required;
  if (refs > 0) {
    const word = NUMBER_WORD[refs] ?? String(refs);
    rows.push({
      icon: Users,
      label:
        refs === 1
          ? `${word} reference who has worked with you`
          : `${word} references who have worked with you`,
    });
  }
  if (req.min_portfolio_images > 0) {
    rows.push({
      icon: ImageIcon,
      label: `At least ${req.min_portfolio_images} photos of your work`,
    });
  }
  return rows;
}

/** The seeded set, shown with a note when the setting cannot be read ("Requirements list failed"). */
export const FALLBACK_REQUIREMENTS: VerificationRequirements = {
  documents: [
    { doc_type: 'government_photo_id', required: true },
    { doc_type: 'business_proof', one_of: ['gst', 'trade_licence', 'udyam'], required: true },
  ],
  references_required: 2,
  min_portfolio_images: 3,
};

/** Loads the requirements setting for P-01. */
export function useRequirements() {
  const [rows, setRows] = useState<RequirementRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api
      .request('/professionals/requirements', { schema: VerificationRequirements })
      .then((r) => active && setRows(requirementRows(r)))
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setRows(requirementRows(FALLBACK_REQUIREMENTS));
      });
    return () => {
      active = false;
    };
  }, []);
  return { rows, failed };
}

/** What a failed save means for the screen (pro-onboarding sheet, error branches). */
export type SaveProblem =
  { kind: 'rate'; minutes: number } | { kind: 'session' } | { kind: 'role' } | { kind: 'failed' };

export function saveProblem(err: unknown): SaveProblem {
  if (err instanceof ApiError) {
    if (err.code === 'RATE_LIMITED') {
      const s = typeof err.details.retry_after_s === 'number' ? err.details.retry_after_s : 60;
      return { kind: 'rate', minutes: Math.max(1, Math.ceil(s / 60)) };
    }
    if (err.code === 'SESSION_EXPIRED' || err.code === 'UNAUTHENTICATED') {
      return { kind: 'session' };
    }
    if (err.code === 'ROLE_REQUIRED') return { kind: 'role' };
  }
  return { kind: 'failed' };
}

/** True when the request never reached Tatva (P-01 "Request failed in flight"). */
export const isNetworkError = (err: unknown) => err instanceof NetworkError;

/**
 * A rate limit as a countdown: the screen keeps the action off until the wait ends, then turns
 * it back on (P-02 "Too many changes", P-12 "Too many saves").
 */
export function useRateLimit() {
  const [minutes, setMinutes] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);
  const start = useCallback(
    (m: number) => {
      stop();
      setMinutes(m);
      timer.current = setInterval(() => {
        setMinutes((v) => {
          if (v === null || v <= 1) {
            stop();
            return null;
          }
          return v - 1;
        });
      }, 60_000);
    },
    [stop],
  );
  useEffect(() => stop, [stop]);
  return { limited: minutes !== null, minutes, start };
}

/**
 * The active role (pro-onboarding "Active role is homeowner"): a professional who is using Tatva
 * as a homeowner sees a card with one action that switches and reloads the step.
 */
export function useProfessionalRole() {
  const { state, setMe } = useAuth();
  const [refused, setRefused] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = state.kind === 'signed_in' ? state.me : null;
  const mismatch = refused || me?.active_role === 'homeowner';
  const switchToProfessional = useCallback(async () => {
    setSwitching(true);
    setError(null);
    try {
      const next = await api.request('/me/active-role', {
        method: 'PATCH',
        body: { role: 'professional' },
        schema: Me,
      });
      setMe(next);
      setRefused(false);
      return true;
    } catch {
      setError("We couldn't switch roles. Try again.");
      return false;
    } finally {
      setSwitching(false);
    }
  }, [setMe]);
  return {
    me,
    mismatch,
    markRefused: () => setRefused(true),
    switchToProfessional,
    switching,
    error,
  };
}

/** Local draft of P-02 kept when the session ends while saving (Moment 3c). */
export interface CategoryDraft {
  primary: string | null;
  additional: string[];
  years: number | null;
  team: number | null;
  business: string;
  gstin: string;
  coa: string;
}
const DRAFT_KEY = 'tatva.pro.p02-draft';

export const categoryDraft = {
  async save(d: CategoryDraft) {
    await SecureStore.setItemAsync(DRAFT_KEY, JSON.stringify(d), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async read(): Promise<CategoryDraft | null> {
    try {
      const raw = await SecureStore.getItemAsync(DRAFT_KEY);
      return raw ? (JSON.parse(raw) as CategoryDraft) : null;
    } catch {
      return null;
    }
  },
  async clear() {
    await SecureStore.deleteItemAsync(DRAFT_KEY).catch(() => undefined);
  },
};

/** "DLF Phase 2, Sushant Lok, Golf Course Road and 2 more" (P-12 summary rows). */
export function summarise(names: string[], shown = 3): string {
  if (names.length <= shown) return names.join(', ');
  return `${names.slice(0, shown).join(', ')} and ${names.length - shown} more`;
}

/** "18 Oct 2026" in India time. */
export function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));
}

/** Categories that may be shown as titles: Architect only after the COA check (P-07). */
export function shownCategories(pro: ProfessionalSelf) {
  return pro.categories.filter((c) => c.requires_registration !== 'coa' || !!pro.coa_checked_at);
}
