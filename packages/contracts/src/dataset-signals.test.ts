import { describe, expect, it } from 'vitest';
import {
  CreateRevisionReason,
  DesignRevisionView,
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  REVISION_REASON_PROMPT,
  RevisionReasonCode,
} from './dataset-signals';
import { FEATURE_FLAGS } from './feature-flags';

describe('AI3-12 dataset signals contracts', () => {
  it('the six reason codes of 42/03 section 3, each with short plain words', () => {
    expect(RevisionReasonCode.options).toEqual([
      'client_request',
      'clearance',
      'budget',
      'style',
      'error_fix',
      'validator',
    ]);
    for (const code of RevisionReasonCode.options) {
      const label = REVISION_REASON_LABELS[code];
      expect(label.length).toBeGreaterThan(2);
      expect(label.length).toBeLessThanOrEqual(30);
    }
    for (const words of [REVISION_REASON_PROMPT, REVISION_REASON_CONSENT_WORDS])
      expect(words).not.toMatch(/—/);
    expect(REVISION_REASON_CONSENT_WORDS.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
  });

  it('the request takes one code and nothing else', () => {
    expect(CreateRevisionReason.safeParse({ reason_code: 'budget' }).success).toBe(true);
    expect(CreateRevisionReason.safeParse({}).success).toBe(false);
    expect(CreateRevisionReason.safeParse({ reason_code: 'whim' }).success).toBe(false);
    expect(
      CreateRevisionReason.safeParse({ reason_code: 'budget', reason_text: 'client name' }).success,
    ).toBe(false);
  });

  it('the view is strict and a revision is version 2 or later', () => {
    const view = {
      id: '00000000-0000-4000-8000-000000000001',
      object_kind: 'canvas',
      object_id: '00000000-0000-4000-8000-000000000002',
      from_version: 1,
      to_version: 2,
      reason_code: 'style',
      consent_state: 'granted',
      created_at: '2026-12-02T10:00:00.000Z',
    };
    expect(DesignRevisionView.safeParse(view).success).toBe(true);
    expect(DesignRevisionView.safeParse({ ...view, to_version: 1 }).success).toBe(false);
    expect(DesignRevisionView.safeParse({ ...view, actor_id: view.id }).success).toBe(false);
  });

  it('the flag is a consent gate: stored switch decides in testing too', () => {
    const flag = FEATURE_FLAGS.find((f) => f.id === 'dataset_signals')!;
    expect(flag.testingDefault).toBe(false);
    expect(flag.backing).toEqual([{ key: 'features.dataset_signals', field: 'enabled' }]);
    expect(flag.note).not.toMatch(/—/);
  });
});
