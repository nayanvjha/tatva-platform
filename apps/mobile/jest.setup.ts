process.env.EXPO_PUBLIC_API_BASE_URL = 'http://127.0.0.1:4000/api/v1';
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
    setItemAsync: jest.fn((k: string, v: string) => {
      store.set(k, v);
      return Promise.resolve();
    }),
    deleteItemAsync: jest.fn((k: string) => {
      store.delete(k);
      return Promise.resolve();
    }),
  };
});

jest.mock('@react-native-community/netinfo', () => {
  let listener: ((s: { isConnected: boolean; isInternetReachable: boolean }) => void) | null = null;
  return {
    __esModule: true,
    default: {
      addEventListener: jest.fn((cb: typeof listener) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
      fetch: jest.fn(() => Promise.resolve({ isConnected: true, isInternetReachable: true })),
    },
    __emit: (s: { isConnected: boolean; isInternetReachable: boolean }) => listener?.(s),
  };
});

// P11 push: the native modules are mocked for every suite; tests drive them through these fns.
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3 },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  getPermissionsAsync: jest.fn(() =>
    Promise.resolve({ status: 'undetermined', canAskAgain: true, granted: false }),
  ),
  requestPermissionsAsync: jest.fn(() =>
    Promise.resolve({ status: 'granted', canAskAgain: true, granted: true }),
  ),
  getExpoPushTokenAsync: jest.fn(() =>
    Promise.resolve({ type: 'expo', data: 'ExponentPushToken[test-jest]' }),
  ),
  setNotificationHandler: jest.fn(),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('expo-device', () => ({ isDevice: true, osVersion: '17.5' }));
jest.mock('expo-application', () => ({
  nativeApplicationVersion: '0.3.0',
  nativeBuildVersion: '6',
}));

// A4 (D-A4-07): the gesture handler's own jest setup, and the board editor's haptics and sharing.
require('react-native-gesture-handler/jestSetup');
jest.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(() => Promise.resolve(true)),
  shareAsync: jest.fn(() => Promise.resolve()),
}));

// DS-003-B (D-DS-150): on the founder's 8 GB laptop during the full check, the first screen query
// in a file can miss the library's default 1 s wait while modules are still loading (seen in
// `verification-screens`, `home-screens`, `account-settings`). Give `findBy*` and `waitFor` 5 s.
// Tests that pass still pass as fast as before; only slow first renders get more time.
require('@testing-library/react-native').configure({ asyncUtilTimeout: 5000 });

// LIVE-03: private images load from a signed link the server hands out as data. Suites get a fake
// link at once; `private-link.test.ts` checks the real fetch with `jest.requireActual`.
jest.mock('@/lib/private-link-fetch', () => ({
  fetchPrivateLink: jest.fn((fileId: string, variant: string) =>
    Promise.resolve({
      url: `https://storage.test/files/${fileId}/${variant}.jpg`,
      expiresAt: Date.now() + 300_000,
    }),
  ),
}));

// RR-1: picture failure reports go to the API; suites record them instead.
jest.mock('@/lib/private-image-report', () => ({
  reportImageFailure: jest.fn(),
  reportImageDrawn: jest.fn(),
}));
