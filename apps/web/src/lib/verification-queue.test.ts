import type { AdminVerificationRow } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  apiQuery,
  casesText,
  clearHref,
  documentsLine,
  documentsText,
  hasNextPage,
  isFiltered,
  kindLabel,
  oldestInView,
  parseQueue,
  queueCaption,
  queueEmpty,
  queueHref,
  queueSignature,
  rangeText,
  shortStamp,
  tabHref,
  waitingOnProfessional,
} from './verification-queue';

const row = (id: string, waiting: number, extra: Partial<AdminVerificationRow> = {}) =>
  ({
    id,
    kind: 'initial',
    status: 'pending',
    waiting_s: waiting,
    replaced_at: null,
    submitted_at: '2026-10-02T23:30:00Z',
    decided_at: null,
    ...extra,
  }) as AdminVerificationRow;

describe('ADM-03 queue view in the URL', () => {
  it('reads the defaults and refuses unknown values', () => {
    expect(parseQueue({})).toEqual({
      tab: 'pending',
      kind: undefined,
      late: false,
      q: undefined,
      sort: 'waiting',
      page: 1,
    });
    expect(
      parseQueue({ status: 'nope', kind: 'x', late: 'yes', sort: 'up', page: '-3' }),
    ).toMatchObject({ tab: 'pending', kind: undefined, late: false, sort: 'waiting', page: 1 });
  });

  it('keeps a search of two characters or more, trimmed', () => {
    expect(parseQueue({ q: ' k ' }).q).toBeUndefined();
    expect(parseQueue({ q: ' kanika ' }).q).toBe('kanika');
  });

  it('builds the route 6 query and the console address, defaults left out', () => {
    const p = parseQueue({ status: 'needs_more', kind: 're_review', late: '1', q: 'sharma' });
    expect(apiQuery(p)).toBe(
      '?status=needs_more&kind=re_review&past_24h=true&q=sharma&sort=waiting',
    );
    expect(queueHref(parseQueue({}))).toBe('/verifications');
    expect(queueHref(p)).toBe('/verifications?status=needs_more&kind=re_review&late=1&q=sharma');
    expect(queueHref(p, { page: 2, sort: 'newest' })).toContain('sort=newest&page=2');
  });

  it('decided tabs never sort by waiting; tabs keep filters and drop page and sort', () => {
    const decided = parseQueue({ status: 'verified', sort: 'newest' });
    expect(decided.sort).toBe('waiting');
    expect(apiQuery(decided)).toBe('?status=verified');
    const p = parseQueue({ q: 'sharma', page: '3', sort: 'newest' });
    expect(tabHref(p, 'rejected')).toBe('/verifications?status=rejected&q=sharma');
    expect(clearHref(parseQueue({ status: 'needs_more', q: 'ab', late: '1' }))).toBe(
      '/verifications?status=needs_more',
    );
    expect(isFiltered(parseQueue({}))).toBe(false);
    expect(isFiltered(parseQueue({ late: '1' }))).toBe(true);
  });
});

describe('ADM-03 table text', () => {
  it('captions each tab as the sheet does', () => {
    expect(queueCaption(parseQueue({}), 5)).toBe('Verification cases, pending, oldest first');
    expect(queueCaption(parseQueue({ status: 'needs_more' }), 3)).toBe(
      'Verification cases, needs more, longest wait first',
    );
    expect(queueCaption(parseQueue({ status: 'needs_more' }), 0)).toBe(
      'Verification cases, needs more',
    );
    expect(queueCaption(parseQueue({ status: 'verified' }), 3)).toBe(
      'Verification cases, verified, newest first',
    );
    expect(queueCaption(parseQueue({ status: 'verified' }), 0)).toBe(
      'Verification cases, verified',
    );
    expect(queueCaption(parseQueue({}), 0)).toBe('Verification cases, pending, oldest first');
  });

  it('labels a pending case with a new copy as Re-review (D-P7-115)', () => {
    expect(kindLabel({ kind: 'initial', replaced_at: null })).toBe('Initial');
    expect(kindLabel({ kind: 'initial', replaced_at: '2026-10-03T00:30:00Z' })).toBe('Re-review');
    expect(kindLabel({ kind: 're_review', replaced_at: null })).toBe('Re-review');
  });

  it('counts documents in the cell and folded at 1024', () => {
    expect(documentsText(2, 0)).toBe('2');
    expect(documentsText(2, 1)).toBe('2, 1 checking');
    expect(documentsLine(2, 0)).toBe('2 documents');
    expect(documentsLine(1, 0)).toBe('1 document');
    expect(documentsLine(2, 1)).toBe('2 documents, 1 checking');
  });

  it('writes the 1280 short form in India time', () => {
    expect(shortStamp('2026-10-01T23:30:00Z')).toBe('2 Oct, 5:00 am');
    expect(shortStamp('2026-10-02T11:30:00Z')).toBe('2 Oct, 5:00 pm');
    expect(shortStamp('2026-09-30T10:40:00Z')).toBe('30 Sep, 4:10 pm');
  });

  it('counts cases and pages of 50', () => {
    expect(casesText(1)).toBe('1 case');
    expect(casesText(0)).toBe('0 cases');
    expect(casesText(1240)).toBe('1,240 cases');
    expect(rangeText(68, 1, 50)).toBe('1 to 50 of 68');
    expect(rangeText(68, 2, 18)).toBe('51 to 68 of 68');
    expect(rangeText(0, 1, 0)).toBeNull();
    expect(hasNextPage(68, 1)).toBe(true);
    expect(hasNextPage(68, 2)).toBe(false);
  });

  it('opens the oldest row in view on Pending only', () => {
    const rows = [row('a', 10), row('b', 900), row('c', 50)];
    expect(oldestInView(parseQueue({}), rows)).toBe('/verifications/b');
    expect(oldestInView(parseQueue({}), [])).toBeNull();
    expect(oldestInView(parseQueue({ status: 'needs_more' }), rows)).toBeNull();
  });

  it('counts the wait on the professional from the send-back', () => {
    const now = Date.parse('2026-10-03T12:00:00Z');
    expect(waitingOnProfessional(row('a', 1, { decided_at: '2026-10-03T11:00:00Z' }), now)).toBe(
      3600,
    );
  });

  it('notices a changed list by ids, statuses and total', () => {
    const a = queueSignature({ total: 2, items: [row('a', 1), row('b', 2)] });
    expect(queueSignature({ total: 2, items: [row('a', 9), row('b', 9)] })).toBe(a);
    expect(queueSignature({ total: 1, items: [row('b', 2)] })).not.toBe(a);
  });

  it('picks the empty state for the view', () => {
    expect(queueEmpty(parseQueue({}))).toEqual({ kind: 'cleared' });
    expect(queueEmpty(parseQueue({ q: 'kanika b' }))).toEqual({ kind: 'search', q: 'kanika b' });
    expect(queueEmpty(parseQueue({ kind: 're_review', late: '1' }))).toEqual({
      kind: 'filtered',
    });
    expect(queueEmpty(parseQueue({ status: 'needs_more' }))).toEqual({
      kind: 'needs_more_empty',
    });
    expect(queueEmpty(parseQueue({ status: 'rejected' }))).toEqual({ kind: 'decided_empty' });
  });
});
