import type {
  ErrorCode,
  ProfessionalVerificationStatus,
  VerificationCaseKind,
  VerificationCaseStatus,
} from '@tatva/contracts';

/**
 * The verification case state machine (P7-PLAN §5 "State machine", SRS §14.4, UT-03). Pure: the
 * services lock the rows, ask `caseTransition`, and write what it returns. Every pair not listed
 * here is refused; a decided case is immutable.
 *
 * | From case       | Event              | To case    | Professional (initial)       |
 * | none, rejected, | submit             | pending    | pending                      |
 * |   withdrawn     |                    |            |                              |
 * | needs_more      | resubmit           | pending    | pending                      |
 * | pending         | decide_verified    | verified   | verified                     |
 * | pending         | decide_needs_more  | needs_more | needs_more                   |
 * | pending         | decide_rejected    | rejected   | rejected                     |
 * | pending,        | withdraw (erasure) | withdrawn  | unchanged                    |
 * |   needs_more    |                    |            |                              |
 *
 * A re-review (`kind = re_review`, D-P7-17) starts only for a verified professional with no open
 * case, runs through the same case states, and never changes the professional's status.
 * Revoke and reinstate (CLI only, MVP-D-119) act on the professional, not on a case.
 */
export type CaseEvent =
  'submit' | 'resubmit' | 'decide_verified' | 'decide_needs_more' | 'decide_rejected' | 'withdraw';

export const CASE_EVENTS: readonly CaseEvent[] = [
  'submit',
  'resubmit',
  'decide_verified',
  'decide_needs_more',
  'decide_rejected',
  'withdraw',
];

export const OPEN_CASE_STATUSES: ReadonlySet<VerificationCaseStatus> = new Set([
  'pending',
  'needs_more',
]);

export interface CaseTransitionInput {
  kind: VerificationCaseKind;
  /**
   * For `submit`: the professional's latest case of either kind (an open one blocks, since one
   * case is open at a time, MIG-04), or null. For every other event: the case it acts on.
   */
  caseStatus: VerificationCaseStatus | null;
  professionalStatus: ProfessionalVerificationStatus;
  event: CaseEvent;
}

export interface CaseTransition {
  caseStatus: VerificationCaseStatus;
  professionalStatus: ProfessionalVerificationStatus;
}

const DECISIONS: Readonly<
  Partial<Record<CaseEvent, VerificationCaseStatus & ProfessionalVerificationStatus>>
> = {
  decide_verified: 'verified',
  decide_needs_more: 'needs_more',
  decide_rejected: 'rejected',
};

/** The next state, or null when the event is not allowed from here. */
export function caseTransition(input: CaseTransitionInput): CaseTransition | null {
  const { kind, caseStatus, professionalStatus: pro, event } = input;
  const open = caseStatus !== null && OPEN_CASE_STATUSES.has(caseStatus);
  const initial = kind === 'initial';

  if (event === 'submit') {
    if (open) return null;
    if (initial) {
      // A first submission, or again after Not approved (SRS §14.4).
      if (pro !== 'not_started' && pro !== 'rejected') return null;
      return { caseStatus: 'pending', professionalStatus: 'pending' };
    }
    // A guarded edit by a verified professional opens a re-review (D-P7-17).
    if (pro !== 'verified') return null;
    return { caseStatus: 'pending', professionalStatus: 'verified' };
  }

  if (event === 'resubmit') {
    if (caseStatus !== 'needs_more') return null;
    if (initial) {
      return pro === 'needs_more' ? { caseStatus: 'pending', professionalStatus: 'pending' } : null;
    }
    return pro === 'verified' ? { caseStatus: 'pending', professionalStatus: 'verified' } : null;
  }

  const decided = DECISIONS[event];
  if (decided) {
    if (caseStatus !== 'pending') return null;
    if (initial) {
      return pro === 'pending' ? { caseStatus: decided, professionalStatus: decided } : null;
    }
    // A re-review decision applies or drops the proposed change; status stays verified.
    return pro === 'verified' ? { caseStatus: decided, professionalStatus: 'verified' } : null;
  }

  // withdraw: account erasure (J-10, D-P7-16) closes an open case and leaves the status alone.
  if (!open) return null;
  return { caseStatus: 'withdrawn', professionalStatus: pro };
}

/** Revoke and reinstate (CLI only, D-P7-13): verified to suspended and back. */
export function professionalTransition(
  status: ProfessionalVerificationStatus,
  event: 'revoke' | 'reinstate',
): ProfessionalVerificationStatus | null {
  if (event === 'revoke') return status === 'verified' ? 'suspended' : null;
  return status === 'suspended' ? 'verified' : null;
}

/**
 * The error a refused event answers with: the app realm names the case problem
 * (`VERIFICATION_OPEN`, `NO_OPEN_CASE`), the admin realm says `INVALID_STATE`.
 */
export function refusalCode(
  event: CaseEvent,
  caseStatus: VerificationCaseStatus | null,
): ErrorCode {
  if (event === 'submit') {
    return caseStatus !== null && OPEN_CASE_STATUSES.has(caseStatus)
      ? 'VERIFICATION_OPEN'
      : 'INVALID_STATE';
  }
  if (event === 'resubmit') return 'NO_OPEN_CASE';
  return 'INVALID_STATE';
}
