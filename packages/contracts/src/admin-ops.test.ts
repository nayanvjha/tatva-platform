import { describe, expect, it } from 'vitest';
import {
  AdminHide,
  AdminPhoneMasked,
  AdminReportDecision,
  AdminReportPatch,
  AdminRestore,
  AdminUserSearch,
  AdminUsersQuery,
  ModerationSlaHoursSetting,
  SuspendUser,
} from './admin-ops';
import { buildOpenApiDocument } from './openapi/document';
import { SERVER_EVENT_ACTOR, SERVER_EVENT_PROPS, SERVER_EVENTS_NEVER_FORWARDED } from './events';

const uuid = '0b6f1c1e-7d5a-4a43-9f43-1f0a7c2b9a10';

describe('admin operations contracts (P14, 7.1)', () => {
  it('browses people by filters only: no free text in a query string (10 C-5)', () => {
    expect(AdminUsersQuery.safeParse({ status: 'suspended', role: 'professional' }).success).toBe(
      true,
    );
    expect(AdminUsersQuery.safeParse({ q: 'verma' }).success).toBe(false);
    expect(AdminUsersQuery.safeParse({ status: 'pending_consent' }).success).toBe(false);
  });

  it('searches with exactly one of phone, name or id', () => {
    expect(AdminUserSearch.safeParse({ phone: '98765 43210' }).success).toBe(true);
    expect(AdminUserSearch.safeParse({ phone: '+919876543210' }).success).toBe(true);
    expect(AdminUserSearch.safeParse({ name: 'Verma', limit: 20 }).success).toBe(true);
    expect(AdminUserSearch.safeParse({ user_id: uuid }).success).toBe(true);
    expect(AdminUserSearch.safeParse({ phone: '98765', name: 'Verma' }).success).toBe(false);
    expect(AdminUserSearch.safeParse({}).success).toBe(false);
    expect(AdminUserSearch.safeParse({ phone: '98765' }).success).toBe(false);
    expect(AdminUserSearch.safeParse({ phone: '12345 67890' }).success).toBe(false);
    expect(AdminUserSearch.safeParse({ name: 'V', limit: 51 }).success).toBe(false);
  });

  it('only ever carries the masked phone the sheets draw', () => {
    expect(AdminPhoneMasked.safeParse('+91 XXXXX X3210').success).toBe(true);
    expect(AdminPhoneMasked.safeParse('+91 98765 43210').success).toBe(false);
  });

  it('suspends only with a suspension reason and a note', () => {
    expect(
      SuspendUser.safeParse({ reason_code: 'abuse', note: 'Three upheld reports' }).success,
    ).toBe(true);
    expect(SuspendUser.safeParse({ reason_code: 'unsafe_image', note: 'x' }).success).toBe(false);
    expect(SuspendUser.safeParse({ reason_code: 'abuse' }).success).toBe(false);
  });

  it('pairs each decision with a fitting reason code', () => {
    const base = { note: 'Checked the thread' };
    expect(
      AdminReportDecision.safeParse({ ...base, action: 'dismiss', reason_code: 'no_violation' })
        .success,
    ).toBe(true);
    expect(
      AdminReportDecision.safeParse({ ...base, action: 'dismiss', reason_code: 'spam' }).success,
    ).toBe(false);
    expect(
      AdminReportDecision.safeParse({ ...base, action: 'hide', reason_code: 'no_violation' })
        .success,
    ).toBe(false);
    expect(
      AdminReportDecision.safeParse({ ...base, action: 'suspend', reason_code: 'abuse' }).success,
    ).toBe(false);
    expect(
      AdminReportDecision.safeParse({
        ...base,
        action: 'suspend',
        reason_code: 'abuse',
        suspension_reason_code: 'abuse',
      }).success,
    ).toBe(true);
    expect(
      AdminReportDecision.safeParse({
        ...base,
        action: 'warn',
        reason_code: 'spam',
        suspension_reason_code: 'spam',
      }).success,
    ).toBe(false);
  });

  it('refuses an empty patch and unknown fields', () => {
    expect(AdminReportPatch.safeParse({}).success).toBe(false);
    expect(AdminReportPatch.safeParse({ status: 'in_review' }).success).toBe(true);
    expect(AdminReportPatch.safeParse({ status: 'actioned' }).success).toBe(false);
    expect(AdminReportPatch.safeParse({ severity: 'high', note: 'x' }).success).toBe(false);
  });

  it('hides only projects and photos, and restores messages too (08 §4.6.6, §4.6.7)', () => {
    const body = { target_id: uuid, reason_code: 'inappropriate', note: 'Unrelated photo' };
    expect(AdminHide.safeParse({ ...body, target_type: 'portfolio_image' }).success).toBe(true);
    expect(AdminHide.safeParse({ ...body, target_type: 'message' }).success).toBe(false);
    expect(
      AdminRestore.safeParse({ ...body, target_type: 'message', reason_code: 'no_violation' })
        .success,
    ).toBe(true);
  });

  it('keeps the report SLA between 1 hour and a week', () => {
    expect(ModerationSlaHoursSetting.safeParse(24).success).toBe(true);
    expect(ModerationSlaHoursSetting.safeParse(0).success).toBe(false);
  });
});

