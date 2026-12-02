import {
  CreateRevisionReason,
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  RevisionReasonCode,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  evaluationConsentGranted,
  pairsForKeep,
  revisionNumberOk,
  toRevisionView,
} from './dataset-signals.service';

/** AI3-12: the pure rules behind the dataset signals (the routes are proved in the e2e suite). */
describe('AI3-12 dataset signals rules', () => {
  it('evaluation consent: only the newest ai_evaluation row decides, and it must be a grant', () => {
    expect(evaluationConsentGranted([])).toBe(false);
    // ai_processing alone is not evaluation consent.
    expect(evaluationConsentGranted([{ action: 'given', purposes: ['ai_processing'] }])).toBe(
      false,
    );
    expect(evaluationConsentGranted([{ action: 'given', purposes: ['ai_evaluation'] }])).toBe(true);
    // Rows come newest first: a withdrawal after a grant wins.
    expect(
      evaluationConsentGranted([
        { action: 'withdrawn', purposes: ['ai_evaluation'] },
        { action: 'given', purposes: ['ai_evaluation'] },
      ]),
    ).toBe(false);
    expect(
      evaluationConsentGranted([
        { action: 'given', purposes: ['ai_processing'] },
        { action: 'given', purposes: ['ai_evaluation', 'ai_processing'] },
      ]),
    ).toBe(true);
  });

  it('pairs for a keep: the kept output against every other output that made a picture', () => {
    expect(
      pairsForKeep('a', [
        { id: 'a', file_id: 'f1' },
        { id: 'b', file_id: 'f2' },
        { id: 'c', file_id: null },
        { id: 'd', file_id: 'f4' },
      ]),
    ).toEqual([
      { chosen: 'a', rejected: 'b' },
      { chosen: 'a', rejected: 'd' },
    ]);
    expect(pairsForKeep('a', [{ id: 'a', file_id: 'f1' }])).toEqual([]);
  });

  it('a revision is version 2 or later, and a huge number is a 404 not a database error', () => {
    expect(revisionNumberOk(1)).toBe(false);
    expect(revisionNumberOk(2)).toBe(true);
    expect(revisionNumberOk(1_000_000)).toBe(true);
    expect(revisionNumberOk(99_999_999_999)).toBe(false);
    expect(revisionNumberOk(Number.NaN)).toBe(false);
  });

  it('the body is one reason code and nothing else (no free text, so no personal words)', () => {
    expect(RevisionReasonCode.options).toEqual([
      'client_request',
      'clearance',
      'budget',
      'style',
      'error_fix',
      'validator',
    ]);
    expect(CreateRevisionReason.safeParse({ reason_code: 'clearance' }).success).toBe(true);
    expect(
      CreateRevisionReason.safeParse({ reason_code: 'clearance', reason_text: 'Mr Rao asked' })
        .success,
    ).toBe(false);
    for (const label of Object.values(REVISION_REASON_LABELS)) {
      expect(label.length).toBeLessThanOrEqual(30);
      expect(label).not.toMatch(/—/);
    }
    // The consent words name Tatva AI, never bare "AI".
    expect(REVISION_REASON_CONSENT_WORDS).toMatch(/Tatva AI/);
    expect(REVISION_REASON_CONSENT_WORDS.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
  });

  it('maps a row to the view with an ISO time', () => {
    const view = toRevisionView({
      id: '00000000-0000-4000-8000-000000000001',
      object_kind: 'design',
      object_id: '00000000-0000-4000-8000-000000000002',
      from_version: 1,
      to_version: 2,
      reason_code: 'budget',
      consent_state: 'granted',
      created_at: new Date('2026-12-02T10:00:00Z'),
    });
    expect(view.created_at).toBe('2026-12-02T10:00:00.000Z');
  });
});
