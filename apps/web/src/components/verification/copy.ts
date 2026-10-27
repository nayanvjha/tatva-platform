import {
  AADHAAR_UNMASKED_NOTE,
  type DocumentDecision,
  type VerificationDocType,
  type VerificationReasonCode,
} from '@tatva/contracts';
import { VERIFICATION_REASON_TEXT } from '@tatva/core';

/**
 * Console verification copy (tatva-admin-verification, prompts 33 to 35). Sheet copy word for
 * word; PROPOSED lines are the sheet's drafts. Lines this build had to write are in the
 * decision log (D-P7-83 onward). The sentences the professional reads come from @tatva/core
 * so the console, the API and the app cannot drift.
 */

export const NO_ID_HERE = 'Never write a phone or ID number here.';
export const AUDIT_HELP = `Recorded in the audit log with this change. ${NO_ID_HERE}`;
export const AUDIT_HELP_C2 = `At least 10 characters. Recorded in the audit log. ${NO_ID_HERE}`;
export const SAVE_FAILED = "We couldn't save this. Nothing was changed. Try again.";
export const DECISION_FAILED = "We couldn't save the decision. Nothing was changed. Try again.";
export const OUTCOME_FAILED = "We couldn't save this outcome. Try again.";
export const CHOOSE_REASON = 'Choose a reason.';
export const ADD_NOTE = 'Add a note. The professional will see it.';
export const ADD_REASON = 'Add a reason.';
export const ADD_TEN = 'Add at least 10 characters.';
export const RECORDED_VIEW =
  'Each time you open a document it is recorded with your name and reason.';
export const PHOTO_ID_RULES =
  'Tatva never stores a full Aadhaar number. If the photo ID is an Aadhaar card with all 12 digits visible, ask for a masked copy. Do not type the number anywhere.';

/** Staff names for the document kinds (ADM-24 rows and the viewer title). */
export const STAFF_DOC_TITLE: Readonly<Record<VerificationDocType, string>> = {
  gov_photo_id: 'Photo ID',
  gst_certificate: 'Business proof: GST certificate',
  trade_licence: 'Business proof: Trade licence',
  udyam_registration: 'Business proof: Udyam registration',
};

/** The facts row type ("Type: GST certificate"). */
export const DOC_TYPE_NAME: Readonly<Record<VerificationDocType, string>> = {
  gov_photo_id: 'Government photo ID',
  gst_certificate: 'GST certificate',
  trade_licence: 'Trade licence',
  udyam_registration: 'Udyam registration',
};

/** "GSTIN ending 01Z5"; the photo ID collects no number. */
export function numberLine(docType: VerificationDocType, last4: string | null): string {
  if (docType === 'gov_photo_id') return 'ID number not collected';
  const name =
    docType === 'gst_certificate'
      ? 'GSTIN'
      : docType === 'udyam_registration'
        ? 'Udyam number'
        : 'Trade licence number';
  return last4 ? `${name} ending ${last4}` : `${name} not given`;
}

/**
 * The reasons a staff member picks. Each maps to a 07 code (D-P7-31); two presets carry a fixed
 * note: "Aadhaar not masked" (`document_type_not_accepted` with `aadhaar_unmasked`, D-P7-04)
 * and "File could not be opened" (`other`, for a blocked file).
 */
export type ReasonChoice = VerificationReasonCode | 'aadhaar_unmasked' | 'file_blocked';

export const REASON_LABEL: Readonly<Record<ReasonChoice, string>> = {
  aadhaar_unmasked: 'Aadhaar not masked',
  document_unreadable: 'Unreadable',
  document_missing: 'Part missing',
  document_expired: 'Expired',
  document_mismatch: 'Details do not match the profile',
  document_type_not_accepted: 'Not an accepted document',
  registration_not_found: 'Registration not found',
  reference_unreachable: 'Reference could not be reached',
  reference_negative: 'Reference did not confirm',
  duplicate_account: 'Duplicate account',
  file_blocked: 'File could not be opened',
  other: 'Other',
};

/** The accepted list after "not an accepted document" on a business proof (sheet SENT.type). */
const ACCEPTED_BUSINESS = 'Accepted: GST certificate, trade licence or Udyam registration.';
export const BLOCKED_NOTE = 'We could not open this file. Upload it again.';

/** The sentence the professional will read for a choice, or null when the note is the text. */
export function professionalSentence(
  choice: ReasonChoice,
  docType: VerificationDocType | null,
): string | null {
  if (choice === 'aadhaar_unmasked') return AADHAAR_UNMASKED_NOTE;
  if (choice === 'file_blocked') return BLOCKED_NOTE;
  if (choice === 'other') return null;
  const text = VERIFICATION_REASON_TEXT[choice] ?? null;
  if (choice === 'document_type_not_accepted' && docType && docType !== 'gov_photo_id') {
    return `${text} ${ACCEPTED_BUSINESS}`;
  }
  return text;
}

