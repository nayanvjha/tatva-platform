import type { AdminModerationQueueItem, AdminReportCase } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { ACTION_REASONS, rowName, subjectWord, unavailableLine, whoIsTold } from './moderation';

type Q = Extract<AdminModerationQueueItem, { kind: 'report' }>;
const row = (over: Partial<Q> = {}): Q => ({
  kind: 'report',
  id: '00000000-0000-4000-8000-000000000001',
  target_type: 'message',
  target_id: '00000000-0000-4000-8000-000000000002',
  reason: 'abuse',
  severity: 'high',
  status: 'open',
  created_at: '2026-10-28T06:00:00.000Z',
  age_s: 3 * 3600,
  auto_hidden_at: null,
  open_reports_on_target: 1,
  assigned_staff: null,
  subject: { user_id: '00000000-0000-4000-8000-000000000003', role: 'professional' },
  past_sla: false,
  ...over,
});

describe('ADM-21 row words', () => {
  it('names the row as the sheet does, by role since the list carries no names', () => {
    expect(rowName(row())).toBe(
      'Message, abuse, about a professional, high severity, waiting 3 hours',
    );
    expect(
      rowName(
        row({
          target_type: 'portfolio_image',
          auto_hidden_at: 'x',
          open_reports_on_target: 3,
          past_sla: true,
        }),
      ),
    ).toBe(
      'Photo, abuse, about a professional, hidden pending review, high severity, 3 reporters, waiting 3 hours, past 24 hours',
    );
    expect(subjectWord(row({ subject: { user_id: null, role: null } }))).toBe('Former member');
    expect(
      subjectWord(row({ target_type: 'ai_output', subject: { user_id: null, role: null } })),
    ).toBe('Tatva AI');
  });
});

describe('ADM-26 decision rules', () => {
  const c = (over: Partial<AdminReportCase>): AdminReportCase =>
    ({
      allowed_actions: ['dismiss', 'hide', 'warn'],
      subject: { user_id: 'u', name: 'Rohit Bansal', role: 'professional', status: 'active' },
      target: { type: 'message' },
      ...over,
    }) as unknown as AdminReportCase;

  it('says why an action is unavailable', () => {
    expect(unavailableLine('suspend', c({}), 'support')).toBe('Requires Ops role');
    expect(
      unavailableLine(
        'hide',
        c({ allowed_actions: ['dismiss', 'warn'], target: { type: 'user' } as never }),
        'ops',
      ),
    ).toBe('A user report has no content to hide.');
    expect(
      unavailableLine(
        'warn',
        c({
          allowed_actions: ['dismiss', 'hide'],
          subject: null,
          target: { type: 'ai_output' } as never,
        }),
        'ops',
      ),
    ).toBe('No person is reported.');
    expect(
      unavailableLine(
        'suspend',
        c({ subject: { user_id: 'u', name: 'R', role: 'professional', status: 'suspended' } }),
        'ops',
      ),
    ).toBe('Already suspended');
    expect(unavailableLine('hide', c({}), 'ops')).toBeNull();
  });

  it('maps every drawn reason to an API code, never no_violation for an action', () => {
    expect(ACTION_REASONS).toHaveLength(10);
    expect(ACTION_REASONS.every((r) => r.code !== 'no_violation')).toBe(true);
  });

  it('says who is told', () => {
    expect(whoIsTold('dismiss', 'Rohit Bansal')[1]).toBe('The person reported: nothing.');
    expect(whoIsTold('warn', 'Rohit Bansal')[1]).toBe(
      'Rohit Bansal: a warning with the reason, by push and in the app.',
    );
    expect(whoIsTold('hide', null)[1]).toBe('No one else: no person is reported.');
  });
});
