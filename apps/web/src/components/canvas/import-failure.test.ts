import { describe, expect, it } from 'vitest';
import { importFailureWords, planHasDrawing } from './ImportPanel';

/** MVP-T14: a refused import says why, by what went wrong, and an empty plan is caught first. */
describe('import failure words', () => {
  it('names the board item kind and whether it is gone or has nothing to place', () => {
    expect(
      importFailureWords({
        code: 'BOARD_ITEM_KIND_UNAVAILABLE',
        details: { kind: 'library_design', reason: 'unavailable' },
      }),
    ).toBe('This library design is no longer available, so it cannot be added.');
    expect(
      importFailureWords({
        code: 'BOARD_ITEM_KIND_UNAVAILABLE',
        details: { kind: 'idea', reason: 'not_supported' },
      }),
    ).toBe('This idea has nothing that can go on the canvas yet.');
    expect(
      importFailureWords({ code: 'BOARD_ITEM_KIND_UNAVAILABLE', details: { kind: 'mystery' } }),
    ).toBe('This board item has nothing that can go on the canvas yet.');
  });

  it('gives a different message for offline, removed, already placed and switched off', () => {
    const words = ['NETWORK', 'NOT_FOUND', 'FEATURE_OFF', 'SOMETHING_ELSE'].map((code) =>
      importFailureWords({ code, details: {} }),
    );
    expect(new Set(words).size).toBe(words.length);
    expect(
      importFailureWords({ code: 'INVALID_STATE', details: { reason: 'already_placed' } }),
    ).toBe('That picture is already on this canvas.');
    for (const w of words) expect(w).not.toMatch(/\bAI\b/);
  });

  it('a plan with no walls and no rooms has no drawing', () => {
    expect(planHasDrawing({ walls: [], rooms: [] })).toBe(false);
    expect(planHasDrawing({ walls: [{}], rooms: [] })).toBe(true);
    expect(planHasDrawing({ walls: [], rooms: [{}] })).toBe(true);
  });
});
