import { describe, expect, it } from 'vitest';
import { libraryAiRefusal } from './licence';

describe('library licence at the AI gateway (TC-15, D-EV-06)', () => {
  it('allows features only with allowed_ai_features', () => {
    expect(
      libraryAiRefusal({ allowed_ai_features: true, allowed_ai_training: false }, 'features'),
    ).toBeNull();
    expect(
      libraryAiRefusal({ allowed_ai_features: false, allowed_ai_training: true }, 'features'),
    ).toBe('licence');
  });

  it('refuses training always, whatever the licence says', () => {
    for (const allowed_ai_features of [true, false]) {
      for (const allowed_ai_training of [true, false]) {
        expect(libraryAiRefusal({ allowed_ai_features, allowed_ai_training }, 'training')).toBe(
          'training',
        );
      }
    }
  });
});
