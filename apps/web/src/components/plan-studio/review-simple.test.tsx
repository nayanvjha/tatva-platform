// @vitest-environment jsdom
import {
  EXECUTION_APPROVAL_WORDING,
  PLAN_REPORT_DISCLAIMER,
  type PlanReviewSummary,
} from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  deviceReport,
  findingKey,
  REVIEW_BANNED_WORDS,
  REVIEW_COPY,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { FindingCard } from './FindingCard';
import { ReviewLine } from './review/ReviewPieces';
import { findingsOfReport, ValidationReport } from './review/ValidationReport';
import { checksView, planElementNames } from '@tatva/design';

/** BF-141 (section 15): the Simple review line, the "what a review is" sentence, no banned words,
 * reviewer notes inside the matching card, and the check report with the disclaimer. */

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});
function render(node: React.ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

const review = (patch: Partial<PlanReviewSummary> = {}): PlanReviewSummary => ({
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
  ...patch,
});

function passage() {
  return applyPlanCommand(createBlankPlan('Our home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 1_000,
    name: 'Passage',
    room_type: 'other',
    source: 'user',
  });
}

describe('BF-141 Simple review line', () => {
  it('shows one line, never the ladder, with the four values', () => {
    const value = (reviews: PlanReviewSummary[], v = 3) =>
      render(<ReviewLine reviews={reviews} currentVersion={v} onAsk={() => {}} />).querySelector(
        '[data-testid="review-line-value"]',
      )!.textContent;
    expect(value([])).toBe('Not asked yet');
    act(() => root?.unmount());
    expect(value([review()])).toBe('Waiting for Meera');
    act(() => root?.unmount());
    const done = review({
      status: 'submitted',
      outcome: 'no_concerns',
      submitted_at: '2026-11-15T05:00:00.000Z',
      counts_now: true,
      registration: { body: 'coa', number: 'CA/1', checked_at: '2026-10-01T00:00:00.000Z' },
    });
    expect(value([done])).toBe('Reviewed by Meera Rao on 15 November 2026');
    expect(host!.textContent).toContain('Architect, COA registration checked on 1 October 2026');
    act(() => root?.unmount());
    expect(value([{ ...done, counts_now: false }], 4)).toBe(
      'Out of date: you changed the plan after the review',
    );
    expect(host!.textContent).toContain(REVIEW_COPY.askAgain);
    expect(host!.textContent).toContain(REVIEW_COPY.whatItIs);
    // Never the status ladder in Simple mode.
    expect(host!.textContent).not.toMatch(/Rule checked|Geometry validated|Site verified/);
  });

  it('shows no registration line unless Tatva checked it, and no banned word', () => {
    const el = render(<ReviewLine reviews={[]} currentVersion={1} onAsk={() => {}} />);
    expect(el.textContent).not.toMatch(/COA/);
    expect(el.textContent).not.toMatch(REVIEW_BANNED_WORDS);
    expect(EXECUTION_APPROVAL_WORDING).toMatch(/^\[COUNSEL\]/);
    expect(EXECUTION_APPROVAL_WORDING).not.toMatch(REVIEW_BANNED_WORDS);
  });
});

describe('BF-141 item 6 and DS-053 report', () => {
  it('puts "{name} says" inside the matching finding card', () => {
    const p = passage();
    const report = deviceReport(p, '2026-11-16T10:00:00.000Z');
    const view = checksView(p, findingsOfReport(report));
    const card = view.cards.find((c) => c.finding.rule_id === 'PL-CIRC-01')!;
    const notes = new Map([
      [findingKey(card.finding), [REVIEW_COPY.reviewerSays('Meera Rao', 'Make it 1,200 mm.')]],
    ]);
    const el = render(<FindingCard card={card} names={planElementNames(p)} reviewNotes={notes} />);
    expect(el.textContent).toContain('Meera Rao says: Make it 1,200 mm.');
  });

  it('the report shows the disclaimer twice and the download button', () => {
    const p = passage();
    const report = deviceReport(p, '2026-11-16T10:00:00.000Z');
    const el = render(<ValidationReport report={report} scene={p} />);
    expect(el.textContent.split(PLAN_REPORT_DISCLAIMER)).toHaveLength(3);
    expect(el.querySelector('[data-testid="report-download"]')!.textContent).toContain(
      'Download the check report',
    );
    expect(el.textContent).toContain('This is a screening check, not a building approval.');
  });
});
