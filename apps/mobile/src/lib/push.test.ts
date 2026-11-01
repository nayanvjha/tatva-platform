import { PUSH_LINK_ROUTES } from '@tatva/core';
import * as Notifications from 'expo-notifications';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Platform } from 'react-native';
import { api } from './api';
import { notificationsApi } from './notifications';
import {
  bannerFor,
  minutesSince,
  planTap,
  registerDevice,
  setOpenThread,
  setupChannels,
  shouldOfferA08,
  unregisterDevice,
} from './push';

/**
 * Push on the phone (P11 6.6), every flow on Android and on iPhone. The native modules are the
 * jest.setup.ts mocks; nothing runs on a device or a simulator (founder rule).
 */
const mocked = Notifications as jest.Mocked<typeof Notifications>;
const DEVICE = {
  id: '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
  platform: 'android' as const,
  has_push_token: true,
  os_permission: 'granted' as const,
  app_version: '0.3.0',
  last_seen_at: '2026-10-27T10:00:00.000Z',
};

function onPlatform(os: 'android' | 'ios', version: number, run: () => Promise<void> | void) {
  const original = { os: Platform.OS, version: Platform.Version };
  Object.defineProperty(Platform, 'OS', { get: () => os, configurable: true });
  Object.defineProperty(Platform, 'Version', { get: () => version, configurable: true });
  const restore = () => {
    Object.defineProperty(Platform, 'OS', { get: () => original.os, configurable: true });
    Object.defineProperty(Platform, 'Version', { get: () => original.version, configurable: true });
  };
  return Promise.resolve(run()).finally(restore);
}

const granted = { status: 'granted', canAskAgain: true, granted: true, expires: 'never' };
const undetermined = {
  status: 'undetermined',
  canAskAgain: true,
  granted: false,
  expires: 'never',
};

let register: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  register = jest
    .spyOn(notificationsApi, 'registerDevice')
    .mockImplementation((b) =>
      Promise.resolve({ ...DEVICE, platform: b.platform, has_push_token: Boolean(b.push_token) }),
    );
});

describe('channels (D-P11-23)', () => {
  it('are made on Android only', async () => {
    await onPlatform('android', 34, setupChannels);
    expect(mocked.setNotificationChannelAsync.mock.calls.map((c) => c[0])).toEqual([
      'messages',
      'account',
      'general',
    ]);
    mocked.setNotificationChannelAsync.mockClear();
    await onPlatform('ios', 17, setupChannels);
    expect(mocked.setNotificationChannelAsync).not.toHaveBeenCalled();
  });
});

describe('registration (C-27)', () => {
  it.each([
    ['android', 34],
    ['ios', 17],
  ] as const)('%s: registers without a token before permission, then with one', async (os, v) => {
    await onPlatform(os, v, async () => {
      mocked.getPermissionsAsync.mockResolvedValueOnce(undetermined as never);
      const first = await registerDevice();
      expect(register.mock.calls[0]![0]).toMatchObject({
        platform: os,
        push_token: null,
        os_permission: 'undetermined',
        app_version: '0.3.0',
        build_number: '6',
      });
      expect(first?.hasToken).toBe(false);
      mocked.getPermissionsAsync.mockResolvedValueOnce(granted as never);
      const second = await registerDevice();
      expect(register.mock.calls[1]![0]).toMatchObject({
        push_token: 'ExponentPushToken[test-jest]',
        os_permission: 'granted',
      });
      expect(second?.hasToken).toBe(true);
      // The same installation id both times.
      expect(register.mock.calls[0]![0].installation_id).toBe(
        register.mock.calls[1]![0].installation_id,
      );
    });
  });

  it('registers with no token when the push service cannot give one (no FCM file, no APNs key)', async () => {
    mocked.getPermissionsAsync.mockResolvedValueOnce(granted as never);
    mocked.getExpoPushTokenAsync.mockRejectedValueOnce(new Error('no credentials'));
    await registerDevice();
    expect(register.mock.calls[0]![0]).toMatchObject({
      push_token: null,
      os_permission: 'granted',
    });
  });

  it('a token refresh re-registers with the new token', async () => {
    mocked.getPermissionsAsync.mockResolvedValueOnce(granted as never);
    await registerDevice('ExponentPushToken[test-new]');
    expect(register.mock.calls[0]![0].push_token).toBe('ExponentPushToken[test-new]');
  });

  it('a failed registration is quiet and retried on the next launch', async () => {
    register.mockRejectedValueOnce(new Error('offline'));
    await expect(registerDevice()).resolves.toBeNull();
  });

  it('sign-out removes this phone from the server', async () => {
    const del = jest.spyOn(api, 'request').mockResolvedValue(undefined);
    await registerDevice();
    await unregisterDevice();
    expect(del).toHaveBeenCalledWith(
      `/me/devices/${DEVICE.id}`,
      expect.objectContaining({ method: 'DELETE' }),
    );
    del.mockClear();
    await unregisterDevice();
    expect(del).not.toHaveBeenCalled();
    del.mockRestore();
  });
});

