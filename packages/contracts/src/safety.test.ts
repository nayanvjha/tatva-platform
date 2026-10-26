import { describe, expect, it } from 'vitest';
import { SERVER_EVENT_PROPS } from './events';
import {
  BlockCreated,
  CreateBlock,
  CreateReport,
  REPORT_NOTE_MAX,
  ReportCreated,
  SafetyLimitsSetting,
} from './safety';

const uuid = () => crypto.randomUUID();
const now = '2026-10-25T10:00:00.000Z';

describe('safety contracts (P10)', () => {
  it('parses the seeded limits.safety', () => {
    expect(
      SafetyLimitsSetting.safeParse({
        reports_per_day: 10,
        blocks_per_day: 20,
        auto_hide_distinct_reporters: 3,
        copyright_strikes_to_suspend_publishing: 2,
      }).success,
    ).toBe(true);
    expect(
      SafetyLimitsSetting.safeParse({
        reports_per_day: 10,
        blocks_per_day: 20,
        auto_hide_distinct_reporters: 1,
        copyright_strikes_to_suspend_publishing: 2,
      }).success,
    ).toBe(false);
  });

  it('needs exactly one block target (08 line 2003)', () => {
    expect(CreateBlock.safeParse({ user_id: uuid() }).success).toBe(true);
    expect(
      CreateBlock.safeParse({ professional_id: uuid(), source_screen_id: 'H-32' }).success,
    ).toBe(true);
    expect(CreateBlock.safeParse({}).success).toBe(false);
    expect(CreateBlock.safeParse({ user_id: uuid(), professional_id: uuid() }).success).toBe(false);
    expect(CreateBlock.safeParse({ user_id: uuid(), reason: 'spam' }).success).toBe(false);
    const blocked = {
      user_id: uuid(),
      display_name: 'Former member',
      is_professional: false,
      avatar: null,
      blocked_at: now,
    };
    expect(
      BlockCreated.safeParse({
        blocked_user_id: blocked.user_id,
        created_at: now,
        blocked_user: blocked,
      }).success,
    ).toBe(true);
    expect(
      BlockCreated.safeParse({
        blocked_user_id: blocked.user_id,
        created_at: now,
        blocked_user: { ...blocked, phone: '+919800000000' },
      }).success,
    ).toBe(false);
  });

  it('checks report targets, the note and the cut context (SRS rules 10 to 13, D-P10-02)', () => {
    const base = { target_type: 'message', target_id: uuid(), reason: 'spam' } as const;
    expect(CreateReport.safeParse(base).success).toBe(true);
    expect(
      CreateReport.safeParse({ target_type: 'user', professional_id: uuid(), reason: 'fake' })
        .success,
    ).toBe(true);
    expect(
      CreateReport.safeParse({ target_type: 'message', professional_id: uuid(), reason: 'fake' })
        .success,
    ).toBe(false);
    expect(CreateReport.safeParse({ ...base, professional_id: uuid() }).success).toBe(false);
    expect(CreateReport.safeParse({ ...base, reason: 'other' }).success).toBe(false);
    expect(CreateReport.safeParse({ ...base, reason: 'other', note: '   ' }).success).toBe(false);
    expect(
      CreateReport.safeParse({ ...base, reason: 'other', note: 'Asked for money' }).success,
    ).toBe(true);
    expect(CreateReport.safeParse({ ...base, note: 'x'.repeat(REPORT_NOTE_MAX) }).success).toBe(
      true,
    );
    expect(CreateReport.safeParse({ ...base, note: 'x'.repeat(REPORT_NOTE_MAX + 1) }).success).toBe(
      false,
    );
    expect(CreateReport.safeParse({ ...base, context: {} }).success).toBe(true);
    expect(CreateReport.safeParse({ ...base, context: { consultation_id: uuid() } }).success).toBe(
      false,
    );
    // MB-6 (D-MB6-01): boards became a report target once P10 had landed.
    expect(CreateReport.safeParse({ ...base, target_type: 'board' }).success).toBe(true);
    expect(CreateReport.safeParse({ ...base, target_type: 'idea' }).success).toBe(false);
    expect(ReportCreated.safeParse({ report_id: uuid(), status: 'open' }).success).toBe(true);
  });

  it('keeps safety events free of ids of other people and of text (13 §2.3.7)', () => {
    const { block_created, block_removed, report_created } = SERVER_EVENT_PROPS;
    expect(
      block_created.safeParse({ source_screen_id: 'M-02', blocker_role: 'homeowner' }).success,
    ).toBe(true);
    expect(
      block_created.safeParse({
        source_screen_id: 'M-02',
        blocker_role: 'homeowner',
        blocked_user_id: uuid(),
      }).success,
    ).toBe(false);
    expect(block_removed.safeParse({}).success).toBe(true);
    expect(block_removed.safeParse({ user_id: uuid() }).success).toBe(false);
    const report = {
      report_id: uuid(),
      target_type: 'message',
      reason: 'abuse',
      has_note: true,
      source_screen_id: 'M-02',
    };
    expect(report_created.safeParse(report).success).toBe(true);
    expect(report_created.safeParse({ ...report, note: 'Called me names' }).success).toBe(false);
    expect(report_created.safeParse({ ...report, target_id: uuid() }).success).toBe(false);
    expect(report_created.safeParse({ ...report, source_screen_id: 'free text' }).success).toBe(
      false,
    );
  });
});
