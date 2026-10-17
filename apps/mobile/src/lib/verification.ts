import {
  ProfessionalDashboard,
  VerificationRequirementsDetail,
  VerificationStatusView,
  type IdNumberRule,
  type VerificationDocType,
} from '@tatva/contracts';
import { verificationReasonText } from '@tatva/core';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import { slotCopy } from '@/components/verification/copy';
import { api, ApiError } from './api';
import { formatDay, formatTime } from './dates';
import { messageFor } from './errors';

/**
 * The verification data layer for P-06, P-11 and the header chip (P7-PLAN T28): the requirements
 * standard, the owner status view, the dashboard chip, the device draft kept for 24 hours after
 * "Finish later" (D-P7-07), and the pure rules the screens share. Nothing here ever holds an ID
 * number or a reference phone beyond the form that typed it.
 */

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

/** `GET /verification/requirements`: the standard, resolved for the signed-in professional. */
export function useVerificationRequirements() {
  const [req, setReq] = useState<VerificationRequirementsDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .request('/verification/requirements', { schema: VerificationRequirementsDetail })
      .then((r) => {
        if (active) {
          setReq(r);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(messageFor(err));
      });
    return () => {
      active = false;
    };
  }, [version]);
  const reload = useCallback(() => {
    setError(null);
    setReq(null);
    setVersion((v) => v + 1);
  }, []);
  /** Reads again without clearing the screen (back from P-12 with a COA number). */
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { req, error, reload, refresh, loading: !req && !error };
}

/** The last status read in this session, for P-11 "Offline, cached". */
let statusCache: { view: VerificationStatusView; at: number } | null = null;
export const cachedStatus = () => statusCache;
/** Tests start from an empty cache. */
export const resetVerificationCache = () => {
  statusCache = null;
  chipCache = null;
  chipCacheAt = null;
};

/** `GET /professionals/me/verification` (P-11, P-06 mode). */
export function useVerificationStatus() {
  const [view, setView] = useState<VerificationStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .request('/professionals/me/verification', { schema: VerificationStatusView })
      .then((v) => {
        statusCache = { view: v, at: Date.now() };
        if (!active) return;
        setView(v);
        setError(null);
        setErrorCode(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(messageFor(err));
        setErrorCode(err instanceof ApiError ? err.code : null);
      });
    return () => {
      active = false;
    };
  }, [version]);
  const reload = useCallback(() => {
    setError(null);
    setErrorCode(null);
    setView(null);
    setVersion((v) => v + 1);
  }, []);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { view, setView, error, errorCode, reload, refresh, loading: !view && !error };
}

/** The chip and banner read (`GET /professionals/me/dashboard`), kept for the session. */
let chipCache: ProfessionalDashboard | null = null;
/** When the session's dashboard was last read (P-10 "Last updated"). */
let chipCacheAt: number | null = null;
export const cachedDashboard = () => (chipCache ? { dash: chipCache, at: chipCacheAt ?? 0 } : null);

/**
 * The dashboard for the header chip (P-13, P-07) and P-10. The last answer of this session stays
 * on screen when a later read fails: `error` says the refresh failed and `at` when the shown
 * answer was read. Nothing is kept beyond the app session, so a banner is never guessed from an
 * older cache (P-10 "Refresh failed, cached").
 */
export function useVerificationDashboard(enabled = true) {
  const [dash, setDash] = useState<ProfessionalDashboard | null>(chipCache);
  const [at, setAt] = useState<number | null>(chipCacheAt);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    api
      .request('/professionals/me/dashboard', { schema: ProfessionalDashboard })
      .then((d) => {
        chipCache = d;
        chipCacheAt = Date.now();
        if (!active) return;
        setDash(d);
        setAt(chipCacheAt);
        setError(null);
      })
      // The chip falls back to the profile's status; P-10 shows the failure.
      .catch((err: unknown) => {
        if (active) setError(messageFor(err));
      });
    return () => {
      active = false;
    };
  }, [enabled, version]);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  /** Reads again after a failure with nothing loaded ("Try again" on the error state). */
  const reload = useCallback(() => {
    setError(null);
    setVersion((v) => v + 1);
  }, []);
  return { dash, at, error, refresh, reload, loading: !dash && !error };
}

/**
 * Which chip the root header shows (D-P7-21, D-P7-22): the owner state while not verified, the
 * "Verified" chip for the first session after the decision, then none (the wordmark alone).
 */
export function chipState(
  status: string | null | undefined,
  dash: ProfessionalDashboard | null,
): 'not_started' | 'pending' | 'needs_more' | 'verified' | 'rejected' | 'suspended' | null {
  const state = dash?.chip.state ?? status ?? null;
  if (!state) return null;
  if (state === 'verified') return dash?.chip.first_session_after_decision ? 'verified' : null;
  return state as 'not_started' | 'pending' | 'needs_more' | 'rejected' | 'suspended';
}

// ---------------------------------------------------------------------------------------------
// Device draft ("Finish later", D-P7-07)
// ---------------------------------------------------------------------------------------------

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const DRAFT_KEY = 'tatva.pro.p06-draft';

