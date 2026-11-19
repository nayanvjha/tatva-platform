import { describe, expect, it } from 'vitest';
import { EXTRA_MESSAGE_KINDS, MessageKind, PlanCardPayload } from './conversations';
import { ERROR_STATUS } from './errors';
import { SERVER_EVENT_ACTOR, SERVER_EVENT_ENTITY, SERVER_EVENT_PROPS } from './events';
import {
  CreatePlanReply,
  CreatePlanThread,
  PlanCommentAnchor,
  PLAN_COMMENT_MAX,
} from './plan-comment';
import {
  CreatePlanShare,
  InvitePlanMember,
  PLAN_SHARE_EXPIRY_DAYS,
  PlanShareToken,
  SendPlanToConversation,
  SharedPlan,
} from './plan-share';
import { ReportTarget } from './safety';

const id = '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e';

describe('plan sharing contracts (BF-140, DS-059)', () => {
  it('takes a 43 character base64url token only', () => {
    expect(PlanShareToken.safeParse('A'.repeat(43)).success).toBe(true);
    expect(PlanShareToken.safeParse('A'.repeat(42)).success).toBe(false);
    expect(PlanShareToken.safeParse(`${'A'.repeat(42)}=`).success).toBe(false);
  });

  it('offers 7 days, 30 days (the default) and until stopped', () => {
    expect(CreatePlanShare.parse({}).expiry).toBe('30_days');
    expect(PLAN_SHARE_EXPIRY_DAYS).toEqual({ '7_days': 7, '30_days': 30, never: null });
    expect(CreatePlanShare.safeParse({ expiry: '365_days' }).success).toBe(false);
  });

  it('never lets an owner role be given by invitation', () => {
    expect(InvitePlanMember.safeParse({ phone: '9812345670', role: 'editor' }).success).toBe(true);
    expect(InvitePlanMember.safeParse({ phone: '9812345670', role: 'owner' }).success).toBe(false);
  });

  it('keeps the shared read free of owner identity and history', () => {
    const keys = Object.keys(SharedPlan.shape).sort();
    expect(keys).toEqual(
      ['findings', 'ladder', 'scene', 'status', 'title', 'updated_at', 'version'].sort(),
    );
  });

  it('answers every shared-read failure with one 404 code', () => {
    expect(ERROR_STATUS.PLAN_SHARE_NOT_FOUND).toBe(404);
    expect(ERROR_STATUS.PLAN_COMMENT_EDIT_CLOSED).toBe(409);
    expect(ERROR_STATUS.PLAN_SEND_TARGET_INVALID).toBe(422);
  });
});

describe('plan comment contracts (BF-140, DS-060)', () => {
  it('anchors to an element, a point or the plan', () => {
    for (const anchor of [
      { kind: 'element', element_kind: 'room', element_id: 'r1' },
      { kind: 'point', x_mm: 1200, y_mm: 3400, level_id: 'L0' },
      { kind: 'plan' },
    ])
      expect(PlanCommentAnchor.safeParse(anchor).success).toBe(true);
    expect(PlanCommentAnchor.safeParse({ kind: 'element', element_kind: 'roof' }).success).toBe(
      false,
    );
  });

  it('keeps a body to 1 to 2,000 characters and mentions to people ids', () => {
    expect(CreatePlanReply.safeParse({ body: ' ' }).success).toBe(false);
    expect(CreatePlanReply.safeParse({ body: 'x'.repeat(PLAN_COMMENT_MAX + 1) }).success).toBe(
      false,
    );
    expect(
      CreatePlanThread.parse({ anchor: { kind: 'plan' }, body: 'Pooja room here' }).mentions,
    ).toEqual([]);
    expect(CreatePlanReply.safeParse({ body: 'Yes', mentions: ['someone'] }).success).toBe(false);
  });

  it('adds plan_comment as a report target', () => {
    expect(ReportTarget.options).toContain('plan_comment');
  });
});

describe('the plan card and send (BF-140, DS-061)', () => {
  it('adds plan as an extra message kind with a snapshot card and no scene', () => {
    expect(MessageKind.options).toContain('plan');
    expect(EXTRA_MESSAGE_KINDS).toContain('plan');
    const card = {
      type: 'plan',
      plan_id: id,
      share_id: id,
      title: 'Our home',
      version: 3,
      rooms_count: 6,
      carpet_area_m2: 92.5,
      status: 'rule_checked',
      shared: true,
      current_version: 4,
    };
    expect(PlanCardPayload.safeParse(card).success).toBe(true);
    expect(PlanCardPayload.safeParse({ ...card, scene: {} }).success).toBe(false);
  });

  it('screens nothing itself but bounds the covering note', () => {
    expect(SendPlanToConversation.safeParse({ conversation_id: id }).success).toBe(true);
    expect(
      SendPlanToConversation.safeParse({ conversation_id: id, note: 'x'.repeat(301) }).success,
    ).toBe(false);
  });
});

describe('BF-140 events: plan_ prefix and no content (section 7 item 11)', () => {
  const names = [
    'plan_share_link_created',
    'plan_share_link_revoked',
    'plan_member_invited',
    'plan_comment_created',
    'plan_sent_to_professional',
  ] as const;
  it('registers each with a plan_ name, a plan_id entity and a user actor', () => {
    for (const n of names) {
      expect(n.startsWith('plan_')).toBe(true);
      expect(SERVER_EVENT_ENTITY[n]).toBe('plan_id');
      expect(SERVER_EVENT_ACTOR[n]).toBe('user');
    }
  });
  it('carries ids, enums and flags only: no title, phone, token, body or text prop', () => {
    for (const n of names) {
      const keys = Object.keys(
        (SERVER_EVENT_PROPS[n] as unknown as { shape: Record<string, unknown> }).shape,
      );
      for (const k of keys)
        expect(k).toMatch(/^(plan_id|conversation_id|expiry|role|pending_account|anchor|reply)$/);
      expect(
        SERVER_EVENT_PROPS[n].safeParse({ plan_id: id, body: 'Call 9812345670' }).success,
      ).toBe(false);
    }
  });
});
