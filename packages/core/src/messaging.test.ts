import { describe, expect, it } from 'vitest';
import { validateCallLink } from './call-link';
import {
  canDecline,
  enquiryLimitResetsAt,
  enquiryOutcome,
  isFirstReply,
  readOnlyReason,
  reenquiryAfter,
  sendRefusal,
  type SendContext,
} from './conversations';
import { messagePreview, RESERVED_CARD_PREVIEWS } from './message-preview';
import {
  DECLINE_REASON_LABEL,
  ntf16DedupeKey,
  ntf16NewEnquiry,
  ntf16Push,
  ntf17DedupeKey,
  ntf17NewMessage,
  ntf18DedupeKey,
  ntf18EnquiryDeclined,
} from './messaging-notifications';
import { containsPhoneNumber, findPhoneNumbers, maskPhoneNumber } from './phone-in-text';

const HOSTS = ['meet.google.com', 'zoom.us', '*.zoom.us'];

describe('send rules (P9-PLAN §5.2, MSG-009)', () => {
  const base: SendContext = {
    status: 'active',
    side: 'homeowner',
    activeRole: 'homeowner',
    senderState: 'active',
    counterpartState: 'active',
    blocked: false,
    kind: 'text',
  };
  it.each<[string, Partial<SendContext>, ReturnType<typeof sendRefusal>]>([
    ['allowed when active', {}, null],
    ['allowed while new (the homeowner adds more)', { status: 'new' }, null],
    [
      'wrong active role',
      { activeRole: 'professional' },
      { code: 'ROLE_REQUIRED', requiredRole: 'homeowner' },
    ],
    ['no active role', { activeRole: null }, { code: 'ROLE_REQUIRED', requiredRole: 'homeowner' }],
    ['sender suspended', { senderState: 'suspended' }, { code: 'ACCOUNT_SUSPENDED' }],
    ['blocked (P10)', { blocked: true }, { code: 'BLOCKED' }],
    ['declined', { status: 'declined' }, { code: 'CONVERSATION_CLOSED', reason: 'declined' }],
    ['closed', { status: 'closed' }, { code: 'CONVERSATION_CLOSED', reason: 'closed' }],
    [
      'counterpart deleted',
      { counterpartState: 'deleted' },
      { code: 'CONVERSATION_CLOSED', reason: 'closed' },
    ],
    [
      'counterpart suspended',
      { counterpartState: 'suspended' },
      { code: 'CONVERSATION_CLOSED', reason: 'counterpart_unavailable' },
    ],
    [
      'counterpart deletion pending',
      { counterpartState: 'deletion_pending' },
      { code: 'CONVERSATION_CLOSED', reason: 'counterpart_unavailable' },
    ],
    [
      'homeowner call link',
      { kind: 'call_link' },
      { code: 'ROLE_REQUIRED', requiredRole: 'professional' },
    ],
    [
      'professional call link',
      { kind: 'call_link', side: 'professional', activeRole: 'professional' },
      null,
    ],
    [
      'suspension wins over a closed thread',
      { senderState: 'suspended', status: 'closed' },
      { code: 'ACCOUNT_SUSPENDED' },
    ],
  ])('%s', (_name, change, expected) => {
    expect(sendRefusal({ ...base, ...change })).toEqual(expected);
  });

  it('names the read-only reason the detail shows', () => {
    const ctx = {
      status: 'active' as const,
      side: 'homeowner' as const,
      senderState: 'active' as const,
      counterpartState: 'active' as const,
      blocked: false,
    };
    expect(readOnlyReason(ctx)).toBeNull();
    expect(readOnlyReason({ ...ctx, status: 'declined' })).toBe('declined');
    expect(readOnlyReason({ ...ctx, senderState: 'suspended' })).toBe('account_suspended');
    expect(readOnlyReason({ ...ctx, counterpartState: 'deleted' })).toBe('closed');
    expect(readOnlyReason({ ...ctx, counterpartState: 'suspended' })).toBe(
      'counterpart_unavailable',
    );
  });

  it('lets only the professional decline a new enquiry', () => {
    expect(canDecline('new', 'professional')).toBe(true);
    expect(canDecline('active', 'professional')).toBe(false);
    expect(canDecline('new', 'homeowner')).toBe(false);
  });

  it('accepts the enquiry with the first professional text, not a call link (D-P12-03)', () => {
    expect(isFirstReply('new', 'professional', 'text', null)).toBe(true);
    expect(isFirstReply('new', 'professional', 'call_link', null)).toBe(false);
    expect(isFirstReply('new', 'homeowner', 'text', null)).toBe(false);
    expect(isFirstReply('active', 'professional', 'text', new Date())).toBe(false);
  });
});

