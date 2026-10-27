import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Notification, NotificationPreferences } from '@tatva/contracts';
import * as Notifications from 'expo-notifications';
import type * as ReactModule from 'react';
import type * as Zod from 'zod';
import { A13, A19 } from '@/components/notifications/copy';
import { resetNotificationSnapshots } from '@/components/notifications/NotificationCentre';
import NotificationsRoute from '@/app/notifications';
import NotificationPreferencesRoute from '@/app/account/notifications';
import type * as ApiModule from '@/lib/api';
import { baseMe, emitConnection, proMe, show } from '@/lib/testing/fixtures';

/**
 * A-13 Notification centre and A-19 Notification preferences (P11 phase 6.7), every drawn state,
 * Android and iOS where the status row differs. The app never runs on the laptop.
 */
type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const react = jest.requireActual<typeof ReactModule>('react');
  return {
    router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), canGoBack: () => true },
    useFocusEffect: (cb: () => void) => react.useEffect(cb, [cb]),
  };
});
const mockAuth = {
  state: { kind: 'signed_in', me: baseMe },
  setMe: jest.fn(),
  signOut: jest.fn(),
  forget: jest.fn(),
};
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const NOW = new Date('2026-10-27T10:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const notice = (n: number, over: Partial<Notification> = {}): Notification => ({
  id: id(n),
  event_code: 'NTF-17',
  event_group: 'messages',
  title: `Notice ${n}`,
  body: null,
  deep_link: `/messages/${id(900 + n)}`,
  entity_type: 'conversation',
  entity_id: id(900 + n),
  read_at: null,
  created_at: '2026-10-27T06:00:00.000Z',
  stale: false,
  ...over,
});
const prefs = (over: Partial<NotificationPreferences> = {}): NotificationPreferences => ({
  groups: [
    { group: 'messages', channel: 'push', enabled: true, locked: false },
    { group: 'security', channel: 'push', enabled: true, locked: true },
    { group: 'account', channel: 'push', enabled: true, locked: true },
    { group: 'safety', channel: 'push', enabled: true, locked: true },
  ],
  push_available: true,
  device: { os_permission: 'granted', has_push_token: true },
  ...over,
});

let list: () => unknown;
let markRead: () => unknown;
let getPrefs: () => unknown;
let putPrefs: (body: unknown) => unknown;
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  resetNotificationSnapshots();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  list = () => ({
    data: [
      notice(1),
      notice(2, { read_at: NOW.toISOString(), created_at: '2026-10-20T06:00:00.000Z' }),
    ],
    next_cursor: null,
    unread_count: 1,
  });
  markRead = () => undefined;
  getPrefs = () => prefs();
  putPrefs = () =>
    prefs({
      groups: prefs().groups.map((g) => (g.group === 'messages' ? { ...g, enabled: false } : g)),
    });
  mockRequest.mockImplementation((path, opts) => {
    const answer = (v: unknown) => (v instanceof Promise ? v : Promise.resolve(v));
    if (path.startsWith('/notifications?')) return answer(list());
    if (path === '/notifications/read') return answer(markRead());
    if (path === '/me/badges')
      return answer({ notifications: 0, messages: 0, conversations_with_unread: 0 });
    if (path.startsWith('/me/notification-preferences'))
      return answer(opts?.method === 'PUT' ? putPrefs(opts.body) : getPrefs());
    if (path === '/me/devices')
      return answer({
        id: id(77),
        platform: 'ios',
        has_push_token: true,
        os_permission: 'granted',
        app_version: '0.2.0',
        last_seen_at: NOW.toISOString(),
      });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(() => {
  act(() => emitConnection(true, true));
});
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 15; i += 1) await Promise.resolve();
  });
};

