import { describe, expect, it } from 'vitest';
import { roomToSpare } from './cannot-fit';
import { readRequirementsByGrammar } from './conversation/read-requirements';
import { generateHome } from './generate-home';
import {
  CANNOT_FIT_HEADINGS,
  cannotFitView,
  TOO_SMALL_ROOM_TO_SPARE_HEADING,
} from './options-view';

/**
 * BF-198 (D-BF-1986): on generator v1 (staging's default), a one-floor 3BHK with Vastu on a 40 by
 * 50 ft plot can get no layout: v1's fixed layouts leave a room under its least width (a study
 * at about 2.2 m, a kitchen at about 1.7 m), although the plot passes Tatva's own area test. The
 * card then said the plot was too small while its numbers said the plot allows more. v1 truly
 * cannot place these rooms, so the reason is made true; generator v2 lays them out.
 */

const base = readRequirementsByGrammar(
  '3BHK with a pooja room and a study on a 40 by 50 feet plot, one floor, as per vastu',
).requirements;
const req = { ...base, facing: 'east' as const };

describe('v1 cannot fit with room to spare', () => {
  it('reads the sentence as a one-floor 3BHK with Vastu on 40 by 50 ft', () => {
    expect(req.bedrooms).toBe(3);
    expect(req.floors?.count).toBe(1);
    expect(req.vastu_mode).toBe('follow');
    expect(req.extras).toEqual(expect.arrayContaining(['pooja', 'study']));
  });

  it('v1 says the plot is big enough, never that it is too small', () => {
    const r = generateHome(req, null, { engine: 'v1' });
    expect(r.ok).toBe(false);
    if (r.ok || !('cannot_fit' in r)) throw new Error('expected a cannot-fit answer');
    const n = r.cannot_fit.numbers;
    expect(r.cannot_fit.cause).toBe('too_small');
    expect(n.candidates_removed).toBeGreaterThan(0);
    expect(roomToSpare(n)).toBe(true);
    expect(r.reason).toContain('The plot is big enough');
    expect(r.reason).not.toContain('walls and passages need the rest');

    const view = cannotFitView(r.cannot_fit, 'imperial');
    expect(view.heading).toBe(TOO_SMALL_ROOM_TO_SPARE_HEADING);
    expect(view.heading).not.toBe(CANNOT_FIT_HEADINGS.too_small);
    expect(view.sentence).toMatch(/^Your plot allows about .+, enough for these rooms/);
    expect(view.sentence).not.toMatch(/walls and passages need more/);
  });

  it('generator v2 lays the same home out', () => {
    const r = generateHome(req, null, { engine: 'v2' });
    expect(r.ok).toBe(true);
  });

  it('a plot that really is too small keeps "too small"', () => {
    const view = cannotFitView(
      {
        cause: 'too_small',
        numbers: { need_mm2: 90_000_000, available_mm2: 80_000_000 },
        relax_suggestions: [],
      },
      'metric',
    );
    expect(view.heading).toBe(CANNOT_FIT_HEADINGS.too_small);
    expect(view.sentence).toMatch(/walls and passages need more/);
  });
});
