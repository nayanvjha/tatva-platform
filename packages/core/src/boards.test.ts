import { describe, expect, it } from 'vitest';
import { boardShareRefusal, shortPersonName, validateBoardName } from './boards';

const base = {
  status: 'active' as const,
  side: 'homeowner' as const,
  activeRole: 'homeowner' as const,
  senderState: 'active' as const,
  counterpartState: 'active' as const,
  blocked: false,
};

describe('board rules (MB-3)', () => {
  it('lets a participant share into an active conversation, and a homeowner into a new one', () => {
    expect(boardShareRefusal(base)).toBeNull();
    expect(boardShareRefusal({ ...base, status: 'new' })).toBeNull();
  });

  it('refuses a professional sharing into a new enquiry before replying', () => {
    expect(
      boardShareRefusal({
        ...base,
        status: 'new',
        side: 'professional',
        activeRole: 'professional',
      }),
    ).toEqual({ code: 'BOARD_SHARE_TARGET_INVALID', reason: 'awaiting_reply' });
  });

  it('maps the P9 send refusals to share refusals', () => {
    expect(boardShareRefusal({ ...base, status: 'declined' })).toMatchObject({
      reason: 'declined',
    });
    expect(boardShareRefusal({ ...base, status: 'closed' })).toMatchObject({ reason: 'closed' });
    expect(boardShareRefusal({ ...base, blocked: true })).toMatchObject({ reason: 'blocked' });
    expect(boardShareRefusal({ ...base, counterpartState: 'suspended' })).toMatchObject({
      reason: 'counterpart_unavailable',
    });
    expect(boardShareRefusal({ ...base, senderState: 'suspended' })).toMatchObject({
      reason: 'account_suspended',
    });
    expect(boardShareRefusal({ ...base, activeRole: 'professional' })).toEqual({
      code: 'ROLE_REQUIRED',
      requiredRole: 'homeowner',
    });
  });

  it('validates board names through the one hook', () => {
    expect(validateBoardName('  Living room ')).toEqual({ ok: true, name: 'Living room' });
    expect(validateBoardName('   ')).toEqual({ ok: false, rule: 'empty' });
    expect(validateBoardName('x'.repeat(61))).toEqual({ ok: false, rule: 'too_long' });
    expect(validateBoardName('é'.repeat(60))).toMatchObject({ ok: true });
  });

  it('shortens a person name to first name and last initial', () => {
    expect(shortPersonName('Priya Mehta')).toBe('Priya M.');
    expect(shortPersonName('Priya Kumari mehta')).toBe('Priya M.');
    expect(shortPersonName('Asha')).toBe('Asha');
    expect(shortPersonName('  ')).toBeNull();
    expect(shortPersonName(null)).toBeNull();
  });
});
