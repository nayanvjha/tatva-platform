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
