import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { IdeaList, Interests, Me, Style } from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { InterestsScreen, INTERESTS_SKELETON_MS } from '@/components/community/InterestsScreen';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { ASKED_KEY, resetCanvasPrefs } from './canvas-prefs';
import { resetCommunityStatus } from './community';
import { resetInterests } from './member-controls';
import { ideasSearchSession } from './ideas';

// Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockTrack = jest.fn<void, [string, Record<string, unknown>, string?]>();
const mockScreen = jest.fn<void, [string]>();
jest.mock('@/lib/analytics', () => ({
  track: (name: string, props: Record<string, unknown>, screenId?: string) =>
    mockTrack(name, props, screenId),
  useScreenViewed: (id: string) => mockScreen(id),
}));

const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: { push: (...a: unknown[]) => mockPush(...a), replace: jest.fn(), back: jest.fn() },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    exists = false;
    create() {}
    write() {}
    text() {
      return Promise.resolve('');
    }
    delete() {}
  },
}));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const JAPANDI = uuid(0x900);
const STYLES: Style[] = [
  { id: JAPANDI, slug: 'japandi', name: 'Japandi', descriptor: null, sort_order: 1 },
  { id: uuid(0x901), slug: 'minimal', name: 'Minimal', descriptor: null, sort_order: 2 },
] as unknown as Style[];
const ME = (role: 'homeowner' | 'professional'): Me =>
  ({
    id: uuid(1),
    name: 'Priya Malhotra',
    roles: [role],
    active_role: role,
    status: 'active',
  }) as unknown as Me;
const mockAuth = { state: { kind: 'signed_in', me: ME('homeowner') } as object };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('@/lib/sign-in-flow', () => ({
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: jest.fn() },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

const idea = (n: number): IdeaList['data'][number] => ({
  id: uuid(0x200 + n),
  is_sample: false,
  project_id: uuid(0x300),
  project_title: 'Warm kitchen',
  professional: { id: uuid(0x400), slug: 'kavya-rao', display_name: 'Kavya Rao', verified: true },
  image: {
    file_id: uuid(0xf00 + n),
    display: `https://img.test/${n}/display`,
    thumb: null,
    w400: `https://img.test/${n}/w400`,
    w800: null,
    width: 800,
    height: 600,
    placeholder_hash: null,
    alt: 'Kitchen by Kavya Rao',
  },
  room_type: 'kitchen',
  styles: [],
  caption: null,
  is_main: true,
  pair: null,
  published_at: '2026-10-25T06:00:00.000Z',
});
const page = (meta: Partial<IdeaList['meta']> = {}): IdeaList => ({
  data: [idea(0), idea(1)],
  next_cursor: null,
  meta: { thin_supply: false, styles_active: false, scope: null, widened: false, ...meta },
});

let flags = { canvas: true, boards: false, canvas_prefs: false };
let community = true;
let interests: Interests;
let hideFails = false;
const OAK = uuid(0x700);
const TEAK = uuid(0x701);
const WALNUT = uuid(0x702);
const BEIGE = uuid(0x710);
const baseInterests = (): Interests => ({
  room_types: [],
  style_ids: [],
  material_ids: [],
  colour_family_ids: [],
  limits: { rooms: 3, styles: 3, materials: 2, colour_families: 5 },
  options: {
    materials: [
      { id: OAK, slug: 'oak', name: 'Oak' },
      { id: TEAK, slug: 'teak', name: 'Teak' },
      { id: WALNUT, slug: 'walnut', name: 'Walnut' },
    ],
    colour_families: [{ id: BEIGE, slug: 'beige', name: 'Beige' }],
  },
});
const calls = (prefix: string, method = 'GET') =>
  mockRequest.mock.calls.filter(
    (c) => c[0].startsWith(prefix) && (c[1]?.method ?? 'GET') === method,
  );

beforeEach(async () => {
  mockRequest.mockReset();
  mockTrack.mockReset();
  mockScreen.mockReset();
  resetAppFlags();
  resetCanvasPrefs();
  resetCommunityStatus();
  resetInterests();
  ideasSearchSession.set(null);
  await SecureStore.deleteItemAsync(ASKED_KEY);
  flags = { canvas: true, boards: false, canvas_prefs: false };
  community = true;
  interests = baseInterests();
  hideFails = false;
  mockAuth.state = { kind: 'signed_in', me: ME('homeowner') };
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/app/flags') return Promise.resolve(flags);
    if (path === '/community/status')
      return Promise.resolve({ enabled: community, foryou: false, web: false });
    if (path === '/taxonomy/styles') return Promise.resolve({ data: STYLES });
    if (path === '/me/interests') {
      if (opts?.method === 'PUT') {
        interests = { ...interests, ...(opts.body as object) };
      }
      return Promise.resolve(interests);
    }
    if (path.startsWith('/ideas?')) {
      const scoped = path.includes('prefs=2');
      return Promise.resolve(
        page(
          scoped
            ? {
                interests: {
                  material_ids: interests.material_ids,
                  colour_family_ids: interests.colour_family_ids,
                },
              }
            : {},
        ),
      );
    }
    if (/^\/ideas\/[^/]+\/hide$/.test(path)) {
      if (hideFails && opts?.method === 'POST') return Promise.reject(new Error('down'));
      return Promise.resolve({ hidden: opts?.method === 'POST' });
    }
    return Promise.reject(new Error(`unexpected ${opts?.method ?? 'GET'} ${path}`));
  });
});
afterEach(() => {
  jest.useRealTimers();
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
};
const wrap = (ui: ReactModule.ReactElement) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <ToastProvider>{ui}</ToastProvider>
  </SafeAreaProvider>
);
async function show(ui: ReactModule.ReactElement, online = true) {
  const r = render(wrap(ui));
  act(() => netinfo().__emit({ isConnected: online, isInternetReachable: online }));
  await flush();
  return r;
}

