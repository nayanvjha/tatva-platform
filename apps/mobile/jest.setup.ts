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
