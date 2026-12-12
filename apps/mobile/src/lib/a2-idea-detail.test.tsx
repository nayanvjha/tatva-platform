import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { IdeaDetail, IdeaList, Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import IdeaRoute from '@/app/ideas/[id]';
import { IdeaScreen } from '@/components/ideas/IdeaScreen';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { resetDiscoveryCache } from './discovery';

/**
 * Phase 9.2 C-02 frame proofs (A2-PLAN T-D01 to T-D11): each test is named after its frame in
 * DESIGN/02-DESIGN-SHEETS/src/tatva-canvas.html. The app is never run on the laptop.
 */

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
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
const mockBack = jest.fn<void, []>();
const mockNavigate = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: () => mockBack(),
      navigate: (...a: unknown[]) => mockNavigate(...a),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    name: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    write(s: string) {
      mockFiles.set(this.name, s);
    }
    text() {
      return Promise.resolve(mockFiles.get(this.name) ?? '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  },
}));

const WINDOW = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));
const windowAs = (over: Partial<typeof WINDOW>) =>
  jest.mocked(useWindowDimensions).mockReturnValue({ ...WINDOW, ...over });

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME: Me = {
  id: uuid(1),
  name: 'Priya Malhotra',
  phone_last2: '42',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  push_quiet_hours: true,
  contact_warning_seen: false,
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: true,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: '2026-10-01T00:00:00.000Z',
};
type AuthState = { kind: 'signed_out' } | { kind: 'signed_in'; me: Me };
const mockAuth = { state: { kind: 'signed_in', me: ME } as AuthState, setMe: jest.fn() };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: jest.fn() },
}));
jest.mock('@/lib/inbox', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/inbox');
  return { ...actual, useBadgeRefresh: () => undefined, useUnreadBadge: () => 0 };
});

const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let flags = { canvas: true, boards: true };
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockNavigate.mockReset();
  mockFiles.clear();
  mockParams = {};
  resetAppFlags();
  resetDiscoveryCache();
  windowAs({});
  flags = { canvas: true, boards: true };
  mockAuth.state = { kind: 'signed_in', me: ME };
  routes = {};
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve(flags);
    const hit = Object.keys(routes).find((k) => key === k || key.startsWith(`${k}?`));
    if (!hit) return Promise.reject(new Error(`unexpected ${key}`));
    try {
      return Promise.resolve(routes[hit]!(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});

const fail =
  (err: unknown): Handler =>
  () => {
    throw err;
  };
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
async function show(ui: ReactModule.ReactElement) {
  const r = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );
  goOnline();
  await flush();
  return r;
}

// ---------------------------------------------------------------------------------------------

