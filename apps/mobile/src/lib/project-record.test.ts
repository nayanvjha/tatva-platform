import { ApiError, NetworkError } from './api';
import {
  asLineInput,
  groupByRoom,
  inr,
  quantityText,
  recordProblemOf,
  shortDay,
  signedInr,
  specText,
} from './project-record';
import { V1_LINES } from '@/components/project-record/fixtures';

describe('project record helpers (PR1.3)', () => {
  it('formats money in the Indian grouping, paise only when not zero', () => {
    expect(inr(12_637_800)).toBe('₹1,26,378');
    expect(inr(150)).toBe('₹1.50');
    expect(signedInr(344_600)).toBe('+₹3,446');
    expect(signedInr(-120_000)).toBe('-₹1,200');
    expect(signedInr(0)).toBe('₹0');
  });

  it('writes quantities, specs and days as the sheet does', () => {
    expect(quantityText({ quantity: 12, unit: 'running_ft' })).toBe('12 running ft');
    expect(quantityText({ quantity: 1.5, unit: 'sq_m' })).toBe('1.5 sq m');
    expect(specText({ width_mm: 600, depth_mm: 560, height_mm: 850, finish: 'Laminate' })).toBe(
      '600 x 560 x 850 mm. Laminate',
    );
    expect(specText({ note: 'To be confirmed' })).toBe('To be confirmed');
    expect(specText(null)).toBeNull();
    expect(shortDay('2026-11-06T20:00:00.000Z')).toBe('7 Nov');
  });

  it('groups lines by room in first-seen order, no room under Whole job', () => {
    const g = groupByRoom(V1_LINES, 'Whole job');
    expect(g.map((x) => [x.room, x.lines.length])).toEqual([
      ['Kitchen', 3],
      ['Living room', 2],
      ['Whole job', 1],
    ]);
  });

  it('turns a stored line back into a draft line', () => {
    const l = asLineInput(V1_LINES[0]!);
    expect(l).not.toHaveProperty('line_no');
    expect(l).not.toHaveProperty('amount_paise');
    expect(l.line_key).toBe(V1_LINES[0]!.line_key);
  });

  it('reads every PR-1 error the server sends', () => {
    const e = (code: string, details = {}) => new ApiError(code as never, 409, 'r', details);
    expect(recordProblemOf(e('NOT_FOUND'))).toEqual({ kind: 'not_found' });
    expect(recordProblemOf(e('ESTIMATE_STALE'))).toEqual({ kind: 'stale' });
    expect(recordProblemOf(e('BLOCKED_TEXT'))).toEqual({ kind: 'blocked_text' });
    expect(recordProblemOf(e('PROJECT_STATE', { reason: 'frozen' }))).toEqual({
      kind: 'state',
      reason: 'frozen',
    });
    expect(
      recordProblemOf(e('ESTIMATE_INCOMPLETE', { reason: 'unpriced', line_nos: [2, 4] })),
    ).toEqual({ kind: 'incomplete', reason: 'unpriced', lineNos: [2, 4] });
    expect(recordProblemOf(e('RATE_LIMITED'))).toEqual({ kind: 'rate_limited' });
    expect(recordProblemOf(new NetworkError('r', false))).toEqual({ kind: 'offline' });
    expect(recordProblemOf(new Error('x'))).toEqual({ kind: 'failed' });
  });
});