describe('P14 staff events (13 §2.3.10)', () => {
  const staffEvents = [
    'admin_login',
    'user_suspended',
    'user_reinstated',
    'report_decided',
    'data_request_resolved',
  ] as const;

  it('are registered, staff written and never forwarded', () => {
    for (const name of staffEvents) {
      expect(SERVER_EVENT_PROPS[name]).toBeDefined();
      expect(SERVER_EVENTS_NEVER_FORWARDED.has(name)).toBe(true);
    }
    expect(SERVER_EVENT_ACTOR.user_suspended).toBe('staff');
    expect(SERVER_EVENT_ACTOR.data_request_resolved).toBe('staff_or_system');
  });

  it('refuse a note or any extra prop', () => {
    expect(
      SERVER_EVENT_PROPS.user_suspended.safeParse({
        subject_user_id: uuid,
        reason_code: 'spam',
        is_from_report: true,
        is_professional: false,
        note: 'free text',
      }).success,
    ).toBe(false);
    expect(
      SERVER_EVENT_PROPS.report_decided.safeParse({
        report_id: uuid,
        target_type: 'board',
        reason: 'spam',
        action: 'hide',
        hours_since_created: 3,
      }).success,
    ).toBe(true);
  });
});

describe('OpenAPI (P14)', () => {
  it('documents every admin operations route under the staff session', () => {
    const doc = buildOpenApiDocument() as unknown as {
      paths: Record<string, Record<string, { security?: unknown[] }>>;
    };
    const expected: [string, string][] = [
      ['/admin/dashboard', 'get'],
      ['/admin/users', 'get'],
      ['/admin/users/search', 'post'],
      ['/admin/users/{id}', 'get'],
      ['/admin/users/{id}/reveal', 'post'],
      ['/admin/users/{id}/suspend', 'post'],
      ['/admin/users/{id}/reinstate', 'post'],
      ['/admin/users/{id}/sessions/revoke', 'post'],
      ['/admin/professionals/{id}/publishing', 'post'],
      ['/admin/reports', 'get'],
      ['/admin/reports/{id}', 'get'],
      ['/admin/reports/{id}', 'patch'],
      ['/admin/reports/{id}/decision', 'post'],
      ['/admin/moderation/hide', 'post'],
      ['/admin/moderation/restore', 'post'],
      ['/admin/settings/maintenance', 'get'],
      ['/admin/settings/maintenance', 'put'],
    ];
    for (const [path, method] of expected) {
      const op = doc.paths[path]?.[method];
      expect(op, `${method} ${path}`).toBeDefined();
      expect(op!.security).toEqual([{ staffSession: [] }]);
    }
  });
});
