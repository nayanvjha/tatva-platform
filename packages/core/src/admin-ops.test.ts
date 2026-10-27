import { describe, expect, it } from 'vitest';
import {
  ADMIN_OPS_ROUTES,
  allowedDecisions,
  compareQueueItems,
  decidedStatus,
  decisionNotices,
  decisionRefusal,
  isPastSla,
  looksLikePhone,
  maskIndianPhone,
  mayReinstate,
  reasonText,
  rolesFor,
  STAFF_ROLES,
  SUSPENSION_EFFECTS,
  wholeDays,
  wholeHours,
  type ReportTargetType,
} from './admin-ops';

const open = { autoHidden: false, hasSubject: true, subjectSuspended: false };

describe('admin permission matrix (08 §5, P14-PLAN §5)', () => {
  it('has one row per method and path, each naming every role', () => {
    const keys = ADMIN_OPS_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const route of ADMIN_OPS_ROUTES) {
      expect(Object.keys(route.grants).sort()).toEqual([...STAFF_ROLES].sort());
      if (Object.values(route.grants).includes('S')) expect(route.scope, route.path).toBeTruthy();
    }
  });

  it('keeps suspend, hide, restore and publishing from Support (MVP-D-033, MVP-D-079)', () => {
    expect(rolesFor('POST', '/admin/users/{id}/suspend')).toEqual(['ops', 'super_admin']);
    expect(rolesFor('POST', '/admin/users/{id}/reinstate')).toEqual(['ops', 'super_admin']);
    expect(rolesFor('POST', '/admin/moderation/hide')).toEqual(['ops', 'super_admin']);
    expect(rolesFor('POST', '/admin/moderation/restore')).toEqual(['ops', 'super_admin']);
    expect(rolesFor('POST', '/admin/professionals/{id}/publishing')).toEqual([
      'ops',
      'super_admin',
    ]);
  });

  it('lets only Super admin read and switch maintenance (08 §5 row 42)', () => {
    expect(rolesFor('GET', '/admin/settings/maintenance')).toEqual(['super_admin']);
    expect(rolesFor('PUT', '/admin/settings/maintenance')).toEqual(['super_admin']);
  });

  it('lets every staff role read Today, people and reports', () => {
    for (const path of [
      '/admin/dashboard',
      '/admin/users',
      '/admin/reports',
      '/admin/reports/{id}',
    ]) {
      expect(rolesFor('GET', path)).toEqual(['ops', 'support', 'super_admin']);
    }
  });

  it('asks for an access reason on every private read and limits reveals to 30 an hour', () => {
    const route = (method: string, path: string) =>
      ADMIN_OPS_ROUTES.find((r) => r.method === method && r.path === path)!;
    expect(route('GET', '/admin/users/{id}').reason).toBe('AR');
    expect(route('GET', '/admin/reports/{id}').reason).toBe('AR');
    expect(route('POST', '/admin/users/search').reason).toBe('AR_PHONE');
    expect(route('POST', '/admin/users/{id}/reveal').limit).toEqual({ id: 'L-31', perHour: 30 });
    expect(route('POST', '/admin/users/{id}/suspend').reason).toBe('C2');
  });

  it('refuses an unknown route loudly', () => {
    expect(() => rolesFor('GET', '/admin/nowhere')).toThrow(/no admin route/);
  });
});