const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const CAT = uuid(0x500);
const LOC = uuid(0x600);
const T0 = '2026-10-25T06:00:00.000Z';
const ideaImage = (n: number) => ({
  file_id: uuid(0xf00 + n),
  display: `https://img.test/${n}/display`,
  thumb: `https://img.test/${n}/thumb`,
  w400: `https://img.test/${n}/w400`,
  w800: `https://img.test/${n}/w800`,
  width: 800,
  height: 600,
  placeholder_hash: null,
  alt: `Kitchen by Kavya Rao`,
});
const idea = (n: number): IdeaList['data'][number] => ({
  id: uuid(0x200 + n),
  is_sample: false,
  project_id: uuid(0x300),
  project_title: 'Warm kitchen, Sector 56',
  professional: PRO,
  image: ideaImage(n),
  room_type: 'kitchen',
  styles: [],
  caption: null,
  is_main: n === 0,
  pair: null,
  published_at: T0,
});
const detail = (over: Partial<IdeaDetail> = {}): IdeaDetail => ({
  ...idea(1),
  styles: [{ slug: 'japandi', name: 'Japandi' }],
  colours: [
    { hex: '#c8b8a6', weight: 0.4, name: 'Warm beige' },
    { hex: '#6b4f3a', weight: 0.3, name: 'Walnut' },
    { hex: '#e9e4da', weight: 0.3, name: 'Ivory' },
  ],
  position: { index: 2, count: 5 },
  category: { id: CAT, slug: 'interior-designer', name: 'Interior designer' },
  locality: { id: LOC, slug: 'sector-56', name: 'Sector 56' },
  ...over,
});
const projectImage = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(0x200 + n),
  file_id: uuid(0xf00 + n),
  url: `https://img.test/${n}/display`,
  width: 800,
  height: 600,
  alt: 'Kitchen',
  caption: null,
  crop: null,
  pair: null,
  ...over,
});
const project = (over: Record<string, unknown> = {}) => ({
  id: uuid(0x300),
  title: 'Warm kitchen, Sector 56',
  room_type: 'kitchen',
  locality: null,
  year: 2026,
  description: null,
  ai_edited: false,
  first_published_at: T0,
  professional: {
    id: PRO.id,
    slug: PRO.slug,
    display_name: PRO.display_name,
    primary_category: { id: CAT, slug: 'interior-designer', name: 'Interior designer' },
  },
  images: [projectImage(1)],
  cover_image_id: null,
  viewer: null,
  is_sample: false,
  ...over,
});
const profile = (over: Record<string, unknown> = {}) => ({
  id: PRO.id,
  slug: PRO.slug,
  display_name: PRO.display_name,
  business_name: null,
  headline: null,
  bio: null,
  primary_category: { id: CAT, slug: 'interior-designer', name: 'Interior designer' },
  categories: [{ id: CAT, slug: 'interior-designer', name: 'Interior designer' }],
  services: [],
  localities: [],
  years_experience: null,
  team_size: null,
  cover: null,
  verification: {
    verified_at: T0,
    checked_doc_types: [],
    coa_checked_at: null,
    references_confirmed: 0,
    checks: [],
  },
  first_reply_median_s: null,
  projects: [],
  share_url: '/professionals/kavya-rao',
  viewer: null,
  is_sample: false,
  ...over,
});
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const D = detail();

describe('C-02 states (T-D01 to T-D03)', () => {
  it('C-02 / Not available / 390: the title and "Back to Canvas", no reason and no maker', async () => {
    routes[`GET /ideas/${D.id}`] = fail(new ApiError('IDEA_NOT_FOUND', 404, 'req'));
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByText('This idea is no longer available on Tatva.')).toBeTruthy();
    expect(screen.queryByText('It may have been removed by the professional.')).toBeNull();
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    expect(screen.queryByText('Warm kitchen, Sector 56')).toBeNull();
    fireEvent.press(screen.getByLabelText('Back to Canvas'));
    expect(mockNavigate).toHaveBeenCalledWith('/canvas');
  });

  it('C-02 / Load failed / 390: "We couldn\'t load this idea." and "Try again" reloads', async () => {
    let n = 0;
    routes[`GET /ideas/${D.id}`] = () => {
      n += 1;
      if (n === 1) throw new ApiError('SERVICE_UNAVAILABLE', 503, 'req');
      return D;
    };
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByText("We couldn't load this idea.")).toBeTruthy();
    expect(screen.getByText('Try again.')).toBeTruthy();
    expect(screen.queryByText('It may have been removed by the professional.')).toBeNull();
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
  });

  it('C-02 / Loading / 390: the action bar is there at once; Message waits for the maker', async () => {
    const ideaRead = deferred<IdeaDetail>();
    const profileRead = deferred<unknown>();
    routes[`GET /ideas/${D.id}`] = () => ideaRead.promise;
    routes[`GET /professionals/${PRO.slug}`] = () => profileRead.promise;
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByTestId('idea-loading')).toBeTruthy();
    expect(screen.getByTestId('idea-action-bar')).toBeTruthy();
    expect(screen.getByLabelText('Save')).toBeDisabled();
    expect(screen.getByLabelText('Message')).toBeDisabled();

    await act(async () => {
      ideaRead.resolve(D);
      await Promise.resolve();
    });
    await flush();
    // The idea is in; the maker block (profile) is still on its way.
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByLabelText('Save')).toBeEnabled();
    expect(screen.getByLabelText('Message Kavya')).toBeDisabled();

    await act(async () => {
      profileRead.resolve(profile());
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByLabelText('Message Kavya')).toBeEnabled();
  });
});