describe('A-08 timing (PART-6/03)', () => {
  const fresh = { shown: 0, lastNotNow: null };
  it('Android 12 and earlier never ask: notifications are on by default', () =>
    onPlatform('android', 31, () => {
      expect(shouldOfferA08('homeowner', 'undetermined', true, fresh)).toBe(false);
    }));

  it.each([
    ['android', 33],
    ['ios', 17],
  ] as const)('%s asks while undetermined; never once answered', (os, v) =>
    onPlatform(os, v, () => {
      expect(shouldOfferA08('homeowner', 'undetermined', true, fresh)).toBe(true);
      expect(shouldOfferA08('homeowner', 'granted', true, fresh)).toBe(false);
      expect(shouldOfferA08('homeowner', 'denied', false, fresh)).toBe(false);
    }),
  );

  it('homeowner: not again for 7 days after "Not now"', () =>
    onPlatform('ios', 17, () => {
      const now = new Date('2026-10-27T10:00:00Z');
      const memory = { shown: 1, lastNotNow: '2026-10-22T10:00:00Z' };
      expect(shouldOfferA08('homeowner', 'undetermined', true, memory, now)).toBe(false);
      expect(
        shouldOfferA08('homeowner', 'undetermined', true, memory, new Date('2026-10-29T10:00:01Z')),
      ).toBe(true);
    }));

  it('professional: twice at most', () =>
    onPlatform('android', 34, () => {
      expect(
        shouldOfferA08('professional', 'undetermined', true, { shown: 1, lastNotNow: 'x' }),
      ).toBe(true);
      expect(
        shouldOfferA08('professional', 'undetermined', true, { shown: 2, lastNotNow: 'x' }),
      ).toBe(false);
    }));
});

describe('receiving (P11.8-1)', () => {
  it('no banner for the thread on screen; a banner for any other', () => {
    const thread = '0b5e8a52-7c1d-4f7e-9d4a-2a1b3c4d5e6f';
    setOpenThread(thread);
    expect(bannerFor({ v: 1, n: DEVICE.id, code: 'NTF-17', link: `/messages/${thread}` })).toBe(
      false,
    );
    expect(bannerFor({ v: 1, n: DEVICE.id, code: 'NTF-17', link: '/messages/other-thread' })).toBe(
      true,
    );
    setOpenThread(null);
    expect(bannerFor({ v: 1, n: DEVICE.id, code: 'NTF-17', link: `/messages/${thread}` })).toBe(
      true,
    );
  });
});

describe('tapping (P11.8-2, DL-3, DL-6, DL-8)', () => {
  const thread = '0b5e8a52-7c1d-4f7e-9d4a-2a1b3c4d5e6f';
  const member = {
    signedIn: true,
    status: 'active' as const,
    activeRole: 'homeowner' as const,
    roles: ['homeowner' as const],
  };
  const data = (code: string, link: string | null) => ({ v: 1, n: DEVICE.id, code, link });

  it('opens a known link, the same on both platforms', async () => {
    for (const os of ['android', 'ios'] as const) {
      await onPlatform(os, os === 'ios' ? 17 : 34, () => {
        expect(planTap(data('NTF-17', `/messages/${thread}`), member)).toEqual({
          kind: 'open',
          path: `/messages/${thread}`,
          notificationId: DEVICE.id,
          code: 'NTF-17',
        });
      });
    }
  });

  it('unknown, broken and future payloads open the centre without errors', () => {
    for (const d of [
      null,
      'text',
      { v: 9, n: 'x', code: 'NTF-99', link: '/someday/new' },
      data('NTF-17', 'https://evil.example/x'),
      data('NTF-17', '//evil.example/x'),
      { v: 1, extra: { deep: true } },
    ]) {
      const plan = planTap(d, member);
      expect(plan.kind).toBe('open');
      expect(plan.kind === 'open' && plan.path).toBe('/notifications');
    }
  });

  it('signed out: sign in, then the target', () => {
    expect(planTap(data('NTF-17', `/messages/${thread}`), { ...member, signedIn: false })).toEqual({
      kind: 'sign_in',
      returnTo: `/messages/${thread}`,
    });
  });

  it('a notice for the other role asks to switch first (dual role only)', () => {
    const dual = { ...member, roles: ['homeowner' as const, 'professional' as const] };
    expect(planTap(data('NTF-10', '/pro/verification'), dual)).toMatchObject({
      kind: 'switch_role',
      to: 'professional',
      path: '/pro/verification',
    });
    expect(planTap(data('NTF-10', '/pro/verification'), member).kind).toBe('open');
  });

  it('deletion pending and consent gates win; suspended still opens', () => {
    expect(
      planTap(data('NTF-35', '/notifications'), { ...member, status: 'deletion_pending' }).kind,
    ).toBe('gated');
    expect(planTap(data('NTF-35', '/notifications'), { ...member, status: 'suspended' }).kind).toBe(
      'open',
    );
  });

  it('NTF-70 opens the store or the update screen, even signed out', () => {
    expect(planTap(data('NTF-70', '/app/update'), member)).toEqual({
      kind: 'update',
      notificationId: DEVICE.id,
    });
    expect(planTap(data('NTF-70', '/app/update'), { ...member, signedIn: false }).kind).toBe(
      'update',
    );
  });

  it('minutes since sent', () => {
    expect(minutesSince(Date.now() - 5 * 60_000)).toBe(5);
    expect(minutesSince(undefined)).toBe(0);
  });
});

describe('push links (D-P11-38)', () => {
  it('every route a push may open is a real screen file', () => {
    const appDir = join(__dirname, '..', 'app');
    for (const route of PUSH_LINK_ROUTES) {
      const file = join(appDir, `${route}.tsx`);
      const index = join(appDir, route, 'index.tsx');
      // Tab screens live in the `(tabs)` group, which Expo Router leaves out of the URL.
      const tab = join(appDir, '(tabs)', `${route}.tsx`);
      expect({ route, exists: existsSync(file) || existsSync(index) || existsSync(tab) }).toEqual({
        route,
        exists: true,
      });
    }
  });
});