describe('enquiry outcome and windows (ENQUIRY-003, 004, 007)', () => {
  const now = new Date('2026-10-25T10:00:00Z');
  it('creates, appends, refuses inside the wait and reopens after it', () => {
    expect(enquiryOutcome(null, now, 30)).toEqual({ action: 'create' });
    expect(enquiryOutcome({ status: 'active', declinedAt: null }, now, 30)).toEqual({
      action: 'append',
    });
    expect(enquiryOutcome({ status: 'closed', declinedAt: null }, now, 30)).toEqual({
      action: 'refuse',
      reason: 'closed',
      reenquiryAfter: null,
    });
    const declinedAt = new Date('2026-10-01T10:00:00Z');
    expect(enquiryOutcome({ status: 'declined', declinedAt }, now, 30)).toEqual({
      action: 'refuse',
      reason: 'declined',
      reenquiryAfter: new Date('2026-10-31T10:00:00Z'),
    });
    expect(
      enquiryOutcome({ status: 'declined', declinedAt }, new Date('2026-10-31T10:00:00Z'), 30),
    ).toEqual({
      action: 'reopen',
    });
    expect(reenquiryAfter(declinedAt, 0)).toEqual(declinedAt);
  });

  it('resets the limit when the oldest enquiry in the rolling day leaves it (MVP-D-060)', () => {
    const times = [
      new Date('2026-10-24T09:00:00Z'), // outside the window
      new Date('2026-10-24T12:00:00Z'),
      new Date('2026-10-25T08:00:00Z'),
    ];
    expect(enquiryLimitResetsAt(times, now)).toEqual(new Date('2026-10-25T12:00:00Z'));
  });
});

describe('phone numbers in text (UT-13, MSG-015)', () => {
  it.each([
    'Call me on 9876543210',
    'My number is +91 98765 43210.',
    'whatsapp 98765-43210 please',
    '(+91) 987 654 3210',
    '098765 43210',
    '91 9876543210',
    '98765.43210',
  ])('finds a number in "%s"', (text) => {
    expect(containsPhoneNumber(text)).toBe(true);
  });

  it.each([
    'Budget is 12,00,000 for the kitchen',
    'Rs 4500000 total',
    'Sector 56, Gurugram 122011',
    'We moved in 2019 and want it done by 15-03-2027',
    'Room is 12 x 14 ft, 3 BHK',
    'Order 12345678901234',
    'Flat 5432109876A',
    'Between 10 - 12 days',
    '1234567890',
  ])('ignores "%s"', (text) => {
    expect(containsPhoneNumber(text)).toBe(false);
  });

  it('reports positions and masks for the notice', () => {
    const [m] = findPhoneNumbers('Hi, 98765 43210 is mine');
    expect(m).toMatchObject({ start: 4, text: '98765 43210' });
    expect(maskPhoneNumber(m!.text)).toBe('98••• ••210');
  });
});