describe('C-02 content (T-D04 to T-D06)', () => {
  it('C-02 / Default top / 390: a short description shows in full with no "Read more"', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    routes[`GET /portfolio-projects/${D.project_id}`] = () =>
      project({
        description:
          'A full interior for a family of four. Oak veneer panelling in the living room, a wood panel headboard wall in the master bedroom, concealed storage along the passage and warm indirect lighting throughout.',
      });
    await show(<IdeaScreen id={D.id} />);
    // 204 characters: longer than the old 160 rule, but it fits in five lines.
    const text = screen.getByTestId('idea-description');
    expect(text.props.numberOfLines).toBeUndefined();
    expect(screen.queryByText('Read more')).toBeNull();
  });

  it('C-02 / Default top / 390: past five lines it folds there with "Read more"', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    routes[`GET /portfolio-projects/${D.project_id}`] = () =>
      project({ description: 'A long description. '.repeat(20) });
    await show(<IdeaScreen id={D.id} />);
    fireEvent(screen.getByTestId('idea-description'), 'textLayout', {
      nativeEvent: { lines: Array.from({ length: 7 }, () => ({})) },
    });
    expect(screen.getByTestId('idea-description').props.numberOfLines).toBe(5);
    fireEvent.press(screen.getByLabelText('Read more'));
    expect(screen.getByTestId('idea-description').props.numberOfLines).toBeUndefined();
    expect(screen.queryByText('Read more')).toBeNull();
  });

  it('C-02 / Related ideas / 390: no "Colours in this photo" block (D-A2-16)', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    routes[`GET /ideas/${D.id}/related`] = () => ({
      data: [idea(3)],
      seed_id: D.id,
      tiers_used: [0],
    });
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByText('Related ideas')).toBeTruthy();
    expect(screen.queryByText('Colours in this photo')).toBeNull();
    expect(screen.queryByTestId('palette-strip')).toBeNull();
  });

  const PAIR = detail({
    caption: 'Living room, slatted wood wall with cove lighting',
    pair: { key: 'p1', role: 'after', with_image_id: uuid(0x2b0) },
  });
  const pairRoutes = () => {
    routes[`GET /ideas/${PAIR.id}`] = () => PAIR;
    routes[`GET /portfolio-projects/${PAIR.project_id}`] = () =>
      project({
        images: [
          projectImage(1, {
            caption: PAIR.caption,
            pair: { role: 'after', with_image_id: uuid(0x2b0) },
          }),
          {
            ...projectImage(0xb0, {
              caption: 'The same room before the work, bare walls and loose wiring',
            }),
            id: uuid(0x2b0),
            pair: { role: 'before', with_image_id: PAIR.id },
          },
        ],
      });
  };

  it('C-02 / Pair, After / 390: the photo is spoken "After: " and its caption', async () => {
    pairRoutes();
    await show(<IdeaScreen id={PAIR.id} />);
    expect(
      screen.getByLabelText('After: Living room, slatted wood wall with cove lighting'),
    ).toBeTruthy();
  });

  it('C-02 / Pair, Before / 390: the other side is spoken "Before: " and its caption', async () => {
    pairRoutes();
    await show(<IdeaScreen id={PAIR.id} />);
    fireEvent.press(screen.getByRole('tab', { name: 'Before' }));
    expect(
      screen.getByLabelText('Before: The same room before the work, bare walls and loose wiring'),
    ).toBeTruthy();
    expect(
      screen.getByText('The same room before the work, bare walls and loose wiring'),
    ).toBeTruthy();
  });
});

