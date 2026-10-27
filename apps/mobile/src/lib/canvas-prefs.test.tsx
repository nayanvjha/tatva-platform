import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { CanvasPreferences, IdeaList, Me, Style } from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CanvasPrefsRow } from '@/components/canvas/CanvasPrefsRow';
import { FeedScopeLine } from '@/components/canvas/FeedScopeLine';
import { PreferencePicker, SKELETON_DELAY_MS } from '@/components/canvas/PreferencePicker';
import { PREFS } from '@/components/canvas/prefs-copy';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import {
  ASKED_KEY,
  MAX_ASKS,
  NO_PREFS,
  prefsCaption,
  resetCanvasPrefs,
  shouldAsk,
} from './canvas-prefs';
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

let flags = { canvas: true, boards: false, canvas_prefs: true };
let saved: CanvasPreferences = NO_PREFS;
const ideasCalls = () =>
  mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas?'));

beforeEach(async () => {
  mockRequest.mockReset();
  mockTrack.mockReset();
  mockScreen.mockReset();
  resetAppFlags();
  resetCanvasPrefs();
  ideasSearchSession.set(null);
  await SecureStore.deleteItemAsync(ASKED_KEY);
  flags = { canvas: true, boards: false, canvas_prefs: true };
  saved = NO_PREFS;
  mockAuth.state = { kind: 'signed_in', me: ME('homeowner') };
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/app/flags') return Promise.resolve(flags);
    if (path === '/taxonomy/styles') return Promise.resolve({ data: STYLES });
    if (path === '/me/canvas-preferences') {
      if (opts?.method === 'PUT') saved = opts.body as CanvasPreferences;
      return Promise.resolve(saved);
    }
    if (path.startsWith('/ideas?')) {
      const scoped = path.includes('prefs=1');
      return Promise.resolve(
        page(scoped ? { scope: { room_types: saved.room_types, style_ids: saved.style_ids } } : {}),
      );
    }
    return Promise.reject(new Error(`unexpected ${opts?.method ?? 'GET'} ${path}`));
  });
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
async function show(ui: ReactModule.ReactElement) {
  const r = render(wrap(ui));
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
  await flush();
  return r;
}

describe('first-open rule and caption (prompt 08 section 5.1)', () => {
  it('asks only while nothing is saved, once a session, in at most two sessions', () => {
    expect(shouldAsk(NO_PREFS, 0, false)).toBe(true);
    expect(shouldAsk(NO_PREFS, 0, true)).toBe(false);
    expect(shouldAsk(NO_PREFS, MAX_ASKS - 1, false)).toBe(true);
    expect(shouldAsk(NO_PREFS, MAX_ASKS, false)).toBe(false);
    expect(shouldAsk({ style_ids: [], room_types: ['kitchen'] }, 0, false)).toBe(false);
  });

  it('builds "Living room, Kitchen · Japandi", or null when nothing is saved', () => {
    const label = (r: string) => ({ living: 'Living room', kitchen: 'Kitchen' })[r] ?? r;
    const name = (id: string) => (id === JAPANDI ? 'Japandi' : undefined);
    expect(
      prefsCaption({ room_types: ['living', 'kitchen'], style_ids: [JAPANDI] }, label, name),
    ).toBe('Living room, Kitchen · Japandi');
    expect(prefsCaption(NO_PREFS, label, name)).toBeNull();
  });
});

describe('PreferencePicker (prompt 08 section 9)', () => {
  const picker = (over: Partial<Parameters<typeof PreferencePicker>[0]> = {}) => (
    <PreferencePicker
      visible
      initial={NO_PREFS}
      styles={STYLES}
      onSave={jest.fn()}
      onSkip={jest.fn()}
      {...over}
    />
  );

  it('keeps "Show me these" off until one choice, counts and caps rooms at three', async () => {
    const onSave = jest.fn();
    await show(picker({ onSave }));
    expect(screen.getByText(PREFS.title)).toBeTruthy();
    expect(screen.getByText(PREFS.helper)).toBeTruthy();
    fireEvent.press(screen.getByText(PREFS.show));
    expect(onSave).not.toHaveBeenCalled();
    for (const room of ['Kitchen', 'Bedroom', 'Study']) fireEvent.press(screen.getByText(room));
    expect(screen.getByText('3 of 3')).toBeTruthy();
    // A fourth room is refused at the cap.
    fireEvent.press(screen.getByText('Balcony'));
    fireEvent.press(screen.getByText('Japandi'));
    fireEvent.press(screen.getByText(PREFS.show));
    expect(onSave).toHaveBeenCalledWith({
      room_types: ['kitchen', 'bedroom', 'study'],
      style_ids: [JAPANDI],
    });
  });

  it('shows the styles skeleton only after 300 ms, and the rooms still work if styles fail', async () => {
    jest.useFakeTimers();
    try {
      const r = render(wrap(picker({ styles: null })));
      expect(r.queryByTestId('prefs-styles-loading')).toBeNull();
      act(() => jest.advanceTimersByTime(SKELETON_DELAY_MS));
      expect(r.getByTestId('prefs-styles-loading')).toBeTruthy();
      r.unmount();
    } finally {
      jest.useRealTimers();
    }
    await show(picker({ styles: null, stylesFailed: true }));
    expect(screen.getByText(PREFS.stylesFailed)).toBeTruthy();
    expect(screen.getByText('Kitchen')).toBeTruthy();
  });

  it('Skip skips; Clear appears only on the Account edit path', async () => {
    const onSkip = jest.fn();
    await show(picker({ onSkip }));
    expect(screen.queryByText(PREFS.clear)).toBeNull();
    fireEvent.press(screen.getByText(PREFS.skip));
    expect(onSkip).toHaveBeenCalled();
    const onClear = jest.fn();
    await show(picker({ onClear }));
    fireEvent.press(screen.getByText(PREFS.clear));
    expect(onClear).toHaveBeenCalled();
  });
});

