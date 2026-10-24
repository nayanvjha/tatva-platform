import { describe, expect, it } from 'vitest';
import type { Actor } from '../../common/access/access.guard';
import { viewerOf } from './public.service';

const OWNER = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a6b';
const user = (over: Partial<Extract<Actor, { kind: 'user' }>> = {}): Actor => ({
  kind: 'user',
  userId: 'a3f1c2d4-0000-4000-8000-000000000001',
  sessionId: 's',
  status: 'active',
  activeRole: 'homeowner',
  ...over,
});

describe('viewerOf (D-P8-19)', () => {
  it('is null for guests', () => {
    expect(viewerOf(undefined, OWNER)).toBeNull();
    expect(viewerOf({ kind: 'guest' }, OWNER)).toBeNull();
  });

  it('lets an active homeowner contact someone else', () => {
    expect(viewerOf(user(), OWNER)).toMatchObject({
      is_self: false,
      can_contact: true,
      saved: false,
    });
  });

  it('marks the owner, a restricted account and a professional viewer', () => {
    expect(viewerOf(user({ userId: OWNER, activeRole: 'professional' }), OWNER)).toMatchObject({
      is_self: true,
      can_contact: false,
      contact_disabled_reason: 'own_profile',
      saved: null,
    });
    expect(viewerOf(user({ status: 'suspended' }), OWNER)).toMatchObject({
      can_contact: false,
      contact_disabled_reason: 'account_restricted',
    });
    expect(viewerOf(user({ activeRole: 'professional' }), OWNER)).toMatchObject({
      can_contact: false,
      contact_disabled_reason: null,
    });
  });
});

describe('viewerOf with a conversation (P9, D-P8-19)', () => {
  const now = new Date('2026-10-25T10:00:00Z');
  const conv = (status: 'new' | 'active' | 'declined' | 'closed', after: string | null = null) => ({
    id: 'c0ffee00-0000-4000-8000-000000000001',
    status,
    reenquiryAfter: after ? new Date(after) : null,
  });

  it('shows an open conversation and keeps contact on', () => {
    expect(viewerOf(user(), OWNER, conv('active'), now)).toMatchObject({
      conversation_id: 'c0ffee00-0000-4000-8000-000000000001',
      conversation_status: 'active',
      can_contact: true,
      contact_disabled_reason: null,
    });
  });

  it('turns contact off inside the re-enquiry wait and back on after it (ENQUIRY-007)', () => {
    expect(viewerOf(user(), OWNER, conv('declined', '2026-11-01T10:00:00Z'), now)).toMatchObject({
      can_contact: false,
      contact_disabled_reason: 'declined_wait',
      reenquiry_after: '2026-11-01T10:00:00.000Z',
    });
    expect(viewerOf(user(), OWNER, conv('declined', '2026-10-20T10:00:00Z'), now)).toMatchObject({
      can_contact: true,
      contact_disabled_reason: null,
      reenquiry_after: null,
    });
  });

  it('keeps a closed conversation closed', () => {
    expect(viewerOf(user(), OWNER, conv('closed'), now)).toMatchObject({ can_contact: false });
  });
});