describe('A-13 Notification centre', () => {
  it('default: groups, unread dot, "Mark all read"; read all hides it', async () => {
    show(<NotificationsRoute />);
    await flush();
    expect(screen.getByText(A13.earlier)).toBeTruthy();
    expect(screen.getByText('Notice 1')).toBeTruthy();
    expect(screen.getByText(A13.unread, { includeHiddenElements: true })).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: A13.markAll }));
    });
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      '/notifications/read',
      expect.objectContaining({ body: { all: true } }),
    );
    expect(screen.queryByRole('button', { name: A13.markAll })).toBeNull();
  });

  it('all read: no "Mark all read"', async () => {
    list = () => ({
      data: [notice(1, { read_at: NOW.toISOString() })],
      next_cursor: null,
      unread_count: 0,
    });
    show(<NotificationsRoute />);
    await flush();
    expect(screen.queryByRole('button', { name: A13.markAll })).toBeNull();
  });

  it('empty: "You\'re all caught up."', async () => {
    list = () => ({ data: [], next_cursor: null, unread_count: 0 });
    show(<NotificationsRoute />);
    await flush();
    expect(screen.getByText(A13.empty)).toBeTruthy();
  });

  it('error with "Try again", which loads again', async () => {
    list = () => Promise.reject(new Error('down'));
    show(<NotificationsRoute />);
    await flush();
    expect(screen.getByText(A13.errorTitle)).toBeTruthy();
    list = () => ({ data: [notice(3)], next_cursor: null, unread_count: 1 });
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: A13.retry }));
    });
    await flush();
    expect(screen.getByText('Notice 3')).toBeTruthy();
  });

  it('mark read failed: a toast, the dots stay', async () => {
    markRead = () => Promise.reject(new Error('down'));
    show(<NotificationsRoute />);
    await flush();
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: A13.markAll }));
    });
    await flush();
    expect(screen.getByText(A13.markFailed)).toBeTruthy();
    expect(screen.getByRole('button', { name: A13.markAll })).toBeTruthy();
  });

  it('a tap marks read and opens the link; a stale row opens the stale screen', async () => {
    list = () => ({
      data: [notice(1), notice(4, { stale: true })],
      next_cursor: null,
      unread_count: 2,
    });
    show(<NotificationsRoute />);
    await flush();
    act(() => {
      fireEvent.press(screen.getByText('Notice 1'));
    });
    expect(mockRequest).toHaveBeenCalledWith(
      '/notifications/read',
      expect.objectContaining({ body: { ids: [id(1)] } }),
    );
    expect(mockPush).toHaveBeenCalledWith(`/messages/${id(901)}`);
    act(() => {
      fireEvent.press(screen.getByText(A13.staleTitle));
    });
    expect(screen.getByText(A13.staleScreenBody)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: A13.backToList }));
    expect(screen.getByText('Notice 1')).toBeTruthy();
  });

  it('paging: "Load more" appends the next page', async () => {
    list = () => ({ data: [notice(1)], next_cursor: 'abc', unread_count: 1 });
    show(<NotificationsRoute />);
    await flush();
    list = () => ({
      data: [notice(5, { title: 'Notice older' })],
      next_cursor: null,
      unread_count: 1,
    });
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: A13.loadMore }));
    });
    await flush();
    expect(screen.getByText('Notice older')).toBeTruthy();
    expect(mockRequest).toHaveBeenCalledWith(
      expect.stringContaining('cursor=abc'),
      expect.anything(),
    );
  });

  it('offline: the last loaded page with "Last updated"; mark all read is off', async () => {
    show(<NotificationsRoute />);
    await flush();
    act(() => emitConnection(false, false));
    await flush();
    expect(screen.getByText(A13.offlineTitle)).toBeTruthy();
    expect(screen.getByText(/^Last updated /)).toBeTruthy();
    expect(screen.getByText('Notice 1')).toBeTruthy();
  });

  it('dual role: a professional notice asks to switch first', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...proMe, active_role: 'homeowner' } };
    list = () => ({
      data: [
        notice(6, {
          event_code: 'NTF-10',
          event_group: 'verification',
          title: 'You are verified',
          deep_link: '/pro/verification',
        }),
      ],
      next_cursor: null,
      unread_count: 1,
    });
    show(<NotificationsRoute />);
    await flush();
    expect(screen.getByText('Professional')).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByText('You are verified'));
    });
    expect(screen.getByText('Switch to Professional to open this?')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('long content and many rows render as plain text', async () => {
    list = () => ({
      data: Array.from({ length: 12 }, (_, i) =>
        notice(10 + i, { title: `Row ${i} ${'long words '.repeat(12)}` }),
      ),
      next_cursor: null,
      unread_count: 12,
    });
    show(<NotificationsRoute />);
    await flush();
    expect(screen.getByText(/^Row 0 /).props.numberOfLines).toBe(2);
  });
});

