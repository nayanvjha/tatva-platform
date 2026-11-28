import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { AppFlags, Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as SafeArea from 'react-native-safe-area-context';
import type * as Zod from 'zod';
import RootLayout from '@/app/_layout';
import AiLayout from '@/app/ai/_layout';
import AccountScreen from '@/app/(tabs)/account';
import CanvasTab from '@/app/(tabs)/canvas';
import type * as ApiModule from '@/lib/api';
import { baseMe, proMe, show } from '@/lib/testing/fixtures';
import { refreshAppFlags, resetAppFlags } from './boards';

// AC-1 flag-off tests (MB-8 T17): with `features.ai` off the root stack registers no `ai` route,
// the Canvas tab has no "Design with AI" hero and Account has no AI rows. Tests live outside
// src/app so expo-router never treats them as routes.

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
const mockReplace = jest.fn<void, unknown[]>();
const mockStackScreens: string[] = [];
const mockGuards: boolean[] = [];
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  const Stack = Object.assign(
    ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    {
      Screen: ({ name }: { name: string }) => {
        mockStackScreens.push(name);
        return null;
      },
      Protected: ({ guard, children }: { guard: boolean; children: React.ReactNode }) => {
        mockGuards.push(guard);
        return guard ? React.createElement(React.Fragment, null, children) : null;
      },
    },
  );
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: ({ href }: { href: string }) => {
      mockReplace(href);
      return null;
    },
    Stack,
    useLocalSearchParams: () => ({}),
    // The root layout records screen views from the route (P15 7.9).
    useSegments: () => [],
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
// The root layout's provider has no native frame in tests; give it the fixture's metrics.
jest.mock('react-native-safe-area-context', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  const actual = jest.requireActual<typeof SafeArea>('react-native-safe-area-context');
  const initialMetrics = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 },
  };
  return {
    ...actual,
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement(actual.SafeAreaProvider, { initialMetrics }, children),
  };
});
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve()),
  hideAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/components/AppStatusGate', () => ({
  AppStatusGate: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/SystemNotices', () => ({ SystemNotices: () => null }));
jest.mock('@/lib/app-status', () => ({
  AppStatusProvider: ({ children }: { children: React.ReactNode }) => children,
  useAppStatus: () => ({ state: { kind: 'loading' }, refresh: jest.fn() }),
}));

const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me },
  signIn: jest.fn(() => Promise.resolve()),
  forget: jest.fn(() => Promise.resolve()),
  signOut: jest.fn(() => Promise.resolve()),
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return {
    AuthProvider: ({ children }: { children: React.ReactNode }) => children,
    useAuth: () => mockAuth,
    NoContent: z.undefined(),
  };
});

const OFF: AppFlags = { canvas: true, boards: true, canvas_prefs: false, ai: false };
const ON: AppFlags = { ...OFF, ai: true };

function serve(flags: AppFlags, me: Me = baseMe) {
  mockAuth.state = { kind: 'signed_in', me };
  mockRequest.mockImplementation((path: string) => {
    // EC-003: an API without the one route; the app reads the four switches instead.
    if (path === '/app/features') return Promise.reject(new Error('no route'));
    if (path === '/app/flags') return Promise.resolve(flags);
    if (path === '/me') return Promise.resolve(me);
    if (path === '/me/homeowner-profile') return Promise.resolve({ locality: null });
    if (path === '/professionals/me')
      return Promise.resolve({
        business_name: 'Khanna Design Studio',
        display_name: 'Meera Khanna',
        cover_image_url: null,
        verification_status: 'pending',
      });
    if (path.startsWith('/blocks')) return Promise.resolve({ data: [], next_cursor: null });
    if (path.startsWith('/boards')) return Promise.resolve({ data: [], next_cursor: null });
    return new Promise(() => undefined);
  });
}

