import type {
  CoaCheckResult,
  DecisionIncompleteDetails,
  MissingDocumentsDetails,
  ReferenceOutcome,
  VerificationCaseKind,
  VerificationDocStatus,
} from '@tatva/contracts';
import { type RequirementsStandard, slotRequiredFor } from './requirements';

/**
 * Pure verification rules (P7-PLAN T06; SRS §14.5, D-14-3, D-14-4; D-P7-05, D-P7-11). No
 * database and no clock: services load the rows and ask. Requirements come from the setting
 * (`requirementsStandard`), so a new standard version changes the rules without code.
 */

// ---------------------------------------------------------------------------------------------
// Submission: are the requirements met?
// ---------------------------------------------------------------------------------------------

export interface SubmittedDocument {
  slot: string;
  docType: string;
  hasIdNumber: boolean;
  hasBackPhoto: boolean;
}

export interface SubmissionFacts {
  standard: RequirementsStandard;
  businessName: string | null;
  documents: SubmittedDocument[];
  referencesCount: number;
  /** `firstProjectState()` (D-P6-54) and the photos attached to that project. */
  firstProject: { state: 'none' | 'draft' | 'published'; attachedPhotos: number };
  /** A held category requires COA registration (`categories.requires_registration`, D-P7-45). */
  coaRequired: boolean;
  coaNumberOnProfile: boolean;
}

/** A document that does not fit the standard (400 `VALIDATION_FAILED` with this rule). */
export type DocumentProblem =
  | 'unknown_slot'
  | 'doc_type_not_in_slot'
  | 'id_number_required'
  | 'id_number_not_accepted'
  | 'too_many_photos';

export interface SubmissionResult {
  /** Problems with what was sent, per document index. */
  problems: { index: number; rule: DocumentProblem }[];
  /** 422 `MISSING_DOCUMENTS` when anything is listed here. */
  missing: MissingDocumentsDetails;
  /** 422 `COA_REQUIRED`: an Architect with no COA number on the profile (P-12 first). */
  coaMissing: boolean;
}

export function evaluateSubmission(f: SubmissionFacts): SubmissionResult {
  const problems: SubmissionResult['problems'] = [];
  const bySlot = new Map(f.standard.slots.map((s) => [s.slot, s]));
  f.documents.forEach((doc, index) => {
    const slot = bySlot.get(doc.slot);
    if (!slot) {
      problems.push({ index, rule: 'unknown_slot' });
      return;
    }
    const def = slot.documents.find((d) => d.docType === doc.docType);
    if (!def) {
      problems.push({ index, rule: 'doc_type_not_in_slot' });
      return;
    }
    if (def.acceptsIdNumber && !doc.hasIdNumber)
      problems.push({ index, rule: 'id_number_required' });
    if (!def.acceptsIdNumber && doc.hasIdNumber) {
      problems.push({ index, rule: 'id_number_not_accepted' });
    }
    if (doc.hasBackPhoto && f.standard.maxPhotosPerDocument < 2) {
      problems.push({ index, rule: 'too_many_photos' });
    }
  });

  const given = new Set(f.documents.map((d) => d.slot));
  const slots = f.standard.slots
    .filter((s) => slotRequiredFor(s, { businessName: f.businessName }) && !given.has(s.slot))
    .map((s) => s.slot);
  const fp = f.standard.firstProject;
  const firstProjectMissing =
    fp.required &&
    (f.firstProject.state === 'none' || f.firstProject.attachedPhotos < fp.minAttachedPhotos);

  return {
    problems,
    missing: {
      slots,
      references_missing: Math.max(0, f.standard.referencesRequired - f.referencesCount),
      first_project: firstProjectMissing,
    },
    coaMissing: f.coaRequired && !f.coaNumberOnProfile,
  };
}

export function nothingMissing(m: MissingDocumentsDetails): boolean {
  return m.slots.length === 0 && m.references_missing === 0 && !m.first_project;
}

// ---------------------------------------------------------------------------------------------
// Decision: may staff verify, ask for more, or reject?
// ---------------------------------------------------------------------------------------------

export type FileState = 'scanning' | 'ready' | 'blocked' | 'deleted';

export interface DecisionFacts {
  kind: VerificationCaseKind;
  documents: { status: VerificationDocStatus; fileState: FileState }[];
  references: { outcome: ReferenceOutcome }[];
  referencesRequired: number;
  coaRequired: boolean;
  coaResult: CoaCheckResult | null;
}

export type DecisionRule = DecisionIncompleteDetails['rules'][number];
export type DecisionOutcome = 'verified' | 'needs_more' | 'rejected';

/**
 * The rules an outcome still fails (D-P7-11); empty means the decision may be saved.
 * - Verify: every document accepted, no file still being checked, both references confirmed
 *   (initial cases), a COA `match` when a held category requires it.
 * - Request more: at least one document marked "Needs a new copy" or a reference unreachable or
 *   not confirmed (initial cases; a re-review has no items, so its reason code and note say what
 *   to change, and the owner answers by editing again, D-P7-72).
 * - Reject: no item rule (its reason code, note and C2 reason are request rules).
 * `coa_not_matched` answers 422 `COA_CHECK_REQUIRED`; every other rule `DECISION_INCOMPLETE`.
 */
export function decisionBlockers(outcome: DecisionOutcome, f: DecisionFacts): DecisionRule[] {
  const rules: DecisionRule[] = [];
  if (outcome === 'verified') {
    if (f.documents.some((d) => d.status !== 'accepted')) rules.push('documents_not_accepted');
    if (f.documents.some((d) => d.fileState === 'scanning')) rules.push('files_scanning');
    if (f.kind === 'initial') {
      const confirmed = f.references.filter((r) => r.outcome === 'confirmed').length;
      if (confirmed < f.referencesRequired || f.references.some((r) => r.outcome !== 'confirmed')) {
        rules.push('references_not_confirmed');
      }
    }
    if (f.coaRequired && f.coaResult !== 'match') rules.push('coa_not_matched');
  } else if (outcome === 'needs_more') {
    const sentBack =
      f.documents.some((d) => d.status === 'needs_more') ||
      f.references.some((r) => r.outcome === 'unreachable' || r.outcome === 'not_confirmed');
    if (!sentBack && f.kind === 'initial') rules.push('nothing_sent_back');
  }
  return rules;
}

/** Request more and reject need a case reason code (422 `REASON_CODE_REQUIRED`). */
export function decisionNeedsReasonCode(outcome: DecisionOutcome): boolean {
  return outcome !== 'verified';
}

/** The staff reason level for the decision header (`readActionReason`, C2 at least 10 characters). */
export function decisionReasonLevel(outcome: DecisionOutcome): 'C1' | 'C2' {
  return outcome === 'rejected' ? 'C2' : 'C1';
}

/** A reference that must be replaced on resubmit (SRS D-14-4). A confirmed one survives a send-back. */
export function referenceNeedsReplacement(outcome: ReferenceOutcome): boolean {
  return outcome === 'not_confirmed' || outcome === 'unreachable';
}

/** Final outcomes erase reference contact data in the decision transaction (D-P7-10). */
export function erasesReferenceContacts(outcome: DecisionOutcome): boolean {
  return outcome === 'verified' || outcome === 'rejected';
}
