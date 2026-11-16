// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLink, VIEW_ONLY_COPY, viewOnlyRole } from './account/link';
import { openAccountPlan } from './account/open-account-plan';
import { openFreshStore } from './store-test-utils';

/**
 * BF-196 item 3 (D-BF-1964): a plan opened from "Shared with me" keeps the member's role on its
 * link; a viewer or a commenter gets the view-only line and nothing is sent back (the server would
 * answer their save as "not found"). The editor side is walked in `e2e/plan-share.spec.ts`.
 */
const USER = '22222222-2222-4222-8222-222222222222';
const PLAN = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-11-16T10:00:00.000Z';

const me = {
  id: USER,
  name: 'Asha Rao',
  phone_last2: '10',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  push_quiet_hours: false,
  contact_warning_seen: false,
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: false,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: NOW,
};

const scene = applyPlanCommand(createBlankPlan('Sharma home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 3_000,
  h_mm: 3_000,
  name: 'Bedroom',
  room_type: 'bedroom',
  source: 'user',
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function stubApi(role: 'owner' | 'editor' | 'commenter' | 'viewer') {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url === '/api/v1/auth/web/status') return Promise.resolve(json(200, { enabled: true }));
      if (url === '/api/v1/me') return Promise.resolve(json(200, me));
      if (url === `/api/v1/plans/${PLAN}`)
        return Promise.resolve(
          json(200, {
            id: PLAN,
            title: 'Sharma home',
            current_version: 3,
            status: 'user_edited',
            errors: 0,
            warnings: 0,
            updated_at: NOW,
            project_id: null,
            scene,
            findings: [],
            ladder: [],
            my_role: role,
          }),
        );
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
  return calls;
}

beforeEach(async () => {
  window.localStorage.clear();
  await openFreshStore();
});
afterEach(() => vi.unstubAllGlobals());

describe('a plan shared to view or comment on (BF-196 item 3)', () => {
  for (const role of ['viewer', 'commenter'] as const) {
    it(`a ${role} opens it view only, with the line that says why`, async () => {
      const calls = stubApi(role);
      const opened = await openAccountPlan(PLAN);
      expect(opened?.scene.name).toBe('Sharma home');
      const link = readLink(opened!.id, USER);
      expect(link?.role).toBe(role);
      expect(viewOnlyRole(link)).toBe(role);
      expect(VIEW_ONLY_COPY[role]).toMatch(/Only the owner can change it\.$/);
      // Opening reads; it never writes to the account.
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });
  }

  it('the owner and an editor keep saving; an older link with no role counts as the owner', async () => {
    for (const role of ['owner', 'editor'] as const) {
      stubApi(role);
      const opened = await openAccountPlan(PLAN);
      expect(viewOnlyRole(readLink(opened!.id, USER))).toBeNull();
    }
    expect(
      viewOnlyRole({ moved_to: PLAN, project_id: null, version: 1, user_id: USER }),
    ).toBeNull();
    expect(viewOnlyRole(null)).toBeNull();
  });

  it('says it in plain words', () => {
    expect(VIEW_ONLY_COPY.commenter).toBe(
      'You can view and comment on this plan. Only the owner can change it.',
    );
    for (const s of Object.values(VIEW_ONLY_COPY)) expect(s).not.toMatch(/\bAI\b|\u2014/);
  });
});