async function primeFlags(flags: AppFlags) {
  serve(flags, mockAuth.state.me ?? baseMe);
  await act(async () => {
    await refreshAppFlags();
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockStackScreens.length = 0;
  mockGuards.length = 0;
  resetAppFlags();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
});

describe('features.ai off (AC-1)', () => {
  it('the root stack registers no ai route', async () => {
    await primeFlags(OFF);
    render(<RootLayout />);
    expect(mockGuards).toEqual([false]);
    expect(mockStackScreens).not.toContain('ai');
    expect(mockStackScreens).toContain('locality');
  });

  it('a deep link into the ai group shows Not available (EC-003, spec 7.6)', async () => {
    await primeFlags(OFF);
    render(<AiLayout />);
    expect(screen.getByText("This part of Tatva isn't available yet.")).toBeTruthy();
  });

  it('the Canvas tab has no "Design with Tatva AI" hero', async () => {
    await primeFlags(OFF);
    show(<CanvasTab />);
    expect(screen.queryByRole('button', { name: 'Design with Tatva AI' })).toBeNull();
  });

  it('Account has no Tatva AI rows, for either role', async () => {
    for (const me of [baseMe, proMe]) {
      serve(OFF, me);
      await act(async () => {
        await refreshAppFlags();
      });
      const { unmount } = show(<AccountScreen />);
      expect(await screen.findByLabelText('Privacy and consent')).toBeTruthy();
      expect(screen.queryByLabelText('Tatva AI processing')).toBeNull();
      expect(screen.queryByLabelText(/^My Tatva AI designs/)).toBeNull();
      unmount();
    }
  });
});

describe('features.ai on', () => {
  it('the root stack registers the ai group', async () => {
    await primeFlags(ON);
    render(<RootLayout />);
    expect(mockGuards).toEqual([true]);
    expect(mockStackScreens).toContain('ai');
  });

  it('the ai layout renders its stack', async () => {
    await primeFlags(ON);
    render(<AiLayout />);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('the Canvas tab shows the hero, which opens AI-01', async () => {
    await primeFlags(ON);
    show(<CanvasTab />);
    const hero = screen.getByRole('button', { name: 'Design with Tatva AI' });
    fireEvent.press(hero);
    expect(mockPush).toHaveBeenCalledWith('/ai');
  });

  it('Account: "My Tatva AI designs" with the locality rows, "Tatva AI processing" under Privacy (70.8)', async () => {
    await primeFlags(ON);
    show(<AccountScreen />);
    expect(await screen.findByLabelText('Tatva AI processing')).toBeTruthy();
    // D-A1-07: the designs row follows the locality row in "You"; processing stays with privacy.
    const labels = screen
      .getAllByRole('button')
      .map((b) => String(b.props.accessibilityLabel ?? ''));
    const at = (re: RegExp) => labels.findIndex((l) => re.test(l));
    expect(at(/locality/)).toBeLessThan(at(/^My Tatva AI designs$/));
    expect(at(/^My Tatva AI designs$/)).toBeLessThan(at(/^Privacy and consent$/));
    expect(at(/^Privacy and consent$/)).toBeLessThan(at(/^Tatva AI processing$/));
    fireEvent.press(screen.getByLabelText('My Tatva AI designs'));
    expect(mockPush).toHaveBeenCalledWith('/ai/history');
  });

  it('a professional reads "My Tatva AI designs and drafts"', async () => {
    mockAuth.state = { kind: 'signed_in', me: proMe };
    serve(ON, proMe);
    await act(async () => {
      await refreshAppFlags();
    });
    show(<AccountScreen />);
    expect(await screen.findByLabelText('My Tatva AI designs and drafts')).toBeTruthy();
  });

  it('"Tatva AI processing" opens the consent sheet in review mode', async () => {
    await primeFlags(ON);
    const given = {
      enabled: true,
      paused: false,
      consent: {
        required: false,
        given_at: '2026-09-29T06:00:00.000Z',
        notice_id: '00000000-0000-4000-8000-0000000000a1',
        notice_version: '0.1-placeholder',
      },
      active_run_id: null,
      capabilities: {},
      data_processing_regions: [],
    };
    const base = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path, opts) =>
      path === '/ai/status' ? Promise.resolve(given) : base(path, opts),
    );
    show(<AccountScreen />);
    fireEvent.press(await screen.findByLabelText('Tatva AI processing'));
    expect(await screen.findByText('Tatva AI processing is on since Tue 29 Sep 2026')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off Tatva AI processing' })).toBeTruthy();
  });
});