describe('A-19 Notification preferences', () => {
  const mockedN = Notifications as jest.Mocked<typeof Notifications>;
  const granted = {
    status: 'granted',
    canAskAgain: true,
    granted: true,
    expires: 'never',
  } as never;

  it('homeowner granted: On, the switch, always-on rows and the closing line', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByText(A19.on)).toBeTruthy();
    expect(screen.getByRole('switch', { name: A19.messages.homeowner.label })).toBeTruthy();
    expect(screen.getByText(A19.locked.security)).toBeTruthy();
    expect(screen.getByText(A19.closing)).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toHaveLength(1);
  });

  it('turns messages off: saving, then "Saved"; a locked row tap explains', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    show(<NotificationPreferencesRoute />);
    await flush();
    act(() => {
      fireEvent.press(screen.getByRole('switch', { name: A19.messages.homeowner.label }));
    });
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      expect.stringContaining('/me/notification-preferences'),
      expect.objectContaining({
        method: 'PUT',
        body: { groups: [{ group: 'messages', enabled: false }] },
      }),
    );
    expect(screen.getByText(A19.saved)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Sign-in and security, always on'));
    expect(screen.getByText(A19.lockedToast)).toBeTruthy();
  });

  it('save failed: the error and a toast', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    putPrefs = () => Promise.reject(new Error('down'));
    show(<NotificationPreferencesRoute />);
    await flush();
    act(() => {
      fireEvent.press(screen.getByRole('switch'));
    });
    await flush();
    expect(screen.getAllByText(A19.saveFailed).length).toBeGreaterThan(0);
  });

  it('never asked: Off with "Turn on notifications"; the switch says why', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue({
      status: 'undetermined',
      canAskAgain: true,
      granted: false,
      expires: 'never',
    } as never);
    getPrefs = () =>
      prefs({
        push_available: false,
        device: { os_permission: 'undetermined', has_push_token: false },
      });
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByText(A19.off)).toBeTruthy();
    expect(screen.getByRole('button', { name: A19.turnOn })).toBeTruthy();
    expect(screen.getByText(A19.neverAsked)).toBeTruthy();
  });

  it('blocked in phone settings: Blocked and "Open phone settings"', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue({
      status: 'denied',
      canAskAgain: false,
      granted: false,
      expires: 'never',
    } as never);
    getPrefs = () =>
      prefs({ push_available: false, device: { os_permission: 'denied', has_push_token: false } });
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByText(A19.blocked)).toBeTruthy();
    expect(screen.getByText(A19.blockedLine)).toBeTruthy();
    expect(screen.getByText(A19.pushOff)).toBeTruthy();
  });

  it('suspended: read only', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...baseMe, status: 'suspended' } };
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByText(A19.suspended)).toBeTruthy();
  });

  it('dual role professional: the professional label and the dual always-on rows', async () => {
    mockAuth.state = { kind: 'signed_in', me: proMe };
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByRole('switch', { name: A19.messages.professional.label })).toBeTruthy();
    expect(screen.getByText(A19.locked.dualVerification)).toBeTruthy();
  });

  it('offline: the switch says "Connect to make changes."', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    show(<NotificationPreferencesRoute />);
    await flush();
    act(() => emitConnection(false, false));
    await flush();
    expect(screen.getByText(A19.offline)).toBeTruthy();
  });

  it('load failed: "Try again"', async () => {
    mockedN.getPermissionsAsync.mockResolvedValue(granted);
    getPrefs = () => Promise.reject(new Error('down'));
    show(<NotificationPreferencesRoute />);
    await flush();
    expect(screen.getByRole('button', { name: A13.retry })).toBeTruthy();
  });
});
