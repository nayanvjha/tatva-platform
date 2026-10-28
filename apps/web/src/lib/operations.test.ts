import type { AdminDashboard, AdminPersonRecord } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  countLine,
  historyLine,
  nameQuery,
  phoneEnding,
  seeAll,
  shortId,
  suspendedLine,
  todaySections,
  todaySentence,
  validPhone,
} from './operations';

const H = 3600;
const dash = (over: Partial<AdminDashboard> = {}): AdminDashboard => ({
  total_waiting: 0,
  oldest: null,
  verifications: { pending: 4, needs_more: 2, re_review: 1, oldest_age_s: 31 * H, over_sla: 2 },
  reports: {
    open: 2,
    in_review: 0,
    high_severity: 0,
    auto_hidden: 1,
    oldest_age_s: 6 * H,
    over_24h: 0,
  },
  held_images: { count: 1, oldest_age_s: 2 * H },
  data_requests: null,
  category_density: null,
  maintenance_enabled: false,
  failed_sections: [],
  generated_at: '2026-10-28T11:32:00.000Z',
  ...over,
});

describe('ADM-02 sentence and count lines', () => {
  it('counts what the role works and names the oldest (QA F-25: "31 h ago")', () => {
    expect(todaySentence(todaySections(dash(), 'ops'))).toBe(
      '8 items are waiting on us. The oldest is a verification from 31 h ago.',
    );
    // Support never counts verifications (D-P7-39).
    expect(todaySentence(todaySections(dash(), 'support'))).toBe(
      '3 items are waiting on us. The oldest is a report from 6 h ago.',
    );
  });

  it('has the one-item, all-clear and partial variants', () => {
    const one = dash({
      verifications: { pending: 0, needs_more: 0, re_review: 0, oldest_age_s: null, over_sla: 0 },
      reports: { ...dash().reports!, open: 1, oldest_age_s: 2 * H },
      held_images: { count: 0, oldest_age_s: null },
    });
    expect(todaySentence(todaySections(one, 'ops'))).toBe(
      '1 item is waiting on us. It is a report from 2 h ago.',
    );
    const clear = dash({
      verifications: { pending: 0, needs_more: 0, re_review: 0, oldest_age_s: null, over_sla: 0 },
      reports: { ...dash().reports!, open: 0, oldest_age_s: null },
      held_images: { count: 0, oldest_age_s: null },
    });
    expect(todaySentence(todaySections(clear, 'ops'))).toBe('All clear. Nothing is waiting on us.');
    const partial = dash({ reports: null, failed_sections: ['reports'] });
    expect(todaySentence(todaySections(partial, 'ops'))).toBe(
      'At least 6 items are waiting on us. The oldest we could load is a verification from 31 h ago.',
    );
  });

  it('writes each count line and its link', () => {
    const [v, r, held] = todaySections(dash(), 'ops');
    expect(countLine(v!)).toBe('5 pending · oldest 31 h');
    expect(countLine(r!)).toBe('2 open · oldest 6 h');
    expect(countLine(held!)).toBe('1 held · oldest 2 h');
    expect(seeAll(v!)).toBe('See all 5 in Verifications');
    expect(seeAll(held!)).toBe('See the held image in Reports');
    expect(countLine({ ...r!, count: 0 })).toBe('Nothing waiting');
  });
});

describe('ADM-04 search input', () => {
  it('sends an account id as user_id, refuses a number in the name field', () => {
    expect(nameQuery('  Verma ')).toEqual({ kind: 'name', value: 'Verma' });
    expect(nameQuery('7F3A0000-0000-4000-8000-000000000C21')).toEqual({
      kind: 'user_id',
      value: '7f3a0000-0000-4000-8000-000000000c21',
    });
    expect(nameQuery('98765 43210')).toMatchObject({ kind: 'error' });
    expect(nameQuery('a')).toMatchObject({ kind: 'error' });
  });

  it('checks a phone before any request', () => {
    expect(validPhone('98765 43210')).toBe(true);
    expect(validPhone('+91 9876543210')).toBe(true);
    expect(validPhone('98765')).toBe(false);
    expect(validPhone('12345 67890')).toBe(false);
  });
});

describe('ADM-25 lines', () => {
  it('masks with one rule and shortens ids', () => {
    expect(phoneEnding('+91 XXXXX X3210')).toBe('ending 3210');
    expect(shortId('7f3a0000-0000-4000-8000-000000000c21')).toBe('7f3a…c21');
  });

  it('writes the suspension and history lines from the record', () => {
    const history = [
      {
        action: 'suspend',
        reason_code: 'abuse' as const,
        target_type: 'user',
        created_at: '2026-10-03T06:00:00.000Z',
        staff_name: 'Meera Nair',
      },
      {
        action: 'hide',
        reason_code: 'copyright' as const,
        target_type: 'portfolio_project',
        created_at: '2026-10-05T06:00:00.000Z',
        staff_name: null,
      },
    ];
    const record = {
      account: { suspended_at: '2026-10-03T06:00:00.000Z', suspension_reason_code: 'abuse' },
      moderation_history: history,
    } as unknown as AdminPersonRecord;
    expect(suspendedLine(record)).toBe('Suspended on Sat 3 Oct 2026 by Meera Nair: abuse.');
    expect(historyLine(history[1]!)).toBe(
      'Hide · copyright · project · Mon 5 Oct 2026 · Tatva (automatic)',
    );
  });
});