describe('report decisions (08 §4.6.4, SRS J-A08)', () => {
  const targets: ReportTargetType[] = [
    'user',
    'message',
    'portfolio_project',
    'portfolio_image',
    'board',
    'ai_output',
  ];

  it('never offers Support a suspension, and never a restoring dismiss', () => {
    for (const target of targets) {
      expect(allowedDecisions('support', target, open)).not.toContain('suspend');
      expect(allowedDecisions('support', target, { ...open, autoHidden: true })).not.toContain(
        'dismiss',
      );
      expect(allowedDecisions('ops', target, { ...open, autoHidden: true })).toContain('dismiss');
    }
    expect(decisionRefusal('support', 'message', 'suspend', open)).toBe('STAFF_ROLE_REQUIRED');
    expect(decisionRefusal('support', 'message', 'dismiss', { ...open, autoHidden: true })).toBe(
      'STAFF_ROLE_REQUIRED',
    );
  });

  it('hides content but never a person, and needs a subject to warn or suspend', () => {
    expect(allowedDecisions('ops', 'user', open)).toEqual(['dismiss', 'warn', 'suspend']);
    expect(allowedDecisions('ops', 'portfolio_project', open)).toEqual([
      'dismiss',
      'hide',
      'warn',
      'suspend',
    ]);
    expect(allowedDecisions('ops', 'ai_output', { ...open, hasSubject: false })).toEqual([
      'dismiss',
      'hide',
    ]);
    expect(decisionRefusal('ops', 'user', 'hide', open)).toBe('ACTION_NOT_APPLICABLE');
    expect(decisionRefusal('ops', 'user', 'suspend', { ...open, subjectSuspended: true })).toBe(
      'ACTION_NOT_APPLICABLE',
    );
    expect(decisionRefusal('super_admin', 'message', 'hide', open)).toBeNull();
  });

  it('tells every reporter, and the subject only when something happened to them', () => {
    expect(decisionNotices('dismiss', 'message')).toEqual({ reporters: 'NTF-32', subject: null });
    expect(decisionNotices('hide', 'portfolio_project').subject).toBe('NTF-15');
    expect(decisionNotices('hide', 'message').subject).toBe('NTF-33');
    expect(decisionNotices('warn', 'user').subject).toBe('NTF-34');
    expect(decisionNotices('suspend', 'board').subject).toBe('NTF-35');
  });

  it('leaves a dismissed or actioned report', () => {
    expect(decidedStatus('dismiss')).toBe('dismissed');
    for (const a of ['hide', 'warn', 'suspend'] as const) expect(decidedStatus(a)).toBe('actioned');
  });
});

describe('suspension (D-P14-21) and separation (12 §2.4)', () => {
  it('never reverses session revocation, so the member signs in again', () => {
    const sessions = SUSPENSION_EFFECTS.find((e) => e.effect.startsWith('every session'));
    expect(sessions?.reversed).toBe(false);
    expect(SUSPENSION_EFFECTS[0].reversed).toBe(true);
  });

  it('refuses a reinstatement by the staff member whose suspension stands', () => {
    expect(mayReinstate('s1', 's1')).toBe(false);
    expect(mayReinstate('s2', 's1')).toBe(true);
    expect(mayReinstate('s1', null)).toBe(true);
  });

  it('counts whole days and hours, never negative', () => {
    const a = new Date('2026-10-01T00:00:00Z');
    expect(wholeDays(a, new Date('2026-10-03T23:00:00Z'))).toBe(2);
    expect(wholeHours(a, new Date('2026-10-01T05:59:00Z'))).toBe(5);
    expect(wholeDays(new Date('2026-10-05T00:00:00Z'), a)).toBe(0);
  });
});

describe('reports queue order and SLA (D-P14-06, D-P14-11)', () => {
  it('puts high severity first, then the oldest', () => {
    const at = (h: number) => new Date(Date.UTC(2026, 9, 27, h));
    const items = [
      { id: 'a', severity: 'normal' as const, createdAt: at(1) },
      { id: 'b', severity: 'high' as const, createdAt: at(5) },
      { id: 'c', severity: 'low' as const, createdAt: at(0) },
      { id: 'd', severity: 'high' as const, createdAt: at(2) },
    ];
    expect([...items].sort(compareQueueItems).map((i) => i.id)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('is past SLA only after the configured hours', () => {
    const created = new Date('2026-10-27T00:00:00Z');
    expect(isPastSla(created, new Date('2026-10-28T00:00:00Z'), 24)).toBe(false);
    expect(isPastSla(created, new Date('2026-10-28T00:00:01Z'), 24)).toBe(true);
  });
});

describe('people search helpers (ADM-04 frames)', () => {
  it('masks a phone the way the sheet draws it', () => {
    expect(maskIndianPhone('+919876543210')).toBe('+91 XXXXX X3210');
  });

  it('notices a phone typed into the name field', () => {
    expect(looksLikePhone('98765 43210')).toBe(true);
    expect(looksLikePhone('Verma')).toBe(false);
    expect(looksLikePhone('Studio 56')).toBe(false);
  });
});

describe('member-facing reason words (12 §5.5)', () => {
  it('never shows a code and falls back to a neutral phrase', () => {
    expect(reasonText('copyright_repeat')).toBe('repeated copyright complaints');
    expect(reasonText('unknown_code')).toBe('a review by our team');
    for (const code of ['spam', 'abuse', 'fake', 'fake_identity', 'other']) {
      expect(reasonText(code)).not.toMatch(/_|banned|violation/);
    }
  });
});