describe('ST-05 Interests (TC-6a, D-TC-94 to D-TC-96)', () => {
  it('loads the four groups with counts and the explainer', async () => {
    await show(<InterestsScreen />);
    for (const t of ['Rooms', 'Styles', 'Materials', 'Colours']) {
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    }
    expect(
      screen.getByText(
        'Interests narrow what you see first. They never change the order others see.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('0 of 2')).toBeTruthy();
  });

  it('selects up to the cap, saves every axis and sends counts only', async () => {
    await show(<InterestsScreen />);
    fireEvent.press(screen.getByLabelText(/^Oak/));
    fireEvent.press(screen.getByLabelText(/^Teak/));
    fireEvent.press(screen.getByLabelText(/^Walnut/)); // over the cap: ignored
    fireEvent.press(screen.getByLabelText(/^Beige/));
    expect(screen.getByText('2 of 2')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    const put = calls('/me/interests', 'PUT');
    expect(put).toHaveLength(1);
    expect(put[0]![1]!.body).toEqual({
      room_types: [],
      style_ids: [],
      material_ids: [OAK, TEAK],
      colour_family_ids: [BEIGE],
    });
    expect(mockTrack).toHaveBeenCalledWith(
      'interests_saved',
      { room_count: 0, style_count: 0, material_count: 2, colour_family_count: 1 },
      'ST-05',
    );
    expect(screen.getByText('Interests saved.')).toBeTruthy();
  });

  it('Clear all empties the choice for Save', async () => {
    interests = { ...baseInterests(), material_ids: [OAK] };
    await show(<InterestsScreen />);
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Clear all'));
    expect(screen.getByText('0 of 2')).toBeTruthy();
  });

  it('a failed save keeps the selection and says so inline', async () => {
    await show(<InterestsScreen />);
    fireEvent.press(screen.getByLabelText(/^Oak/));
    mockRequest.mockImplementationOnce(() => Promise.reject(new Error('down')));
    fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    expect(screen.getByText('Could not save. Your choices are kept; try again.')).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('shows bones after 300 ms, then ErrorState with Try again on a failed load', async () => {
    jest.useFakeTimers();
    let reject: (e: Error) => void = () => undefined;
    mockRequest.mockImplementation((path) => {
      if (path === '/me/interests') return new Promise((_, r) => (reject = r));
      if (path === '/taxonomy/styles') return Promise.resolve({ data: STYLES });
      return Promise.reject(new Error('unexpected'));
    });
    render(wrap(<InterestsScreen />));
    expect(screen.queryByTestId('interests-loading')).toBeNull();
    act(() => jest.advanceTimersByTime(INTERESTS_SKELETON_MS));
    expect(screen.getByTestId('interests-loading')).toBeTruthy();
    await act(async () => {
      reject(new Error('down'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Could not load your interests')).toBeTruthy();
  });

  it('turns Save off offline', async () => {
    await show(<InterestsScreen />, false);
    expect(screen.getByLabelText('Save')).toBeDisabled();
  });
});

describe('"Not for me" on a C-01 tile (TC-6a, D-TC-93)', () => {
  const tile = (n: number) => screen.getAllByLabelText(/Kitchen, by Kavya R/)[n]!;

  it('long press opens the menu; hiding removes the tile, and Undo puts it back', async () => {
    await show(<IdeasFeed />);
    expect(screen.getAllByLabelText(/Kitchen, by Kavya R/)).toHaveLength(2);
    fireEvent(tile(0), 'longPress');
    fireEvent.press(screen.getByLabelText('Not for me'));
    await flush();
    expect(calls('/ideas/', 'POST').map((c) => c[0])).toEqual([`/ideas/${uuid(0x200)}/hide`]);
    expect(screen.getAllByLabelText(/Kitchen, by Kavya R/)).toHaveLength(1);
    expect(mockTrack).toHaveBeenCalledWith(
      'studio_hidden_item',
      { item_kind: 'idea', item_id: uuid(0x200), from: 'canvas' },
      'C-01',
    );
    expect(screen.getByText('Hidden.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Undo'));
    await flush();
    expect(calls('/ideas/', 'DELETE').map((c) => c[0])).toEqual([`/ideas/${uuid(0x200)}/hide`]);
    expect(screen.getAllByLabelText(/Kitchen, by Kavya R/)).toHaveLength(2);
    expect(mockTrack).toHaveBeenCalledWith(
      'studio_hidden_undo',
      { item_kind: 'idea', item_id: uuid(0x200) },
      'C-01',
    );
  });

  it('a failed hide puts the tile back and says "Could not hide"', async () => {
    hideFails = true;
    await show(<IdeasFeed />);
    fireEvent(tile(1), 'longPress');
    fireEvent.press(screen.getByLabelText('Not for me'));
    await flush();
    expect(screen.getAllByLabelText(/Kitchen, by Kavya R/)).toHaveLength(2);
    expect(screen.getByText('Could not hide. Try again.')).toBeTruthy();
  });

  it('offers the overflow to screen readers as "More options", and never to guests', async () => {
    await show(<IdeasFeed />);
    expect(tile(0).props.accessibilityActions).toEqual([{ name: 'more', label: 'More options' }]);
    mockAuth.state = { kind: 'signed_out' };
    resetInterests();
    await show(<IdeasFeed />);
    for (const t of screen.getAllByLabelText(/Kitchen, by Kavya R/)) {
      expect(t.props.accessibilityActions).toBeUndefined();
    }
    expect(calls('/ideas/', 'POST')).toHaveLength(0);
  });

  it('draws no overflow while the community is off', async () => {
    community = false;
    await show(<IdeasFeed />);
    expect(tile(0).props.accessibilityActions).toBeUndefined();
  });
});

describe('interests narrow C-01 with a reason (D-TC-94)', () => {
  it('asks for prefs=2 and lists every axis in "Because you chose"', async () => {
    interests = { ...baseInterests(), room_types: ['kitchen'], material_ids: [OAK] };
    await show(<IdeasFeed />);
    const feed = mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas?'));
    expect(feed.at(-1)).toContain('prefs=2');
    expect(screen.getByText('Because you chose Kitchen, Oak')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Edit interests'));
    expect(mockPush).toHaveBeenCalledWith('/account/interests');
    const line = screen.getByTestId('feed-scope-line');
    fireEvent.press(within(line).getByLabelText('Show everything'));
    await flush();
    const after = mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas?'));
    expect(after.at(-1)).not.toContain('prefs=');
  });

  it('asks for nothing extra when no interest is chosen', async () => {
    await show(<IdeasFeed />);
    const feed = mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas?'));
    expect(feed.every((p) => !p.includes('prefs='))).toBe(true);
    expect(screen.queryByTestId('feed-scope-line')).toBeNull();
  });
});