/**
 * The reason list for one document row (ADM-24 "Photo ID, reason list open"): on the photo ID,
 * "Aadhaar not masked" first and set apart; "Registration not found" only on a COA result; a
 * blocked file offers only "File could not be opened".
 */
export function documentReasons(
  docType: VerificationDocType,
  fileState: 'scanning' | 'ready' | 'blocked' | 'deleted',
): { first: ReasonChoice[]; rest: ReasonChoice[] } {
  if (fileState === 'blocked') return { first: [], rest: ['file_blocked'] };
  const rest: ReasonChoice[] = [
    'document_unreadable',
    'document_missing',
    'document_expired',
    'document_mismatch',
    'document_type_not_accepted',
    'other',
  ];
  return docType === 'gov_photo_id' ? { first: ['aadhaar_unmasked'], rest } : { first: [], rest };
}

/** The case reasons for "Request more" and "Reject" (the 07 enum, in the sheet's words). */
export const CASE_REASONS: readonly VerificationReasonCode[] = [
  'document_unreadable',
  'document_missing',
  'document_expired',
  'document_mismatch',
  'document_type_not_accepted',
  'registration_not_found',
  'reference_unreachable',
  'reference_negative',
  'duplicate_account',
  'other',
];

export type DocumentOutcome = 'accepted' | 'needs_more' | 'rejected';

/**
 * The PATCH body for a per-document decision (route 9) and the `X-Action-Reason` the sheet's
 * rule builds from the outcome and the reason label (D-P7-34): "Accepted", "Needs a new copy:
 * Unreadable". The note is what the professional reads; presets carry their fixed note.
 */
export function documentDecisionRequest(
  outcome: DocumentOutcome,
  choice: ReasonChoice | null,
  note: string,
): { body: DocumentDecision; reason: string } {
  const OUT = { accepted: 'Accepted', needs_more: 'Needs a new copy', rejected: 'Not accepted' };
  if (outcome === 'accepted') return { body: { status: 'accepted' }, reason: OUT.accepted };
  const label = choice ? REASON_LABEL[choice] : '';
  const reason = label ? `${OUT[outcome]}: ${label}` : OUT[outcome];
  const trimmed = note.trim();
  if (choice === 'aadhaar_unmasked') {
    return {
      body: {
        status: 'needs_more',
        reason_code: 'document_type_not_accepted',
        aadhaar_unmasked: true,
        note: AADHAAR_UNMASKED_NOTE,
      },
      reason,
    };
  }
  if (choice === 'file_blocked') {
    return { body: { status: 'needs_more', reason_code: 'other', note: BLOCKED_NOTE }, reason };
  }
  return {
    body: {
      status: outcome,
      ...(choice ? { reason_code: choice } : {}),
      ...(trimmed ? { note: trimmed } : {}),
    },
    reason,
  };
}

/** The access reasons an open or a reveal is recorded with (ADM-24 "Access reason"). */
export const ACCESS_PRESETS = [
  'Verification review',
  'Report review',
  'Support ticket',
  'Incident',
] as const;
export const REVEAL_PRESETS = ['Reference call', ...ACCESS_PRESETS] as const;
/** The reasons an AI output is opened with (MB-8, prompt 09 section 9); the first needs no reference. */
export const AI_OUTPUT_PRESETS = ['Report review', 'Support ticket', 'Incident'] as const;

/**
 * The `X-Access-Reason` text: the preset, then the reference when one is given ("Incident:
 * INC-204"). The API records it with the staff member's name.
 */
export function accessReasonText(preset: string, reference: string): string {
  const ref = reference.trim();
  return ref ? `${preset}: ${ref}` : preset;
}

/** The viewer's messages (prompt 35.1). */
export const VIEWER_COPY = {
  loading: 'Opening secure document',
  scanning: 'This document is still being scanned. Decisions unlock when the scan finishes.',
  blocked: "This file failed the malware scan and can't be opened. Mark it as needing a new copy.",
  expired: 'The secure link expired. Reload the document.',
  failed: "We couldn't open this document. Try again.",
  unsupported: "This file can't be displayed. Ask for a new copy.",
  offline: "You're offline. Documents can't be opened until you reconnect.",
  reason:
    'This case was opened more than 30 minutes ago. Give the access reason again to open the next document.',
  none: 'Select a document to view it.',
  /** Not drawn: a replaced or Aadhaar-deleted photo answers 404 (written for the build, D-P7-89). */
  deleted: "This photo was removed and can't be opened.",
} as const;

/** "file check: clean" in the facts row. */
export const FILE_CHECK: Readonly<Record<'scanning' | 'ready' | 'blocked' | 'deleted', string>> = {
  scanning: 'checking',
  ready: 'clean',
  blocked: 'blocked',
  deleted: 'removed',
};
