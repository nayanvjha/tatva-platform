import { describe, expect, it } from 'vitest';
import {
  canReportBoard,
  ntf71IdeasExcluded,
  ntf72TagRemoved,
  ntf73ContentRemoved,
  removalDueAt,
  removalOverdue,
  rightsCompleteness,
} from './index';

const settings = { rightsAckHours: 24, rightsResolveHours: 72 };

describe('rightsCompleteness', () => {
  it('a user upload or an AI output needs no rights record', () => {
    expect(rightsCompleteness('user_upload', null)).toEqual({ complete: true, missing: [] });
    expect(rightsCompleteness('ai_output', undefined)).toEqual({ complete: true, missing: [] });
  });

  it('a licensed file with nothing recorded lists every required field', () => {
    expect(rightsCompleteness('licensed', null).missing).toEqual([
      'licence_id',
      'source_url',
      'source_id',
      'author',
      'attribution_text',
      'pulled_at',
      'review_due_at',
    ]);
  });

  it('a complete licensed record passes; a blank string counts as missing', () => {
    const full = {
      licence_id: 'pixabay',
      source_url: 'https://pixabay.com/photos/room-1',
      source_id: '1',
      author: 'A',
      attribution_text: 'Image from Pixabay',
      pulled_at: '2026-10-27T00:00:00.000Z',
      review_due_at: '2027-10-27T00:00:00.000Z',
    };
    expect(rightsCompleteness('licensed', full)).toEqual({ complete: true, missing: [] });
    expect(rightsCompleteness('licensed', { ...full, author: '  ' }).missing).toEqual(['author']);
  });

  it('a licence that does not fit the kind is missing', () => {
    const owned = { licence_id: 'pixabay', author: 'Tatva', model_release: { present: false } };
    expect(rightsCompleteness('tatva_owned', owned).missing).toEqual(['licence_id']);
    expect(
      rightsCompleteness('tatva_owned', { ...owned, licence_id: 'tatva-commission' }).complete,
    ).toBe(true);
    const licensed = {
      licence_id: 'tatva-commission',
      source_url: 'https://x.test/p',
      source_id: '1',
      author: 'A',
      attribution_text: 'A',
      pulled_at: '2026-10-27T00:00:00.000Z',
      review_due_at: '2027-10-27T00:00:00.000Z',
    };
    expect(rightsCompleteness('licensed', licensed).missing).toEqual(['licence_id']);
  });

  it('a Tatva-owned file needs the model release answer, true or false', () => {
    const base = { licence_id: 'tatva-assignment', author: 'Photographer' };
    expect(rightsCompleteness('tatva_owned', base).missing).toEqual(['model_release']);
  });
});

describe('removalDueAt and removalOverdue', () => {
  const received = new Date('2026-10-27T22:30:00.000Z');

  it('a government order is due three hours later, across midnight', () => {
    const { dueAt, acknowledgeDueAt } = removalDueAt('government_order', received, settings);
    expect(dueAt.toISOString()).toBe('2026-10-28T01:30:00.000Z');
    expect(acknowledgeDueAt).toBeNull();
  });

  it('an NCII complaint is due two hours later', () => {
    expect(removalDueAt('ncii', received, settings).dueAt.toISOString()).toBe(
      '2026-10-28T00:30:00.000Z',
    );
  });

  it('a rights-holder notice has an acknowledgement and a resolution clock from settings', () => {
    const { dueAt, acknowledgeDueAt } = removalDueAt('rights_holder', received, settings);
    expect(acknowledgeDueAt?.toISOString()).toBe('2026-10-28T22:30:00.000Z');
    expect(dueAt.toISOString()).toBe('2026-10-30T22:30:00.000Z');
  });

  it('owner withdrawal and other use the resolve clock and no acknowledgement clock', () => {
    for (const kind of ['owner_withdrawal', 'other'] as const) {
      const r = removalDueAt(kind, received, settings);
      expect(r.dueAt.toISOString()).toBe('2026-10-30T22:30:00.000Z');
      expect(r.acknowledgeDueAt).toBeNull();
    }
  });

  it('overdue only while not resolved and past due', () => {
    const due = new Date('2026-10-28T01:30:00.000Z');
    const after = new Date('2026-10-28T01:30:00.001Z');
    expect(removalOverdue(due, 'open', after)).toBe(true);
    expect(removalOverdue(due, 'acknowledged', after)).toBe(true);
    expect(removalOverdue(due, 'resolved', after)).toBe(false);
    expect(removalOverdue(due, 'open', due)).toBe(false);
  });
});

describe('canReportBoard', () => {
  const facts = {
    viewerUserId: 'v',
    ownerUserId: 'o',
    boardDeleted: false,
    liveShares: [{ conversationId: 'c1', memberUserIds: ['o', 'v'] }],
  };

  it('a member of a conversation the board is shared into may report it', () => {
    expect(canReportBoard(facts)).toBe('allowed');
  });

  it('the owner is a self target', () => {
    expect(canReportBoard({ ...facts, viewerUserId: 'o' })).toBe('self');
  });

  it('a viewer not in any live share, or a deleted board, is not visible', () => {
    expect(canReportBoard({ ...facts, viewerUserId: 'x' })).toBe('not_visible');
    expect(canReportBoard({ ...facts, liveShares: [] })).toBe('not_visible');
    expect(canReportBoard({ ...facts, boardDeleted: true })).toBe('not_visible');
  });
});

describe('MB-6 notices carry no staff reason', () => {
  it('codes, groups and copy', () => {
    expect(ntf71IdeasExcluded('p').code).toBe('NTF-71');
    expect(ntf72TagRemoved('Marble', 'p').title).toBe('A tag on your photo was removed: Marble.');
    expect(ntf73ContentRemoved('p').group).toBe('verification');
  });
});