describe('FeedScopeLine (prompt 08 section 5.2)', () => {
  it('reads "Because you chose", "Showing everything" and the widened line', async () => {
    const onShow = jest.fn();
    const onMine = jest.fn();
    const line = (showing: boolean, widened: boolean) => (
      <FeedScopeLine
        labels={['Living room', 'Japandi']}
        showingEverything={showing}
        widened={widened}
        onShowEverything={onShow}
        onUseMine={onMine}
      />
    );
    const r = await show(line(false, false));
    expect(screen.getByText('Because you chose Living room, Japandi')).toBeTruthy();
    fireEvent.press(screen.getByText(PREFS.showEverything));
    expect(onShow).toHaveBeenCalled();
    r.rerender(wrap(line(true, false)));
    expect(screen.getByText(PREFS.showingEverything)).toBeTruthy();
    fireEvent.press(screen.getByText(PREFS.useMine));
    expect(onMine).toHaveBeenCalled();
    r.rerender(wrap(line(false, true)));
    expect(screen.getByText('Showing everything: not enough Living room ideas yet')).toBeTruthy();
  });
});

describe('C-01 with preferences (AC-1, AC-5)', () => {
  it('filters with prefs=1, shows "Why these", and "Show everything" drops the filter', async () => {
    saved = { room_types: ['kitchen'], style_ids: [JAPANDI] };
    await show(<IdeasFeed />);
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20&prefs=1');
    expect(screen.getByText('Because you chose Kitchen, Japandi')).toBeTruthy();
    expect(mockTrack).toHaveBeenCalledWith(
      'canvas_feed_viewed',
      { prefs_active: true, widened: false },
      'C-01',
    );
    expect(mockScreen).toHaveBeenCalledWith('C-01');
    fireEvent.press(screen.getByText(PREFS.showEverything));
    await flush();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
    expect(screen.getByText(PREFS.showingEverything)).toBeTruthy();
    // The picker never opens while preferences are saved.
    expect(screen.queryByText(PREFS.title)).toBeNull();
  });

  it('opens the picker on the first visit with nothing saved; Skip remembers on the device', async () => {
    await show(<IdeasFeed />);
    expect(screen.getByText(PREFS.title)).toBeTruthy();
    fireEvent.press(screen.getByText(PREFS.skip));
    await flush();
    expect(screen.queryByText(PREFS.title)).toBeNull();
    expect(await SecureStore.getItemAsync(ASKED_KEY)).toBe('1');
    expect(mockRequest.mock.calls.some((c) => c[1]?.method === 'PUT')).toBe(false);
  });

  it('saving from the picker stores the choice and sends prefs_set with counts only', async () => {
    await show(<IdeasFeed />);
    // The feed's room chips sit under the sheet: the picker's chip is the last one rendered.
    fireEvent.press(screen.getAllByText('Living room').at(-1)!);
    fireEvent.press(screen.getByText(PREFS.show));
    await flush();
    expect(saved).toEqual({ room_types: ['living'], style_ids: [] });
    expect(mockTrack).toHaveBeenCalledWith('prefs_set', { style_count: 0, room_count: 1 }, 'C-01');
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20&prefs=1');
  });

  it('sends idea_opened from the feed with the photo id only', async () => {
    saved = { room_types: ['kitchen'], style_ids: [] };
    await show(<IdeasFeed />);
    fireEvent.press(screen.getAllByRole('button', { name: /Kitchen, by Kavya R\./ })[0]!);
    expect(mockTrack).toHaveBeenCalledWith(
      'idea_opened',
      { idea_id: idea(0).id, from: 'feed' },
      'C-01',
    );
  });

  it('a professional, or the switch off, gets no picker, no line and no prefs=1', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME('professional') };
    await show(<IdeasFeed />);
    expect(screen.queryByText(PREFS.title)).toBeNull();
    expect(ideasCalls().every((p) => !p.includes('prefs='))).toBe(true);
    expect(mockRequest.mock.calls.some((c) => c[0] === '/me/canvas-preferences')).toBe(false);
  });
});

describe('Account row (prompt 08 section 9)', () => {
  it('shows the saved choice as the caption and opens the picker with Clear', async () => {
    saved = { room_types: ['kitchen'], style_ids: [JAPANDI] };
    await show(<CanvasPrefsRow role="homeowner" />);
    expect(screen.getByText('Kitchen · Japandi')).toBeTruthy();
    fireEvent.press(screen.getByText(PREFS.accountRow));
    await flush();
    fireEvent.press(screen.getByText(PREFS.clear));
    await flush();
    expect(saved).toEqual(NO_PREFS);
    expect(mockTrack).toHaveBeenCalledWith('prefs_cleared', {}, 'C-01');
    expect(screen.getByText(PREFS.notSet)).toBeTruthy();
  });

  it('is absent while the switch is off', async () => {
    flags = { canvas: true, boards: false, canvas_prefs: false };
    await show(<CanvasPrefsRow role="homeowner" />);
    expect(screen.queryByText(PREFS.accountRow)).toBeNull();
  });
});
