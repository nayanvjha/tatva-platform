import type { Page, Route } from '@playwright/test';
import type { AdminPersonRecord, AdminUserListItem } from '@tatva/contracts';

/** One browser call to the admin API, with its headers as sent (reasons are URL-encoded). */
export interface OpsCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export type OpsAnswer = { status: number; body: unknown } | null;

export const apiError = (code: string, details: Record<string, unknown> = {}) => ({
  error: { code, message: code, details, request_id: 'e2e' },
});

const fulfil = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * The browser side of ADM-02, ADM-04 and ADM-25 in the Playwright smoke: every
 * `/api/v1/admin/**` call is recorded, and `answer` may reply; anything it leaves goes on to the
 * stub API (the server-rendered reads always do).
 */
export async function routeOps(
  page: Page,
  answer: (call: OpsCall) => OpsAnswer,
): Promise<OpsCall[]> {
  const calls: OpsCall[] = [];
  await page.route('**/api/v1/admin/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const call: OpsCall = {
      method: req.method(),
      path: `${url.pathname.replace('/api/v1/admin', '')}${url.search}`,
      headers: req.headers(),
      body: req.postData() ? JSON.parse(req.postData()!) : undefined,
    };
    calls.push(call);
    const a = answer(call);
    if (a) return fulfil(route, a.status, a.body);
    return route.continue();
  });
  return calls;
}

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ROHIT = uid(461);
export const PRIYA = uid(463);
export const FORMER = uid(469);

export const listItem = (
  n: number,
  name: string | null,
  extra: Partial<AdminUserListItem> = {},
): AdminUserListItem => ({
  id: uid(n),
  name,
  roles: ['professional'],
  status: 'active',
  suspended_at: null,
  verification_status: 'verified',
  created_at: '2026-09-28T06:00:00.000Z',
  last_seen_at: null,
  phone_masked: `+91 XXXXX X${String(n).padStart(4, '0').slice(-4)}`,
  ...extra,
});

/** "ADM-25 / Active professional": Rohit Bansal with two open reports and six projects. */
export function rohit(over: Partial<AdminPersonRecord> = {}): AdminPersonRecord {
  return {
    scope: 'full',
    account: {
      id: ROHIT,
      name: 'Rohit Bansal',
      phone_masked: '+91 XXXXX X3210',
      email_masked: null,
      email_verified: false,
      status: 'active',
      suspended_at: null,
      suspension_reason_code: null,
      suspended_by_you: false,
      roles: ['professional'],
      active_role: 'professional',
      created_at: '2026-09-15T06:00:00.000Z',
      last_seen_at: '2026-10-05T08:44:00.000Z',
      deleted_at: null,
    },
    professional: {
      id: uid(561),
      slug: 'rohit-bansal',
      display_name: 'Rohit Bansal',
      business_name: 'Bansal Build and Interiors',
      primary_category: { id: uid(1), name: 'Civil Contractor' },
      verification_status: 'verified',
      verified_at: '2026-09-21T06:00:00.000Z',
      publishing_suspended_at: null,
      copyright_strikes: 0,
      latest_case: { id: uid(51), kind: 'initial', status: 'verified' },
    },
    consents: [
      {
        notice_kind: 'privacy',
        notice_version: '1.2',
        action: 'given',
        purposes: ['account', 'messaging'],
        channel: 'app',
        created_at: '2026-09-15T06:00:00.000Z',
      },
    ],
    deletion: null,
    reports_against: {
      total: 3,
      open: 2,
      recent: [
        {
          id: uid(471),
          reason: 'copyright',
          status: 'open',
          created_at: '2026-10-05T06:00:00.000Z',
        },
        { id: uid(472), reason: 'abuse', status: 'open', created_at: '2026-10-05T05:00:00.000Z' },
        {
          id: uid(473),
          reason: 'spam',
          status: 'dismissed',
          created_at: '2026-09-22T05:00:00.000Z',
        },
      ],
    },
    reports_by: { total: 0, open: 0, recent: [] },
    moderation_history: [
      {
        action: 'hide',
        reason_code: 'copyright',
        target_type: 'portfolio_project',
        created_at: '2026-10-05T07:34:00.000Z',
        staff_name: null,
      },
      {
        action: 'warn',
        reason_code: 'abuse',
        target_type: 'message',
        created_at: '2026-09-26T05:50:00.000Z',
        staff_name: 'Kabir Sethi',
      },
    ],
    blast_radius: {
      open_conversations: 6,
      published_projects: 4,
      public_profile: true,
      active_sessions: 2,
    },
    projects: [
      {
        id: uid(481),
        title: 'Sector 56 apartment, living room',
        status: 'published',
        photos: 12,
        moderation_hidden: false,
      },
      {
        id: uid(482),
        title: 'South City 2 BHK, wardrobe wall',
        status: 'hidden',
        photos: 6,
        moderation_hidden: true,
      },
      {
        id: uid(483),
        title: 'Sector 43 duplex, staircase',
        status: 'held_for_review',
        photos: 4,
        moderation_hidden: false,
      },
    ],
    activity: { conversations_open: 6, conversations_closed: 2 },
    ...over,
  };
}

/** "ADM-25 / Active homeowner": no Professional tab. */
export function priya(over: Partial<AdminPersonRecord> = {}): AdminPersonRecord {
  const base = rohit();
  return {
    ...base,
    account: {
      ...base.account,
      id: PRIYA,
      name: 'Priya Mehta',
      phone_masked: '+91 XXXXX X6672',
      roles: ['homeowner'],
      active_role: 'homeowner',
      created_at: '2026-09-28T06:00:00.000Z',
    },
    professional: null,
    projects: [],
    reports_against: { total: 0, open: 0, recent: [] },
    reports_by: { total: 0, open: 0, recent: [] },
    moderation_history: [],
    blast_radius: {
      open_conversations: 1,
      published_projects: 0,
      public_profile: false,
      active_sessions: 1,
    },
    activity: { conversations_open: 1, conversations_closed: 0 },
    ...over,
  };
}
