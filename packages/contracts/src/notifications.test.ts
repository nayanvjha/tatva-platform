import { describe, expect, it } from 'vitest';
import { SERVER_EVENT_PROPS } from './events';
import {
  NoticeChannelsSetting,
  NotificationPreferences,
  readPushData,
  RegisterDevice,
  PreferencesQuery,
  SetNoticeEmail,
  SmsStatusAck,
  UpdatePreferences,
  VerifyNoticeEmail,
} from './notifications';

const uuid = () => crypto.randomUUID();

describe('notification contracts (P11)', () => {
  const device = {
    installation_id: 'install-0001',
    platform: 'android',
    push_token: 'ExponentPushToken[abc]',
    os_permission: 'granted',
    app_version: '0.2.0',
    build_number: '6',
    os_version: '14',
    locale: 'en-IN',
  } as const;

  it('registers Android and iPhone, with or without a token, never the web', () => {
    expect(RegisterDevice.safeParse(device).success).toBe(true);
    expect(RegisterDevice.safeParse({ ...device, platform: 'ios', push_token: null }).success).toBe(
      true,
    );
    expect(RegisterDevice.safeParse({ ...device, platform: 'web' }).success).toBe(false);
    expect(RegisterDevice.safeParse({ ...device, push_token: 'fcm-raw-token' }).success).toBe(
      false,
    );
    expect(RegisterDevice.safeParse({ ...device, app_version: 'latest' }).success).toBe(false);
  });

  it('reads any push payload version and follows only relative links (D-P11-24)', () => {
    const n = uuid();
    expect(readPushData({ v: 1, n, code: 'NTF-17', link: '/messages/abc' })).toEqual({
      notificationId: n,
      code: 'NTF-17',
      link: '/messages/abc',
    });
    // A later version with new fields still reads; an older app ignores what it does not know.
    expect(
      readPushData({ v: 3, n, code: 'NTF-99', link: '/new/screen', extra: { a: 1 } }).link,
    ).toBe('/new/screen');
    for (const bad of [null, undefined, 'x', {}, { v: 'one' }, []])
      expect(readPushData(bad)).toEqual({ notificationId: null, code: null, link: null });
    for (const link of ['https://evil.example', '//evil.example', 'javascript:alert(1)', '/a b'])
      expect(readPushData({ v: 1, link }).link).toBeNull();
  });

  it('updates groups by name and records changes without text', () => {
    expect(
      UpdatePreferences.safeParse({ groups: [{ group: 'messages', enabled: false }] }).success,
    ).toBe(true);
    expect(UpdatePreferences.safeParse({ groups: [] }).success).toBe(false);
    expect(
      SERVER_EVENT_PROPS.notification_sent.safeParse({
        notification_id: uuid(),
        notification_key: 'NTF-17',
        channel: 'push',
        platform: 'ios',
        outcome: 'sent',
        attempt_number: 1,
        title: 'Ananya Sethi',
      }).success,
    ).toBe(false);
  });
});

describe('W4.05 email channel', () => {
  it('a push-only answer still parses; email rows and state are optional', () => {
    const push = {
      groups: [{ group: 'messages', channel: 'push', enabled: true, locked: false }],
      push_available: false,
      device: null,
    };
    expect(NotificationPreferences.safeParse(push).success).toBe(true);
    const withEmail = {
      ...push,
      groups: [
        ...push.groups,
        { group: 'messages', channel: 'email', enabled: true, locked: false },
      ],
      email_available: false,
      email: { address: 'asha@example.test', status: 'pending' },
    };
    expect(NotificationPreferences.safeParse(withEmail).success).toBe(true);
    expect(NotificationPreferences.safeParse({ ...push, email: null }).success).toBe(true);
  });

  it('a preference update without a channel is push; addresses and codes are checked', () => {
    const u = UpdatePreferences.parse({ groups: [{ group: 'messages', enabled: false }] });
    expect(u.groups[0]!.channel).toBeUndefined();
    expect(
      UpdatePreferences.safeParse({
        groups: [{ group: 'messages', channel: 'fax', enabled: true }],
      }).success,
    ).toBe(false);
    expect(SetNoticeEmail.parse({ email: '  Asha@Example.TEST ' }).email).toBe('asha@example.test');
    expect(SetNoticeEmail.safeParse({ email: 'not an address' }).success).toBe(false);
    expect(VerifyNoticeEmail.safeParse({ token: '' }).success).toBe(false);
    expect(
      NoticeChannelsSetting.safeParse({
        email: { codes: null, send_delay_min: 60, verify_token_hours: 24 },
      }).success,
    ).toBe(true);
    expect(
      NoticeChannelsSetting.safeParse({
        email: { codes: ['NTF-72'], send_delay_min: -1, verify_token_hours: 24 },
      }).success,
    ).toBe(false);
  });
});

describe('W4.06 SMS channel', () => {
  it('SMS rows, availability and the last four digits are optional; never the whole number', () => {
    const base = {
      groups: [
        { group: 'messages', channel: 'push', enabled: true, locked: false },
        { group: 'messages', channel: 'sms', enabled: false, locked: false },
      ],
      push_available: true,
      device: null,
    };
    expect(
      NotificationPreferences.safeParse({
        ...base,
        sms_available: true,
        sms: { phone_last4: '3210' },
      }).success,
    ).toBe(true);
    expect(NotificationPreferences.safeParse({ ...base, sms: null }).success).toBe(true);
    expect(
      NotificationPreferences.safeParse({ ...base, sms: { phone_last4: '+919876543210' } }).success,
    ).toBe(false);
    expect(
      UpdatePreferences.safeParse({
        groups: [{ group: 'messages', channel: 'sms', enabled: false }],
      }).success,
    ).toBe(true);
  });

  it('channels takes email, sms or both; the SMS setting part is optional and strict', () => {
    for (const c of ['email', 'sms', 'email,sms']) {
      expect(PreferencesQuery.safeParse({ channels: c }).success, c).toBe(true);
    }
    expect(PreferencesQuery.safeParse({ channels: 'sms,email' }).success).toBe(false);
    const email = { codes: null, send_delay_min: 60, verify_token_hours: 24 };
    expect(
      NoticeChannelsSetting.safeParse({ email, sms: { codes: null, send_delay_min: 15 } }).success,
    ).toBe(true);
    expect(
      NoticeChannelsSetting.safeParse({ email, sms: { codes: null, send_delay_min: 15, x: 1 } })
        .success,
    ).toBe(false);
    expect(SmsStatusAck.parse({ ok: true })).toEqual({ ok: true });
  });

  it('notification events take the sms channel', () => {
    expect(
      SERVER_EVENT_PROPS.notification_sent.safeParse({
        notification_id: uuid(),
        notification_key: 'NTF-99',
        channel: 'sms',
        outcome: 'sent',
        attempt_number: 1,
      }).success,
    ).toBe(true);
    expect(
      SERVER_EVENT_PROPS.notification_pref_changed.safeParse({
        notification_key: 'messages',
        channel: 'sms',
        enabled: false,
      }).success,
    ).toBe(true);
  });
});