describe('C-02 navigation, text size and menu (T-D08 to T-D10)', () => {
  it('C-02 / Long title, third nested idea / 390: related pushes carry the depth; "Canvas" from the third', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    routes[`GET /ideas/${D.id}/related`] = () => ({
      data: [idea(3)],
      seed_id: D.id,
      tiers_used: [0],
    });
    mockParams = { id: D.id, depth: '2' };
    const first = await show(<IdeaRoute />);
    expect(screen.queryByLabelText('Canvas')).toBeNull();
    fireEvent.press(screen.getByLabelText('Kitchen, by Kavya R., not saved'));
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${idea(3).id}?depth=3`);
    first.unmount();

    const long = detail({
      project_title:
        'Three bedroom apartment with a home office and a pooja room, Golf Course Road',
    });
    routes[`GET /ideas/${D.id}`] = () => long;
    mockParams = { id: D.id, depth: '3' };
    await show(<IdeaRoute />);
    expect(screen.getByText(long.project_title)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Canvas'));
    expect(mockNavigate).toHaveBeenCalledWith('/canvas');
  });

  it('C-02 / Long title, third nested idea / 390: a depth that is not a small integer counts as one', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    mockParams = { id: D.id, depth: 'three' };
    await show(<IdeaRoute />);
    expect(screen.queryByLabelText('Canvas')).toBeNull();
  });

  it('C-02 / Text at 200 percent / 390: the action bar stacks into two full-width buttons', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByTestId('idea-action-row')).toHaveStyle({ flexDirection: 'row' });
    screen.unmount();

    windowAs({ fontScale: 2 });
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByTestId('idea-action-row')).not.toHaveStyle({ flexDirection: 'row' });
    expect(screen.getByLabelText('Save')).toBeTruthy();
    expect(screen.getByLabelText('Message Kavya')).toBeTruthy();
  });

  it('C-02 / Overflow menu / 390: the two report items with no "More options" title', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    fireEvent.press(screen.getByLabelText('More options'));
    expect(screen.getByText('Report this photo')).toBeTruthy();
    expect(screen.getByText('Report this project')).toBeTruthy();
    expect(screen.queryByText('More options')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
  });
});

describe('C-02 proof frames (T-D11)', () => {
  it('C-02 / Minimal project / 390: missing tags are left out, no strips, the find link reads "in Gurugram"', async () => {
    const minimal = detail({
      project_title: 'Pooja niche in a living wall',
      room_type: 'pooja',
      styles: [],
      colours: [],
      locality: null,
      position: { index: 1, count: 1 },
      category: { id: CAT, slug: 'carpenter', name: 'Carpenter' },
      professional: { ...PRO, slug: 'arjun-mehta', display_name: 'Arjun Mehta' },
    });
    routes[`GET /ideas/${minimal.id}`] = () => minimal;
    routes[`GET /portfolio-projects/${minimal.project_id}`] = () =>
      project({ title: minimal.project_title, images: [projectImage(1)] });
    routes['GET /professionals/arjun-mehta'] = () =>
      profile({ slug: 'arjun-mehta', display_name: 'Arjun Mehta' });
    await show(<IdeaScreen id={minimal.id} />);
    for (const t of ['Pooja room', 'Carpenter', '2026']) expect(screen.getByText(t)).toBeTruthy();
    expect(screen.getByText('Find Carpenter professionals in Gurugram')).toBeTruthy();
    expect(screen.queryByText('More from this project')).toBeNull();
    expect(screen.queryByText('More from Arjun')).toBeNull();
  });

  it('C-02 / Narrow, long first name / 360: the button reads "Message" and is still named in full', async () => {
    windowAs({ width: 360 });
    const venkat = detail({
      professional: { ...PRO, display_name: 'Venkataramanan Iyer' },
    });
    routes[`GET /ideas/${venkat.id}`] = () => venkat;
    await show(<IdeaScreen id={venkat.id} />);
    expect(screen.getByText('Message')).toBeTruthy();
    expect(screen.queryByText('Message Venkataramanan')).toBeNull();
    expect(screen.getByLabelText('Message Venkataramanan')).toBeTruthy();
  });

  it('C-02 / Photo failed / 390: "Tap to try again" on the photo; facts and actions still work', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    fireEvent(screen.getByTestId('idea-hero'), 'error');
    expect(screen.getByText('Tap to try again')).toBeTruthy();
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByLabelText('Save')).toBeEnabled();
    fireEvent.press(screen.getByLabelText('Tap to try again'));
    expect(screen.getByTestId('idea-hero')).toBeTruthy();
    expect(screen.queryByText('Tap to try again')).toBeNull();
  });

  it('034 parity / 390: Save and Message sit in the sticky bar at the foot, outside the scroll', async () => {
    // Screen 034 draws Save inline under the title. The C-02 sticky bar (tatva-canvas `actbar()`,
    // IdeaActionBar) is the recorded shape and stays (P1.6): it never scrolls away.
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    const bar = screen.getByTestId('idea-action-bar');
    expect(within(bar).getByLabelText('Save')).toBeEnabled();
    expect(within(bar).getByLabelText('Message Kavya')).toBeEnabled();
    expect(within(screen.getByTestId('idea-scroll')).queryByTestId('idea-action-bar')).toBeNull();
  });

  it('035 parity / Offline after load / 390: the idea stays readable; the bar says "Connect to save or message." and both wait', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    expect(screen.queryByText('Connect to save or message.')).toBeNull();
    goOffline();
    await flush();
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByTestId('idea-hero')).toBeTruthy();
    const bar = screen.getByTestId('idea-action-bar');
    expect(within(bar).getByText('Connect to save or message.')).toBeTruthy();
    expect(within(bar).getByLabelText('Save')).toBeDisabled();
    expect(within(bar).getByLabelText('Message Kavya')).toBeDisabled();
    // Back online, both are usable again without a reload.
    goOnline();
    await flush();
    expect(screen.queryByText('Connect to save or message.')).toBeNull();
    expect(screen.getByLabelText('Save')).toBeEnabled();
    expect(screen.getByLabelText('Message Kavya')).toBeEnabled();
  });

  it('C-02 / Saved / 390: Save reads "Saved" and the Toast says "Saved to Our bedroom" with "See board"', async () => {
    const BOARD = uuid(0x900);
    routes[`GET /ideas/${D.id}`] = () => D;
    routes['GET /boards'] = () => ({
      data: [
        {
          id: BOARD,
          name: 'Our bedroom',
          room_type: 'bedroom',
          cover: null,
          cover_kind: 'empty',
          cover_swatches: [],
          thumbs: [],
          item_count: 0,
          tag: null,
          last_edited_at: T0,
        },
      ],
      next_cursor: null,
    });
    routes['GET /boards/saved-in'] = () => ({ board_ids: [] });
    routes['GET /boards/suggestion'] = () => ({ board_id: BOARD, reason: 'same_room' });
    routes[`POST /boards/${BOARD}/items`] = () => ({
      item: {
        id: uuid(0x901),
        board_id: BOARD,
        kind: 'idea',
        state: 'ok',
        sort_order: 0,
        is_sample: false,
        idea: {
          portfolio_image_id: D.id,
          project_id: D.project_id,
          professional: { id: PRO.id, slug: PRO.slug, display_name: PRO.display_name },
          image: D.image,
        },
        note_text: null,
        swatch: null,
        snapshot: null,
        created_at: T0,
      },
      suggested: true,
      already_present: false,
    });
    await show(<IdeaScreen id={D.id} />);
    fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.getByLabelText('Saved')).toBeTruthy();
    expect(screen.getByText('Saved to Our bedroom')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('See board'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${BOARD}`);
  });
});
