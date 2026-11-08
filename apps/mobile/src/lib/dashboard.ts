import {
  VerificationReasonCode,
  type MissingItem,
  type ProfessionalDashboard,
  type ProfessionalSelf,
} from '@tatva/contracts';
import type { Href } from 'expo-router';
import type { VerificationBannerInput } from '@/components/verification/VerificationBanner';
import { formatDay } from './dates';
import { MISSING_LABEL, MISSING_ORDER, MISSING_ROUTE } from './professional';

/**
 * P-10 professional home rules (P7-PLAN T31, messaging-professional main sheet). Pure: the
 * screen reads the dashboard (route 5), the profile and the device draft and asks these
 * functions what to draw and where each action goes.
 */

/** P-10 copy written on the main sheet (titles marked PROPOSED there stay as drawn). */
export const P10_COPY = {
  loadingLabel: 'Loading your home',
  errorTitle: 'We could not load your home',
  errorBody: 'Check your connection and try again.',
  errorCode: 'TVA-HOME-503',
  refreshFailed: "We couldn't refresh your home. Try again.",
  tryAgain: 'Try again',
  checklistTitle: 'Finish your profile',
  noEnquiriesTitle: 'No enquiries yet.',
  noEnquiriesBody:
    'Homeowners find you through search. Among professionals who match a search, those with complete profiles and recent projects are listed first.',
  addProject: 'Add a project',
  preview: 'Preview your profile',
  /** 70.3 block title, kept as drawn while it holds a board only (D-A1-15). */
  purchasesTitle: 'Your purchases and boards',
  seeBoards: 'All boards',
  boardsFailed: "Boards couldn't load. Try again.",
  deletionBody: 'Until then everything works as usual. You can keep your account from Account.',
  openAccount: 'Open Account',
  /** The P-12 banner for a deactivated main category (MVP-D-061, D-P7-108). */
  newPrimaryTitle: 'Your main category is no longer offered on Tatva',
  newPrimaryBody: 'Choose a new main category so homeowners can find you.',
  newPrimaryAction: 'Choose a category',
  roleTitle: 'Switch to your professional account?',
  roleBody: 'This screen is part of your professional account.',
  roleConfirm: 'Switch and open',
  roleStay: 'Stay as homeowner',
} as const;

export const deletionTitle = (executeAfter: string) =>
  `Your account will be deleted on ${formatDay(executeAfter)}`;

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * "Good morning, Meera" in India time: morning before 12:00, afternoon before 17:00, evening
 * after (D-P7-109). Without a name the greeting stands alone.
 */
export function greeting(name: string | null | undefined, now = new Date()): string {
  const hour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

/**
 * The one verification banner, from the dashboard (D-P7-86): `draft` when the server has no case
 * and this phone keeps a fresh "Finish later" draft; none once verified, since the main sheet
 * draws no success banner (the header chip reads "Verified" for that session instead, D-P7-22).
 */
export function bannerInput(
  dash: ProfessionalDashboard,
  draftFresh: boolean,
): VerificationBannerInput | null {
  const b = dash.banner;
  switch (b.state) {
    case 'not_started':
      return draftFresh ? { state: 'draft' } : { state: 'not_started' };
    case 'pending':
      return { state: 'pending' };
    case 'needs_more':
      return { state: 'needs_more', items: b.items };
    case 'rejected': {
      const code = VerificationReasonCode.safeParse(b.reason_code);
      // The dashboard sends no note; P-11 shows it in full.
      return { state: 'rejected', reasonCode: code.success ? code.data : null, note: null };
    }
    case 'suspended':
      return b.suspended_at
        ? { state: 'suspended', suspendedAt: b.suspended_at, reasonCode: b.reason_code }
        : null;
    case 'verified':
      return null;
  }
}

/**
 * Where each banner action goes (D-P7-110). Null is "Contact support": the support link opens,
 * as on P-11.
 */
export function bannerRoute(input: VerificationBannerInput): Href | null {
  switch (input.state) {
    case 'not_started':
    case 'draft':
    case 'rejected':
      return '/pro/verification/documents';
    case 'pending':
      return '/pro/verification';
    case 'needs_more':
      return '/pro/verification/documents?mode=resubmit';
    case 'verified_first':
      return '/onboarding/pro/preview';
    case 'suspended':
      return null;
  }
}

/** A row on the P-10 checklist: the profile's named items plus the cover photo. */
export type HomeItem = MissingItem | 'cover';

/** The main sheet's row names; the other items read as on P-12 (D-P7-111). */
const HOME_LABEL: Partial<Record<HomeItem, string>> = {
  bio: 'Add a short bio',
  cover: 'Add a cover photo',
  portfolio_images: 'Publish your first project',
  verification_documents: 'Submit verification documents',
};

/** P-12 fields: business name, bio and the cover photo are edited there. */
const PROFILE: Href = '/pro/profile';

export interface ChecklistRow {
  key: HomeItem;
  label: string;
  route: Href;
}

/**
 * "Finish your profile": only what is missing, in the profile order with the cover photo after the
 * bio (main sheet order). A deactivated main category is asked for by its own prompt above the
 * list, so it is not repeated as a row. No rows means no block (trust-safety "Nothing missing").
 */
export function homeChecklist(
  missing: readonly string[],
  pro: Pick<ProfessionalSelf, 'cover_file_id'> | null | undefined,
): ChecklistRow[] {
  const items: HomeItem[] = MISSING_ORDER.filter(
    (m) => m !== 'primary_category' && missing.includes(m),
  );
  if (pro && pro.cover_file_id === null) {
    // The cover photo sits where the bio is in the profile order, just after it.
    const bio = MISSING_ORDER.indexOf('bio');
    const at = items.findIndex((i) => MISSING_ORDER.indexOf(i as MissingItem) > bio);
    items.splice(at === -1 ? items.length : at, 0, 'cover');
  }
  return items.map((key) => ({
    key,
    label: HOME_LABEL[key] ?? MISSING_LABEL[key as MissingItem],
    route: key === 'cover' ? PROFILE : (MISSING_ROUTE[key] ?? PROFILE),
  }));
}

/** The deactivated main category prompt shows while the server lists the item (MVP-D-061). */
export const needsNewPrimary = (missing: readonly string[]) => missing.includes('primary_category');

/**
 * P-10's blocks as ordered slots (MR PROPOSED), so later phases insert rows without
 * reshuffling: P9 adds `enquiries` rows and Reply, Amendment A adds `ai` after `enquiries` and
 * `purchases` after `counts` (A1, A10).
 */
export const P10_SLOTS = [
  'deletion',
  'verification',
  'refresh',
  'new_primary',
  'checklist',
  'enquiries',
  // PR-13 (PR1.3): "Projects" by status while `features.project_record` is on and there are any.
  'projects',
  'counts',
  // "Your purchases and boards" (70.3, A1): the boards half now, purchases with A7 (D-A1-15).
  // "Draft with AI" joins after `enquiries` with A10 (D-A1-19).
  'purchases',
  'preview',
] as const;
export type P10Slot = (typeof P10_SLOTS)[number];
