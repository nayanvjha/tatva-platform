import type { PlanReviewSummary } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  REVIEW_BANNED_WORDS,
  REVIEW_COPY,
  simpleReviewLine,
  simpleReviewState,
} from './review-words';
import { PLAN_APPROVAL_ACTION, PLAN_APPROVAL_REFUSAL } from './conversation/refusals';
import { PLAN_REPORT_FAMILY_TITLES } from './report';

const base: PlanReviewSummary = {
  id: '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e',
  plan_id: '7f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e',
  version: 3,
  status: 'requested',
  scope: ['layout'],
  request_note: null,
  reviewer_name: 'Meera Rao',
  reviewer_first_name: 'Meera',
  reviewer_professional_id: '8f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e',
  registration: null,
  outcome: null,
  summary: null,
  decline_reason: null,
  requested_at: '2026-11-10T05:00:00.000Z',
  responded_at: null,
  submitted_at: null,
  withdrawn_at: null,
  removed_by_owner_at: null,
  request_expires_at: '2026-11-24T05:00:00.000Z',
  review_expires_at: null,
  counts_now: false,
};

describe('BF-141 Simple review line', () => {
  it('shows the four values', () => {
    expect(simpleReviewLine(simpleReviewState([], 3))).toBe('Not asked yet');
    expect(simpleReviewLine(simpleReviewState([base], 3))).toBe('Waiting for Meera');
    const done = {
      ...base,
      status: 'submitted' as const,
      outcome: 'no_concerns' as const,
      submitted_at: '2026-11-15T05:00:00.000Z',
      counts_now: true,
    };
    expect(simpleReviewLine(simpleReviewState([done], 3))).toBe(
      'Reviewed by Meera Rao on 15 November 2026',
    );
    expect(simpleReviewLine(simpleReviewState([{ ...done, counts_now: false }], 4))).toBe(
      'Out of date: you changed the plan after the review',
    );
  });

  it('no beginner string uses a banned word', () => {
    const strings = Object.values(REVIEW_COPY).map((v) =>
      typeof v === 'function' ? v('Meera', '1 January 2027') : v,
    );
    for (const s of [
      ...strings,
      PLAN_APPROVAL_REFUSAL,
      PLAN_APPROVAL_ACTION,
      ...Object.values(PLAN_REPORT_FAMILY_TITLES),
    ])
      expect(s).not.toMatch(REVIEW_BANNED_WORDS);
    expect(REVIEW_COPY.whatItIs).toBe(
      "A review is a professional's opinion on this version. It is not a building approval or a structural sign-off.",
    );
    expect(strings.join(' ')).not.toMatch(/—/);
  });
});