export interface DraftPhoto {
  fileId: string;
  size: number | null;
}
export interface DraftSlot {
  docType: VerificationDocType;
  photos: DraftPhoto[];
}
export interface VerificationDraft {
  /** The professional the files belong to; another account on the phone never sees them. */
  owner: string;
  savedAt: number;
  slots: Record<string, DraftSlot>;
}

export type DraftRead =
  | { kind: 'none' }
  | { kind: 'fresh'; draft: VerificationDraft }
  | { kind: 'expired'; slots: string[] };

/**
 * Only file ids of uploads that finished are kept, never a number or a reference (the main sheet:
 * "References and numbers typed but not submitted are not kept"). After 24 hours the server has
 * deleted the files, so the slots say "This upload expired. Upload again."
 */
export const verificationDraft = {
  async save(owner: string, slots: Record<string, DraftSlot>, now = Date.now()): Promise<void> {
    const kept = Object.fromEntries(Object.entries(slots).filter(([, s]) => s.photos.length > 0));
    if (Object.keys(kept).length === 0) {
      await verificationDraft.clear();
      return;
    }
    const draft: VerificationDraft = { owner, savedAt: now, slots: kept };
    await SecureStore.setItemAsync(DRAFT_KEY, JSON.stringify(draft), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async read(owner: string, now = Date.now()): Promise<DraftRead> {
    let draft: VerificationDraft | null = null;
    try {
      const raw = await SecureStore.getItemAsync(DRAFT_KEY);
      draft = raw ? (JSON.parse(raw) as VerificationDraft) : null;
    } catch {
      draft = null;
    }
    if (!draft || draft.owner !== owner || !draft.slots) return { kind: 'none' };
    if (now - draft.savedAt >= DRAFT_TTL_MS) {
      await verificationDraft.clear();
      return { kind: 'expired', slots: Object.keys(draft.slots) };
    }
    return { kind: 'fresh', draft };
  },
  async clear(): Promise<void> {
    await SecureStore.deleteItemAsync(DRAFT_KEY).catch(() => undefined);
  },
};

// ---------------------------------------------------------------------------------------------
// P-06 rules
// ---------------------------------------------------------------------------------------------

export const P06_COPY = {
  title: 'Get verified',
  helper:
    'Only verified professionals appear in search and can receive enquiries. We usually review within 24 hours.',
  helperShort: 'Only verified professionals appear in search and can receive enquiries.',
  documents: 'Documents',
  references: 'References',
  submit: 'Submit for review',
  submitting: 'Submitting',
  finishLater: 'Finish later',
  /** Onboarding with a case already open or decided (D-P7-126). */
  continue: 'Continue',
  draftCaption: "Files you've uploaded are kept for 24 hours on this phone.",
  loadingLabel: 'Loading requirements',
  loadingLine: 'Loading what is needed.',
  /** Not drawn: written for the build (D-P7-98). */
  loadFailedTitle: "We couldn't load what is needed.",
  loadFailedBody: 'Check your connection and try again.',
  offline: 'Connect to the internet to upload documents.',
  submitFailed: "We couldn't send your documents. Nothing was submitted. Try again.",
  tryAgain: 'Try again',
  successToast: 'Submitted. We usually review within 24 hours.',
  inReviewBanner: 'Your documents are already with our team.',
  viewStatus: 'View status',
  resubmitTitle: 'We need a bit more',
  resubmitHelper: 'Send only what was asked for. Everything already accepted stays as it is.',
  nothingToResubmit: 'There is nothing to resubmit right now.',
  sendForReview: 'Send for review',
  sentToast: 'Sent for review',
  uploadAgain: 'Upload again',
  alreadyAccepted: 'This document was already accepted.',
  removeTitle: 'Remove this photo?',
  removeBody: (short: string) =>
    `Your ${short} will be removed from this phone and from Tatva. You can upload another at any time.`,
  removeConfirm: 'Remove photo',
  leaveTitle: 'Uploads in progress will stop',
  leaveBody: (n: number) =>
    n === 1
      ? 'One file is still uploading. If you leave now you will need to upload it again.'
      : `${n} files are still uploading. If you leave now you will need to upload them again.`,
  leaveStay: 'Stay and finish',
  leaveGo: 'Leave',
  kindTitle: (from: string) => `Replace the ${from}?`,
  kindBody: (to: string, from: string) =>
    `Choosing ${to} removes the photo and number you added for the ${from}.`,
  kindConfirm: 'Replace',
  kindKeep: (from: string) => `Keep ${from}`,
  coaLabel: 'Council of Architecture registration number',
  coaAdded: 'Added',
  coaEdit: 'Edit',
  coaMissingTitle: 'Add your Council of Architecture registration number.',
  coaMissingBody: 'It is part of your profile, so it is added there.',
  coaMissingAction: 'Add it in your profile',
  coaReason: 'Add your registration number to submit.',
  missingTitle: (names: string[]) => `Add these before you submit: ${names.join(', ')}.`,
  missingCount: (n: number) => (n === 1 ? '1 thing is missing.' : `${n} things are missing.`),
  /** Written for the server's first-project rule (D-P7-98). */
  firstProject: 'Your first project',
  fileChecking: 'A file is still being checked. Try again in a moment.',
  rateLimited: (m: number) => `Too many attempts. Try again in ${minutes(m)}.`,
  rateReason: (m: number) => `You can submit again in ${minutes(m)}.`,
  lastRejected: (reason: string) => `Last time we couldn't verify you: ${reason}.`,
  ownView: "Only you and Tatva's verification team can open this.",
  referenceNumbers: 'Fix the reference numbers to submit.',
  /** Written for name and relation errors (D-P7-98). */
  referenceFix: 'Fix the references to submit.',
} as const;

function minutes(m: number) {
  return m === 1 ? '1 minute' : `${m} minutes`;
}

/** "the GSTIN", "the trade licence number", "the Udyam registration number". */
const NUMBER_NAME: Readonly<Record<IdNumberRule, string>> = {
  gstin: 'the GSTIN',
  trade_licence: 'the trade licence number',
  udyam: 'the Udyam registration number',
};

/** "Check the GSTIN to submit." (main sheet "Number format wrong"). */
export const numberReason = (rule: IdNumberRule) => `Check ${NUMBER_NAME[rule]} to submit.`;

const joinAnd = (parts: string[]) =>
  parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

/** What a first submission still lacks, as the disabled reason names it. */
export interface FormGaps {
  /** Required slots without every photo ready. */
  slots: string[];
  /** All required slots (for "both documents"). */
  requiredSlots: number;
  /** Ready slots whose document takes a number that is empty. */
  numbers: IdNumberRule[];
  /** References not complete. */
  references: number;
  referencesRequired: number;
}

/**
 * The reason under a disabled "Submit for review" (main sheet): "Add both documents and 2
 * references to submit.", "Add 3 documents and 2 references to submit.", "Add the GSTIN and 2
 * references to submit."; it moves on to the next missing item as each one is added.
 */
export function gapsReason(g: FormGaps): string | null {
  const parts: string[] = [];
  if (g.slots.length > 0) {
    if (g.slots.length === g.requiredSlots && g.requiredSlots === 2) parts.push('both documents');
    else if (g.slots.length === g.requiredSlots && g.requiredSlots > 2) {
      parts.push(`${g.requiredSlots} documents`);
    } else parts.push(...g.slots.map((s) => `the ${slotCopy(s).short}`));
  }
  parts.push(...g.numbers.map((r) => NUMBER_NAME[r]));
  if (g.references > 0) {
    parts.push(
      g.references === g.referencesRequired
        ? `${g.referencesRequired} ${g.referencesRequired === 1 ? 'reference' : 'references'}`
        : g.references === 1
          ? '1 more reference'
          : `${g.references} more references`,
    );
  }
  return parts.length ? `Add ${joinAnd(parts)} to submit.` : null;
}

/** Resubmit mode: "Add the new copy and the reference to send." */
export function resubmitReason(
  documents: number,
  references: number,
  numbers: IdNumberRule[] = [],
): string | null {
  const parts: string[] = [];
  if (documents > 0) parts.push(documents === 1 ? 'the new copy' : 'the new copies');
  parts.push(...numbers.map((r) => NUMBER_NAME[r]));
  if (references > 0) parts.push(references === 1 ? 'the reference' : 'the references');
  return parts.length ? `Add ${joinAnd(parts)} to send.` : null;
}

/** "the business proof does not match your profile" from a reason sentence. */
export function reasonClause(text: string): string {
  const t = text.trim();
  const end = t.indexOf('. ');
  const first = end === -1 ? t : t.slice(0, end + 1);
  const clause = first.replace(/[.\s]+$/, '');
  return clause.charAt(0).toLowerCase() + clause.slice(1);
}

/**
 * The reason a professional reads on the phone. The P-06 and P-11 sheets word the unreadable
 * document for photos only ("Upload a clear photo showing all four corners."); every other code
 * reads as the console shows it (D-P7-99).
 */
export function ownerReasonText(code: string | null, note: string | null): string {
  if (code === 'document_unreadable') {
    return 'We could not read this document. Upload a clear photo showing all four corners.';
  }
  return verificationReasonText(code, note);
}

// ---------------------------------------------------------------------------------------------
// Dates as the verification sheets write them
// ---------------------------------------------------------------------------------------------

/** "3 Oct 2026": the day without the weekday ("Verified on 3 Oct 2026"). */
export const dayOnly = (iso: string) => formatDay(iso).split(' ').slice(1).join(' ');

/** "Oct 2026": the month homeowners see on a fact. */
export const monthOnly = (iso: string) => formatDay(iso).split(' ').slice(2).join(' ');

/** "today, 9:12 am" or "Thu 1 Oct 2026, 9:12 am" (P-11 "Last updated"). */
export function lastUpdated(at: number, now = Date.now()): string {
  const day = formatDay(new Date(at));
  return day === formatDay(new Date(now))
    ? `today, ${formatTime(new Date(at))}`
    : `${day}, ${formatTime(new Date(at))}`;
}
