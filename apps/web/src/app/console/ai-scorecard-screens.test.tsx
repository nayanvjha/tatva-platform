import type { ScorecardRun } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { SCORECARD_COPY, scorecardColumns } from './(app)/ai/scorecard/columns';

/** Scenario 2 W1.02: the scorecard list says totals, raters and decisions in words. */
const run = (over: Partial<ScorecardRun> = {}): ScorecardRun => ({
  id: '00000000-0000-4000-8000-000000000001',
  release: 'r-2026-11-30',
  set_version: 'benchmark-home-v1',
  adapter: 'fake',
  capabilities: ['room_redesign'],
  category_scores: { correctness: 5, usefulness: 4.5 },
  cases: [],
  weighted_total: null,
  safety_failures: [],
  rater_count: 1,
  decision: 'pending',
  supersedes_id: null,
  created_at: '2026-11-30T06:00:00.000Z',
  ...over,
});
const cell = (r: ScorecardRun, key: string): string => {
  const out: unknown = scorecardColumns()
    .find((c) => c.key === key)!
    .render(r);
  return typeof out === 'string' ? out : '';
};

describe('Tatva AI scorecard list (W1.02)', () => {
  it('shows a pending run without a total, and its raters out of two', () => {
    expect(cell(run(), 'total')).toBe('Not yet');
    expect(cell(run(), 'raters')).toBe('1 of 2');
    expect(cell(run(), 'decision')).toBe('Waiting for raters');
    expect(cell(run(), 'scores')).toContain('Correct against the benchmark: 5');
  });

  it('writes decisions in words, a rejection names the safety failure', () => {
    expect(cell(run({ decision: 'reject', weighted_total: 4.5 }), 'decision')).toBe(
      'Rejected: safety failure',
    );
    expect(cell(run({ decision: 'roll_out', weighted_total: 4.93 }), 'total')).toBe('4.93');
    expect(SCORECARD_COPY.empty).toBe('No scorecard yet for this release.');
  });
});
