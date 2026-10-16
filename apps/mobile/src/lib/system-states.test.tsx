import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { AppStatus, Me } from '@tatva/contracts';
import { useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppStatusGate, MAINTENANCE_RECHECK_MS } from '@/components/AppStatusGate';
import { ToastProvider } from '@/components/Overlays';
import { ForceUpdateScreen, OfflineBanner } from '@/components/States';
import { SystemNotices } from '@/components/SystemNotices';
import type * as ClientModule from '@/lib/api/client';
import { AppStatusProvider } from '@/lib/app-status';
import { OFFLINE_REASON, useOfflineGate } from '@/lib/connection';
import { formatDay, formatTime } from '@/lib/dates';
import { emitConnection } from '@/lib/testing/fixtures';
import { size } from '@/theme';

type RequestOpts = { method?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
const mockListeners = new Set<(err: { code: string }) => void>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ClientModule>('@/lib/api/client');
  return {
    ApiError: actual.ApiError,
    NetworkError: actual.NetworkError,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
    onApiError: (l: (err: { code: string }) => void) => {
      mockListeners.add(l);
      return () => mockListeners.delete(l);
    },
  };
});
const { ApiError, NetworkError } = jest.requireActual<typeof ClientModule>('@/lib/api/client');

const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
  },
}));
const mockSetMe = jest.fn();
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ setMe: mockSetMe }) }));