describe('call-link validation (UT-12, SEC-07)', () => {
  it.each([
    ['https://meet.google.com/abc-defg-hij', 'Google Meet'],
    ['https://zoom.us/j/123456789?pwd=abc', 'Zoom'],
    ['https://us02web.zoom.us/j/8812345678?pwd=Xy', 'Zoom'],
    ['  HTTPS://MEET.GOOGLE.COM/abc-defg-hij  ', 'Google Meet'],
  ])('accepts %s', (url, label) => {
    const r = validateCallLink(url, HOSTS);
    expect(r).toMatchObject({ ok: true, hostLabel: label });
  });

  it.each([
    ['http://meet.google.com/abc', 'https_only'],
    ['javascript:alert(1)', 'https_only'],
    ['data:text/html,hi', 'https_only'],
    ['meet.google.com/abc', 'not_a_url'],
    ['https://user:pw@meet.google.com/abc', 'userinfo'],
    ['https://meet.google.com@evil.com/abc', 'userinfo'],
    ['https://evil.com\\@meet.google.com/abc', 'host_not_allowed'],
    ['https://meet.google.com:8443/abc', 'port'],
    ['https://142.250.183.14/abc', 'ip_literal'],
    ['https://2130706433/abc', 'ip_literal'],
    ['https://0x7f.0.0.1/abc', 'ip_literal'],
    ['https://[::1]/abc', 'ip_literal'],
    ['https://meet.google.com./abc', 'trailing_dot'],
    ['https://meet.google.com/' + 'a'.repeat(480), 'too_long'],
    ['https://zoom.us.evil.com/j/1', 'host_not_allowed'],
    ['https://meet.google.com.evil.io/abc', 'host_not_allowed'],
    ['https://evilzoom.us/j/1', 'host_not_allowed'],
    ['https://xn--zom-0ma.us/j/1', 'host_not_allowed'],
    ['https://zoöm.us/j/1', 'host_not_allowed'],
    ['https://sub.meet.google.com/abc', 'host_not_allowed'],
    ['https://wa.me/919876543210', 'host_not_allowed'],
  ])('refuses %s (%s)', (url, rule) => {
    expect(validateCallLink(url, HOSTS)).toEqual({ ok: false, rule });
  });

  it('decodes a percent-encoded host to the real host before checking it', () => {
    expect(validateCallLink('https://m%65et.google.com/abc', HOSTS)).toMatchObject({
      ok: true,
      host: 'meet.google.com',
      url: 'https://meet.google.com/abc',
    });
  });

  it('never allows wa.me even when configured', () => {
    expect(validateCallLink('https://wa.me/919876543210', ['wa.me'])).toEqual({
      ok: false,
      rule: 'host_not_allowed',
    });
  });
});

describe('messaging notifications (11 §4.5)', () => {
  it('carries names and labels, never text or notes', () => {
    expect(ntf16NewEnquiry('Ritu', 'c1')).toMatchObject({
      code: 'NTF-16',
      group: 'messages',
      title: 'New enquiry from Ritu.',
      deepLink: '/messages/c1',
    });
    expect(ntf17NewMessage('Meera Shah', 'c1').title).toBe('Meera Shah sent you a message.');
    expect(ntf18EnquiryDeclined('Meera Shah', 'fully_booked', 'c1').title).toBe(
      'Meera Shah declined your enquiry. Reason: Fully booked right now.',
    );
    expect(ntf16Push('Ritu', null, 'Sector 56').body).toBe('Open Messages to reply.');
    expect(ntf16Push('Ritu', 'Carpenter', 'Sector 56').body).toBe(
      'About Carpenter in Sector 56. Open Messages to reply.',
    );
    expect(ntf16DedupeKey('c1', 'm1')).toBe('ntf16:c1:m1');
    expect(ntf17DedupeKey('c1', 'm2')).toBe('ntf17:c1:m2');
    expect(ntf18DedupeKey('c1')).toBe('ntf18:c1');
    expect(Object.keys(DECLINE_REASON_LABEL)).toHaveLength(5);
  });
});

describe('message preview (D-P9-20, P9.13-2)', () => {
  it('previews text, call links and reserves card strings', () => {
    expect(
      messagePreview({ kind: 'text', snippet: 'Yes,\n Saturday works.', senderIsMe: true }),
    ).toBe('You: Yes, Saturday works.');
    expect(messagePreview({ kind: 'call_link', snippet: null, senderIsMe: false })).toBe(
      'Call link',
    );
    expect(messagePreview({ kind: 'system', snippet: null, senderIsMe: false })).toBeNull();
    expect(
      messagePreview({ kind: 'text', snippet: 'x', senderIsMe: false, hidden: true }),
    ).toBeNull();
    expect(
      messagePreview({ kind: 'board', snippet: null, senderIsMe: false, title: 'Living room' }),
    ).toBe('Shared a board: Living room');
    expect(messagePreview({ kind: 'board', snippet: null, senderIsMe: true, title: null })).toBe(
      'You: Shared a board',
    );
    expect(messagePreview({ kind: 'future_kind', snippet: null, senderIsMe: false })).toBeNull();
    expect(RESERVED_CARD_PREVIEWS.order()).toBe('Shared an order');
  });
});
