import { describe, expect, it } from 'vitest';
import {
  CONTINUE_CONVERSATIONS_MAX,
  CONTINUE_ROWS_MAX,
  hasContinuable,
  isAiGenerating,
  isContinuableAiRun,
  orderContinueRows,
  type ContinueRow,
} from './home-continue';

const row = (
  kind: ContinueRow['kind'],
  at: string,
  needsYou = false,
  item = `${kind}@${at}`,
): ContinueRow<string> => ({ kind, at, needsYou, item });

describe('hasContinuable (D-70-3, D-A1-04)', () => {
  it('is false with nothing, with empty sources, and with only failed or off sources', () => {
    expect(hasContinuable([])).toBe(false);
    expect(hasContinuable([{ status: 'ok', items: [] }, { status: 'off' }])).toBe(false);
    expect(hasContinuable([{ status: 'failed' }, { status: 'failed' }, { status: 'off' }])).toBe(
      false,
    );
  });

  it('is true when any answering source has an item, next to failed ones', () => {
    expect(hasContinuable([{ status: 'failed' }, { status: 'ok', items: ['b'] }])).toBe(true);
    expect(hasContinuable([{ status: 'ok', items: ['c'] }, { status: 'off' }])).toBe(true);
  });
});

describe('Tatva AI runs on Home', () => {
  it('treats queued, running and partial as generating', () => {
    for (const s of ['queued', 'running', 'partial']) expect(isAiGenerating(s)).toBe(true);
    for (const s of ['done', 'failed', 'cancelled']) expect(isAiGenerating(s)).toBe(false);
  });

  it('keeps generating, failed and finished-with-a-kept-concept runs only', () => {
    expect(isContinuableAiRun({ status: 'running', kept_count: 0 })).toBe(true);
    expect(isContinuableAiRun({ status: 'failed', kept_count: 0 })).toBe(true);
    expect(isContinuableAiRun({ status: 'done', kept_count: 1 })).toBe(true);
    expect(isContinuableAiRun({ status: 'done', kept_count: 0 })).toBe(false);
    for (const status of ['cancelled', 'blocked_policy', 'unclear_photo'])
      expect(isContinuableAiRun({ status, kept_count: 2 })).toBe(false);
  });
});

describe('orderContinueRows (D-A1-03)', () => {
  it('puts rows that need you first, then the most recent', () => {
    const out = orderContinueRows([
      row('board', '2026-10-29T09:00:00Z'),
      row('conversation', '2026-10-20T09:00:00Z', true),
      row('ai_design', '2026-10-28T09:00:00Z'),
      row('ai_design', '2026-10-01T09:00:00.000Z', true),
    ]);
    expect(out.map((r) => r.item)).toEqual([
      'conversation@2026-10-20T09:00:00Z',
      'ai_design@2026-10-01T09:00:00.000Z',
      'board@2026-10-29T09:00:00Z',
      'ai_design@2026-10-28T09:00:00Z',
    ]);
  });

  it('caps at four rows with at most two conversations, letting other rows fill', () => {
    const out = orderContinueRows([
      row('conversation', '2026-10-29T12:00:00Z', true),
      row('conversation', '2026-10-29T11:00:00Z', true),
      row('conversation', '2026-10-29T10:00:00Z', true),
      row('board', '2026-10-01T00:00:00Z'),
      row('board', '2026-09-01T00:00:00Z'),
      row('ai_design', '2026-08-01T00:00:00Z'),
    ]);
    expect(out).toHaveLength(CONTINUE_ROWS_MAX);
    expect(out.filter((r) => r.kind === 'conversation')).toHaveLength(CONTINUE_CONVERSATIONS_MAX);
    expect(out.map((r) => r.kind)).toEqual(['conversation', 'conversation', 'board', 'board']);
  });

  it('keeps the incoming order on a tie and returns nothing for nothing', () => {
    const at = '2026-10-29T10:00:00Z';
    expect(
      orderContinueRows([
        row('board', at, false, 'first'),
        row('ai_design', at, false, 'second'),
      ]).map((r) => r.item),
    ).toEqual(['first', 'second']);
    expect(orderContinueRows([])).toEqual([]);
  });
});