const status = (maintenance: Partial<AppStatus['maintenance']> = {}): AppStatus => ({
  maintenance: {
    enabled: false,
    message_key: null,
    starts_at: null,
    ends_at: null,
    ...maintenance,
  },
  server_time: '2026-10-16T08:00:00.000Z',
  min_supported_version: { android: null, ios: null },
  latest_version: { android: null, ios: null },
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

/** A screen with a draft, to prove the gate keeps it while maintenance covers the app. */
function Draft() {
  const [taps, setTaps] = useState(0);
  return (
    <Pressable accessibilityRole="button" onPress={() => setTaps((t) => t + 1)}>
      <Text>Draft kept {taps}</Text>
    </Pressable>
  );
}

function app() {
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <AppStatusProvider>
        <AppStatusGate>
          <ToastProvider>
            <Draft />
            <SystemNotices />
          </ToastProvider>
        </AppStatusGate>
      </AppStatusProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockSetMe.mockReset();
  mockListeners.clear();
});

describe('dates', () => {
  it('prints the sheet formats in India time', () => {
    expect(formatDay('2026-10-17T18:30:00.000Z')).toBe('Sun 18 Oct 2026');
    expect(formatTime('2026-10-16T11:30:00.000Z')).toBe('5:00 pm');
    expect(formatTime('2026-10-15T18:35:00.000Z')).toBe('12:05 am');
  });
});

describe('A-15 offline strip', () => {
  const wrap = () =>
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <OfflineBanner />
      </SafeAreaProvider>,
    );

  it('sits under the app bar, then reads Reconnecting and Back online, then leaves', () => {
    jest.useFakeTimers();
    try {
      wrap();
      expect(screen.queryByTestId('offline-strip')).toBeNull();
      act(() => emitConnection(false, false));
      expect(screen.getByText('You are offline')).toBeTruthy();
      expect(
        screen.getByText(
          'You can read what is already loaded. Changes are not saved until you reconnect.',
        ),
      ).toBeTruthy();
      const strip = StyleSheet.flatten(
        screen.getByTestId('offline-strip').props.style as object,
      ) as { top?: number };
      expect(strip.top).toBe(size.appBar);
      act(() => emitConnection(true, null));
      expect(screen.getByText('Reconnecting')).toBeTruthy();
      act(() => emitConnection(true, true));
      expect(screen.getByText('Back online')).toBeTruthy();
      act(() => jest.advanceTimersByTime(5000));
      expect(screen.queryByTestId('offline-strip')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives screens the write-blocking reason', () => {
    const { result } = renderHook(() => useOfflineGate());
    expect(result.current).toEqual({ disabled: false, reason: undefined });
    act(() => emitConnection(false, false));
    expect(result.current).toEqual({ disabled: true, reason: OFFLINE_REASON });
    expect(OFFLINE_REASON).toBe('You are offline');
  });
});

describe('A-15 full screen at launch', () => {
  it('no response: Try again, "Trying again", then the still-offline line', async () => {
    let fail: (e: unknown) => void = () => undefined;
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    app();
    act(() => emitConnection(false, false));
    expect(await screen.findByText("We can't reach Tatva right now.")).toBeTruthy();
    expect(
      screen.getByText('Check your connection and try again. Nothing you have done has been lost.'),
    ).toBeTruthy();
    expect(screen.getByText('Code: NETWORK')).toBeTruthy();
    mockRequest.mockImplementationOnce(() => new Promise((_r, j) => (fail = j)));
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Trying again')).toBeTruthy();
    await act(async () => {
      fail(new NetworkError('r', false));
      await Promise.resolve();
    });
    expect(
      await screen.findByText(
        'Still offline. We will reconnect automatically when your connection is back.',
      ),
    ).toBeTruthy();
    // Reconnects by itself when the connection returns.
    mockRequest.mockResolvedValue(status());
    await act(async () => {
      emitConnection(true, true);
      await Promise.resolve();
    });
    expect(await screen.findByText('Draft kept 0')).toBeTruthy();
  });

  it('device online but Tatva not responding: variant C', async () => {
    mockRequest.mockRejectedValueOnce(new NetworkError('r', true));
    app();
    expect(
      await screen.findByText(
        "We can't reach Tatva. Your connection may be slow or blocked. Try again in a moment.",
      ),
    ).toBeTruthy();
  });

  it('a lost connection mid-session never replaces the screen', async () => {
    mockRequest.mockResolvedValueOnce(status());
    app();
    expect(await screen.findByText('Draft kept 0')).toBeTruthy();
    mockRequest.mockRejectedValue(new NetworkError('r', false));
    await act(async () => {
      mockListeners.forEach((l) => l({ code: 'MAINTENANCE' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Draft kept 0')).toBeTruthy();
    expect(screen.queryByText("We can't reach Tatva right now.")).toBeNull();
  });
});

describe('A-16 force update', () => {
  it('one action that leaves for the store, named for it', () => {
    const onUpdate = jest.fn();
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ForceUpdateScreen onUpdate={onUpdate} />
      </SafeAreaProvider>,
    );
    expect(screen.getByRole('header', { name: 'Time for an update.' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Update Tatva, opens the store' }));
    expect(onUpdate).toHaveBeenCalled();
  });

  it('no store link: no button, and the paragraph ends with the instruction', () => {
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ForceUpdateScreen />
      </SafeAreaProvider>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByText(
        /everything will be where you left it\. Open the Play Store or App Store and update Tatva\.$/,
      ),
    ).toBeTruthy();
  });

  it('the column scrolls at large text and the action stays outside it', () => {
    const { UNSAFE_getByType } = render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ForceUpdateScreen onUpdate={jest.fn()} />
      </SafeAreaProvider>,
    );
    const scroll = UNSAFE_getByType(ScrollView);
    expect(
      scroll.findAllByProps({ accessibilityLabel: 'Update Tatva, opens the store' }),
    ).toHaveLength(0);
  });
});

describe('A-23 maintenance', () => {
  it('with an end time: the time in IST; "Checking", then "Still updating"', async () => {
    mockRequest.mockResolvedValue(status({ enabled: true, ends_at: '2099-10-16T11:30:00.000Z' }));
    app();
    expect(await screen.findByText('Tatva is being updated.')).toBeTruthy();
    expect(
      screen.getByText(
        'We are making planned improvements and expect to be back by 5:00 pm IST. Your account and messages are safe.',
      ),
    ).toBeTruthy();
    let finish: (v: unknown) => void = () => undefined;
    mockRequest.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Checking')).toBeTruthy();
    await act(async () => {
      finish(status({ enabled: true, ends_at: '2099-10-16T11:30:00.000Z' }));
      await Promise.resolve();
    });
    expect(
      await screen.findByText('Still updating. We will check again in a minute.'),
    ).toBeTruthy();
  });

  it('without an end time, and unplanned (message key)', async () => {
    mockRequest.mockResolvedValueOnce(status({ enabled: true }));
    const first = app();
    expect(
      await screen.findByText(
        'We are making planned improvements. Your account and messages are safe.',
      ),
    ).toBeTruthy();
    first.unmount();
    mockRequest.mockResolvedValueOnce(status({ enabled: true, message_key: 'incident.db' }));
    app();
    expect(
      await screen.findByText(
        'We are fixing a problem and will be back as soon as we can. Nothing you have saved has been lost.',
      ),
    ).toBeTruthy();
  });

  it('re-checks every 60 seconds in the foreground', async () => {
    jest.useFakeTimers();
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    try {
      mockRequest.mockResolvedValue(status({ enabled: true }));
      app();
      await screen.findByText('Tatva is being updated.');
      const before = mockRequest.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(MAINTENANCE_RECHECK_MS);
        await Promise.resolve();
      });
      expect(mockRequest.mock.calls.length).toBe(before + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('mid-session 503 covers the screen, keeps it, and "Tatva is back." when it ends', async () => {
    mockRequest.mockResolvedValueOnce(status());
    app();
    fireEvent.press(await screen.findByText('Draft kept 0'));
    expect(screen.getByText('Draft kept 1')).toBeTruthy();
    mockRequest.mockResolvedValueOnce(status({ enabled: true }));
    await act(async () => {
      mockListeners.forEach((l) => l({ code: 'MAINTENANCE' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Tatva is being updated.')).toBeTruthy();
    // The screen underneath is still mounted with its state, hidden from assistive tech.
    expect(screen.getByText('Draft kept 1', { includeHiddenElements: true })).toBeTruthy();
    mockRequest.mockResolvedValueOnce(status());
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Tatva is back.')).toBeTruthy();
    expect(screen.getByText('Draft kept 1')).toBeTruthy();
  });
});

describe('A-17 from any write', () => {
  it('403 ACCOUNT_SUSPENDED refreshes the account and opens A-17', async () => {
    const suspended = { status: 'suspended' } as Me;
    mockRequest.mockImplementation((path: string) =>
      Promise.resolve(path === '/me' ? suspended : status()),
    );
    app();
    await screen.findByText('Draft kept 0');
    await act(async () => {
      mockListeners.forEach((l) => l(new ApiError('ACCOUNT_SUSPENDED', 403, 'r')));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/suspended'));
    expect(mockSetMe).toHaveBeenCalledWith(suspended);
  });
});
