import {
  ProfessionalVerificationStatus,
  VerificationCaseKind,
  VerificationCaseStatus,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  CASE_EVENTS,
  type CaseEvent,
  caseTransition,
  professionalTransition,
  refusalCode,
} from './state';

/**
 * UT-03: every allowed transition gives its documented result, and every other combination of
 * kind, case status, professional status and event is refused (P7-PLAN §5 "State machine").
 */
type Row = [
  kind: string,
  caseStatus: string | null,
  professional: string,
  event: CaseEvent,
  toCase: string,
  toProfessional: string,
];

const OPEN = ['pending', 'needs_more'];
const CLOSED = [null, 'verified', 'rejected', 'withdrawn'];

const ALLOWED: Row[] = [
  // Initial: a first submission, or again after Not approved. Any closed latest case allows it;
  // the professional's status decides.
  ...CLOSED.flatMap((c): Row[] => [
    ['initial', c, 'not_started', 'submit', 'pending', 'pending'],
    ['initial', c, 'rejected', 'submit', 'pending', 'pending'],
  ]),
  ['initial', 'needs_more', 'needs_more', 'resubmit', 'pending', 'pending'],
  ['initial', 'pending', 'pending', 'decide_verified', 'verified', 'verified'],
  ['initial', 'pending', 'pending', 'decide_needs_more', 'needs_more', 'needs_more'],
  ['initial', 'pending', 'pending', 'decide_rejected', 'rejected', 'rejected'],
  // Re-review: only for a verified professional; the status never moves.
  ...CLOSED.map((c): Row => ['re_review', c, 'verified', 'submit', 'pending', 'verified']),
  ['re_review', 'needs_more', 'verified', 'resubmit', 'pending', 'verified'],
  ['re_review', 'pending', 'verified', 'decide_verified', 'verified', 'verified'],
  ['re_review', 'pending', 'verified', 'decide_needs_more', 'needs_more', 'verified'],
  ['re_review', 'pending', 'verified', 'decide_rejected', 'rejected', 'verified'],
  // Erasure withdraws any open case and leaves the professional's status alone.
  ...VerificationCaseKind.options.flatMap((k) =>
    OPEN.flatMap((c) =>
      ProfessionalVerificationStatus.options.map((p): Row => [k, c, p, 'withdraw', 'withdrawn', p]),
    ),
  ),
];

const key = (k: string, c: string | null, p: string, e: string) => `${k}|${c}|${p}|${e}`;

describe('verification case state machine (UT-03)', () => {
  it('allows exactly the documented transitions', () => {
    const expected = new Map(ALLOWED.map((r) => [key(r[0], r[1], r[2], r[3]), r]));
    let allowed = 0;
    let refused = 0;
    for (const kind of VerificationCaseKind.options) {
      for (const caseStatus of [null, ...VerificationCaseStatus.options]) {
        for (const pro of ProfessionalVerificationStatus.options) {
          for (const event of CASE_EVENTS) {
            const got = caseTransition({ kind, caseStatus, professionalStatus: pro, event });
            const row = expected.get(key(kind, caseStatus, pro, event));
            if (row) {
              allowed += 1;
              expect({ kind, caseStatus, pro, event, got }).toEqual({
                kind,
                caseStatus,
                pro,
                event,
                got: { caseStatus: row[4], professionalStatus: row[5] },
              });
            } else {
              refused += 1;
              expect({ kind, caseStatus, pro, event, got }).toEqual({
                kind,
                caseStatus,
                pro,
                event,
                got: null,
              });
            }
          }
        }
      }
    }
    expect(allowed).toBe(expected.size);
    // 2 kinds x 6 case states x 6 professional states x 6 events.
    expect(allowed + refused).toBe(432);
  });

  it('never decides a case twice: decided and withdrawn cases are immutable', () => {
    for (const kind of VerificationCaseKind.options) {
      for (const caseStatus of ['verified', 'rejected', 'withdrawn'] as const) {
        for (const event of CASE_EVENTS.filter((e) => e !== 'submit')) {
          for (const pro of ProfessionalVerificationStatus.options) {
            expect(caseTransition({ kind, caseStatus, professionalStatus: pro, event })).toBeNull();
          }
        }
      }
    }
  });

  it('refuses a second open case of either kind', () => {
    for (const kind of VerificationCaseKind.options) {
      for (const caseStatus of OPEN as ('pending' | 'needs_more')[]) {
        for (const pro of ProfessionalVerificationStatus.options) {
          expect(
            caseTransition({ kind, caseStatus, professionalStatus: pro, event: 'submit' }),
          ).toBeNull();
        }
      }
    }
  });

  it('answers each refusal with its realm code', () => {
    expect(refusalCode('submit', 'pending')).toBe('VERIFICATION_OPEN');
    expect(refusalCode('submit', 'needs_more')).toBe('VERIFICATION_OPEN');
    expect(refusalCode('submit', null)).toBe('INVALID_STATE');
    expect(refusalCode('resubmit', 'pending')).toBe('NO_OPEN_CASE');
    expect(refusalCode('decide_verified', 'verified')).toBe('INVALID_STATE');
    expect(refusalCode('withdraw', null)).toBe('INVALID_STATE');
  });
});

describe('revoke and reinstate (CLI only, D-P7-13)', () => {
  it('moves verified to suspended and back, and nothing else', () => {
    for (const s of ProfessionalVerificationStatus.options) {
      expect(professionalTransition(s, 'revoke')).toBe(s === 'verified' ? 'suspended' : null);
      expect(professionalTransition(s, 'reinstate')).toBe(s === 'suspended' ? 'verified' : null);
    }
  });
});
