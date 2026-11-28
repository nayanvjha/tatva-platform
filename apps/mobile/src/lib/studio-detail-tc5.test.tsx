import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  CLIENT_EVENT_PROPS,
  type LibraryDesignDetail,
  type Me,
  type StudioDesign,
  type StudioDesignAttribution,
  type StudioDesignDetail,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { AccessibilityInfo, Image, Modal, ScrollView, Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import StudioCategoryRoute from '@/app/studio/category/[slug]';
import { ToastProvider } from '@/components/Overlays';
import { CategoryPage } from '@/components/studio/CategoryPage';
import { FactBadges } from '@/components/studio/FactBadges';
import { LibraryDesignScreen } from '@/components/studio/LibraryDesignScreen';
import { StudioDesignScreen } from '@/components/studio/StudioDesignScreen';
import type * as ApiModule from '@/lib/api';
import type * as ShareModule from '@/lib/share';
import { size } from '@/theme';
import { resetAppFlags } from './boards';
import { resetCommunityStatus } from './community';
import { resetDesignStatus } from './design';
import { resetDiscoveryCache } from './discovery';
import { resetStudioStatus } from './studio';

/**
 * ST-02 names what a design is and who made it, and shares a Tatva link (Track C Part 5, TC-5b;
 * D-TC-77 to D-TC-83; TC5.3). Both ST-02 screens read `GET /studio/designs/{id}/attribution` beside
 * the detail and never wait on it: the kind tag, the credit footer, the rights line and the fact
 * badges come from the server's facts. The AI path is proved on mocked answers only (no AI concept
 * can exist, D-TC-58). Share sends text and the app link, never an image or a file. Jest only; the
 * app is never run on the laptop.
 */

// A web origin for the build, so the web address can join the message while `web` is on.
jest.mock('@/lib/share', () => {
  const actual = jest.requireActual<typeof ShareModule>('@/lib/share');
  return { ...actual, publicUrl: (path: string) => `https://tatva.example${path}` };
});

const mockBreadcrumb = jest.fn<void, [Record<string, unknown>]>();
jest.mock('@sentry/react-native', () => ({
  addBreadcrumb: (b: Record<string, unknown>) => mockBreadcrumb(b),
  captureException: jest.fn(),
}));

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockTrack = jest.fn<void, [string, Record<string, unknown>, string?]>();
jest.mock('@/lib/analytics', () => ({
  track: (name: string, props: Record<string, unknown>, screenId?: string) =>
    mockTrack(name, props, screenId),
  useScreenViewed: () => undefined,
}));

const mockPush = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
const mockReplace = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      navigate: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    get exists() {
      return false;
    }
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

const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let flags = { canvas: true, boards: true };
let web = false;
let shareSpy: jest.SpyInstance;
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockTrack.mockReset();
  mockBreadcrumb.mockReset();
  resetAppFlags();
  resetDiscoveryCache();
  resetStudioStatus();
  resetCommunityStatus();
  resetDesignStatus();
  mockParams = {};
  flags = { canvas: true, boards: true };
  web = false;
  mockAuth.state = { kind: 'signed_in', me: ME };
  routes = {};
  shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve(flags);
    // EC-003: the design switch arrives with the other features on GET /app/features.
    if (path === '/app/features') {
      const design = routes['GET /design/status']?.(opts) as { enabled?: boolean } | undefined;
      return Promise.resolve({
        flags: {
          design_canvas: { state: design?.enabled ? 'on' : 'off', missing: [] },
          inspiration_feed: { state: flags.canvas ? 'on' : 'off', missing: [] },
          collections: { state: flags.boards ? 'on' : 'off', missing: [] },
        },
      });
    }
    if (path === '/studio/status') return Promise.resolve({ enabled: true });
    if (path === '/community/status') {
      return Promise.resolve({ enabled: false, foryou: false, web });
    }
    const hit = Object.keys(routes).find((k) => key === k || key.startsWith(`${k}?`));
    if (!hit) return Promise.reject(new Error(`unexpected ${key}`));
    try {
      return Promise.resolve(routes[hit]!(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});
afterEach(() => {
  shareSpy.mockRestore();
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
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
  await flush();
  return r;
}
/** The events the screens sent, parsed against the strict catalogue (no stray props). */
const sent = (name: keyof typeof CLIENT_EVENT_PROPS) =>
  mockTrack.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => CLIENT_EVENT_PROPS[name].parse(c[1]) as Record<string, unknown>);

// ---------------------------------------------------------------------------------------------

const T0 = '2026-10-31T06:00:00.000Z';
const TATVA_IMAGES = 'https://api.tatva.test/api/v1/public/images/';
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const design = (n: number, over: Partial<StudioDesign> = {}): StudioDesign => ({
  id: uuid(0x700 + n),
  title: `Design number ${n}`,
  summary: 'Lime plaster walls and a low teak console.',
  category: { slug: 'living-rooms', name: 'Living rooms' },
  is_seed: false,
  published_at: T0,
  idea: {
    id: uuid(0x200 + n),
    project_id: uuid(0x300),
    project_title: 'Courtyard home',
    professional: PRO,
    image: {
      file_id: uuid(0xf00 + n),
      display: `${TATVA_IMAGES}${n}/display/1`,
      thumb: null,
      w400: `${TATVA_IMAGES}${n}/w400/1`,
      w800: `${TATVA_IMAGES}${n}/w800/1`,
      width: 800,
      height: 600,
      placeholder_hash: null,
      alt: 'A living room in lime plaster',
    },
    room_type: 'living',
    styles: [{ slug: 'japandi', name: 'Japandi' }],
    caption: null,
    is_main: true,
    pair: null,
    published_at: T0,
    is_sample: false,
  },
  ...over,
});
const detailOf = (over: Partial<StudioDesignDetail> = {}): StudioDesignDetail => ({
  ...design(1),
  colours: [],
  related: [],
  ...over,
});
const D = detailOf();
const NO_BADGES = { reviewed: false, site_verified_sizes: false };
const attribution = (over: Partial<StudioDesignAttribution> = {}): StudioDesignAttribution => ({
  design_id: D.id,
  content_kind: 'completed_project',
  tag: null,
  credit: { kind: 'professional', role: 'photo', name: 'Kavya Rao', slug: 'kavya-rao' },
  rights_line: null,
  badges: NO_BADGES,
  ...over,
});
const L: LibraryDesignDetail = {
  id: uuid(0x901),
  title: 'Library design 1',
  summary: 'Brass bells against lime plaster.',
  category: { slug: 'pooja-corners', name: 'Pooja corners' },
  is_seed: false,
  published_at: T0,
  label: 'licensed',
  source_name: 'Studio Nila',
  attribution: { text: 'Concept by Studio Nila, used under licence', url: null },
  room: 'pooja',
  image: {
    file_id: uuid(0xe01),
    display: `${TATVA_IMAGES}${uuid(0xe01)}/display/0a1b2c3d`,
    thumb: null,
    w400: null,
    w800: null,
    width: 1600,
    height: 1200,
    placeholder_hash: null,
    alt: 'Library design 1, from Studio Nila',
  },
  colours: [],
  related: [],
};
const libraryAttribution = (over: Partial<StudioDesignAttribution> = {}) =>
  attribution({
    design_id: L.id,
    content_kind: 'editorial',
    tag: 'licensed',
    credit: {
      kind: 'source',
      source_name: 'Studio Nila',
      text: 'Concept by Studio Nila, used under licence',
      url: null,
    },
    ...over,
  });

describe('ST-02 idea design: kind, credit and rights line (D-TC-77, D-TC-79, D-TC-80)', () => {
  it('a completed project has no kind tag and credits "Photo by {name}", a 44 pt link to the profile', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = () => attribution();
    await show(<StudioDesignScreen id={D.id} />);
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain(
      `/studio/designs/${D.id}/attribution`,
    );
    expect(screen.queryByText('Sample')).toBeNull();
    expect(screen.queryByTestId('kind-line')).toBeNull();
    const link = screen.getByRole('link', { name: 'Attribution: Photo by Kavya Rao' });
    expect(screen.getByText('Photo by Kavya Rao')).toBeTruthy();
    expect(link).toHaveStyle({ minHeight: size.target });
    fireEvent.press(link);
    expect(mockPush).toHaveBeenCalledWith('/professionals/kavya-rao');
    expect(screen.queryByTestId('rights-line')).toBeNull();
  });

  it('"Sample" on a seed design', async () => {
    const seed = detailOf({ is_seed: true });
    routes[`GET /studio/designs/${D.id}`] = () => seed;
    routes[`GET /studio/designs/${D.id}/attribution`] = () => attribution({ tag: 'sample' });
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByText('Sample')).toBeTruthy();
  });

  it('shows the rights line only when the server serves one', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = () =>
      attribution({
        rights_line: 'Shared by the professional under the Tatva portfolio terms',
      });
    await show(<StudioDesignScreen id={D.id} />);
    expect(
      screen.getByText('Shared by the professional under the Tatva portfolio terms'),
    ).toBeTruthy();
  });

  it('a failed attribution read leaves out the footer and rights line, logs, and never shows an error', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = fail(
      new ApiError('SERVICE_UNAVAILABLE', 503, 'r'),
    );
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByRole('header', { name: 'Design number 1' })).toBeTruthy();
    expect(screen.queryByTestId('attribution-footer')).toBeNull();
    expect(screen.queryByTestId('rights-line')).toBeNull();
    expect(screen.queryByText('Could not load this design.')).toBeNull();
    expect(mockBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'studio.detail',
        message: 'ST-02 attribution not loaded',
        data: { error_code: 'SERVICE_UNAVAILABLE' },
      }),
    );
    // The maker card and Message still show.
    expect(screen.getByText('Kavya Rao')).toBeTruthy();
    expect(screen.getByText('Message Kavya')).toBeTruthy();
  });
});

describe('ST-02 library design (D-TC-77, D-TC-79)', () => {
  it('keeps the kind line and licence footer; a designer concept says "Concept"', async () => {
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () =>
      libraryAttribution({ content_kind: 'designer_concept', tag: 'concept' });
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.getByLabelText('Concept, from Studio Nila')).toBeTruthy();
    expect(screen.getByText('Concept')).toBeTruthy();
    expect(
      screen.getByLabelText('Attribution: Concept by Studio Nila, used under licence'),
    ).toBeTruthy();
  });

  it('shows the licensed rights line when served', async () => {
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () =>
      libraryAttribution({ rights_line: 'Licensed to Tatva' });
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.getByText('Licensed to Tatva')).toBeTruthy();
    expect(screen.getByLabelText('Licensed, from Studio Nila')).toBeTruthy();
  });

  it('a failed attribution read keeps the kind line and footer from the detail', async () => {
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = fail(new Error('offline'));
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.getByLabelText('Licensed, from Studio Nila')).toBeTruthy();
    expect(screen.getByText('Concept by Studio Nila, used under licence')).toBeTruthy();
    expect(screen.queryByTestId('rights-line')).toBeNull();
    expect(mockBreadcrumb).toHaveBeenCalledTimes(1);
  });

  it('reads the kind line before the title', async () => {
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    const order = screen.root
      .findAll(
        (n) =>
          typeof n.type === 'string' &&
          (n.props.testID === 'content-kind-line' ||
            (n.props.accessibilityRole === 'header' && n.props.children === 'Library design 1')),
      )
      .map((n) => (n.props.testID as string | undefined) ?? 'header');
    expect(order.indexOf('content-kind-line')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('content-kind-line')).toBeLessThan(order.indexOf('header'));
  });
});

describe('Tatva AI path (mocked answers; no Tatva AI concept exists, D-TC-58)', () => {
  it('shows Tatva AI tag, the fixed line and "Made with Tatva AI", and no person anywhere', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = () =>
      attribution({ content_kind: 'ai_concept', tag: 'ai_concept', credit: { kind: 'ai' } });
    await show(<StudioDesignScreen id={D.id} />);
    // The AI tag on the photo and the footer both say it.
    expect(screen.getAllByText('Made with Tatva AI').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText('Attribution: Made with Tatva AI')).toBeTruthy();
    expect(
      screen.getByText('A concept to discuss with a professional. Not to scale.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Kavya/)).toBeNull();
    expect(screen.queryByLabelText(/Kavya/)).toBeNull();
    expect(screen.queryByText(/^Photo by/)).toBeNull();
  });
});

describe('fact badges (D-TC-81)', () => {
  it('render nothing for false and false, and the words with true (component only)', () => {
    const none = render(<FactBadges badges={NO_BADGES} />);
    expect(none.toJSON()).toBeNull();
    none.unmount();
    render(<FactBadges badges={{ reviewed: true, site_verified_sizes: true }} />);
    expect(screen.getByText('Reviewed')).toBeTruthy();
    expect(screen.getByText('Site-verified sizes')).toBeTruthy();
  });

  it('never render on either screen with the served answer', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = () => attribution();
    const first = await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByTestId('fact-badges')).toBeNull();
    expect(screen.queryByText('Reviewed')).toBeNull();
    first.unmount();
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.queryByTestId('fact-badges')).toBeNull();
    expect(screen.queryByText('Site-verified sizes')).toBeNull();
  });
});

describe('Share (D-TC-83)', () => {
  const ready = () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes[`GET /studio/designs/${D.id}/attribution`] = () => attribution();
  };

  it('sends text and the app link only, and tracks one completed share', async () => {
    ready();
    await show(<StudioDesignScreen id={D.id} />);
    const button = screen.getByRole('button', { name: 'Share' });
    await act(async () => {
      fireEvent.press(button);
      await Promise.resolve();
    });
    await flush();
    expect(shareSpy).toHaveBeenCalledTimes(1);
    const [content] = shareSpy.mock.calls[0] as [Record<string, unknown>];
    expect(Object.keys(content).sort()).toEqual(['message', 'title', 'url']);
    expect(content.url).toBe(`tatva://studio/${D.id}`);
    expect(content.message).toBe(`Design number 1 on Tatva tatva://studio/${D.id}`);
    expect(JSON.stringify(content)).not.toMatch(/Kavya|Priya|img|public\/images/);
    expect(sent('studio_shared')).toEqual([
      { target: 'design', target_id: D.id, channel: 'system_sheet' },
    ]);
  });

  it('adds the web address while community status says web', async () => {
    web = true;
    ready();
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    await flush();
    const [content] = shareSpy.mock.calls[0] as [Record<string, unknown>];
    expect(content.url).toBe(`tatva://studio/${D.id}`);
    expect(content.message).toBe(
      `Design number 1 on Tatva tatva://studio/${D.id} https://tatva.example/studio/${D.id}`,
    );
  });

  it('tracks nothing when the sheet is dismissed', async () => {
    shareSpy.mockResolvedValue({ action: Share.dismissedAction });
    ready();
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    await flush();
    expect(shareSpy).toHaveBeenCalledTimes(1);
    expect(sent('studio_shared')).toEqual([]);
  });

  it('still opens offline, and a rejected share says "Could not share. Try again."', async () => {
    shareSpy.mockRejectedValue(new Error('no sheet'));
    ready();
    await show(<StudioDesignScreen id={D.id} />);
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    await flush();
    expect(shareSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Could not share. Try again.')).toBeTruthy();
    expect(sent('studio_shared')).toEqual([]);
  });

  it('a library design shares tatva://studio/library/{id}, never the source', async () => {
    routes[`GET /studio/library-designs/${L.id}`] = () => ({
      ...L,
      attribution: { text: 'Photo by Asha', url: 'https://asha.example/credit' },
    });
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    await flush();
    const [content] = shareSpy.mock.calls[0] as [Record<string, unknown>];
    expect(Object.keys(content).sort()).toEqual(['message', 'title', 'url']);
    expect(content.url).toBe(`tatva://studio/library/${L.id}`);
    expect(JSON.stringify(content)).not.toContain('asha.example');
    expect(sent('studio_shared')).toEqual([
      { target: 'design', target_id: L.id, channel: 'system_sheet' },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// TC5.4: Saved, Adapt, the project carousel, the same-maker rail and "See all".
// ---------------------------------------------------------------------------------------------

const projectImage = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  file_id: uuid(0xa00 + parseInt(id.slice(-3), 16)),
  url: `${TATVA_IMAGES}${id}/display/1`,
  width: 800,
  height: 600,
  alt: 'Living room',
  caption: null,
  crop: null,
  pair: null,
  ...over,
});
const PAIR_KEY = uuid(0x5555);
/** Nine positions: four photos, the design's own photo (5th), three more, then a before and after pair. */
const NINE = [
  ...[0x211, 0x212, 0x213, 0x214].map((n) => projectImage(uuid(n))),
  projectImage(D.idea.id),
  ...[0x216, 0x217, 0x218].map((n) => projectImage(uuid(n))),
  projectImage(uuid(0x219), {
    pair: { key: PAIR_KEY, role: 'before', with_image_id: uuid(0x21a) },
  }),
  projectImage(uuid(0x21a), {
    pair: { key: PAIR_KEY, role: 'after', with_image_id: uuid(0x219) },
  }),
];
const projectOf = (images: ReturnType<typeof projectImage>[]) => ({
  id: D.idea.project_id,
  title: 'Courtyard home',
  room_type: 'living',
  locality: null,
  year: 2026,
  description: null,
  ai_edited: false,
  first_published_at: T0,
  professional: {
    id: PRO.id,
    slug: PRO.slug,
    display_name: PRO.display_name,
    primary_category: { id: uuid(0x600), slug: 'interior-designer', name: 'Interior designer' },
  },
  images,
  cover_image_id: null,
  viewer: null,
  is_sample: false,
});
const PROJECT_PATH = `GET /portfolio-projects/${D.idea.project_id}`;
const idea = (over: Partial<StudioDesignDetail> = {}) => {
  const d = detailOf(over);
  routes[`GET /studio/designs/${d.id}`] = () => d;
  routes[`GET /studio/designs/${d.id}/attribution`] = () => attribution();
  return d;
};
const viewerScroller = () =>
  screen.UNSAFE_getAllByType(ScrollView).find((v) => v.props.pagingEnabled)!;
const NO_SOCIAL = /\b(like|likes|liked|heart|comment|comments)\b/i;

describe('Saved and no social counts (D-TC-82)', () => {
  it('reads "Saved" at open when the community answer says so', async () => {
    idea();
    routes[`GET /studio/designs/${D.id}/community`] = () => ({
      likes_count: 0,
      liked: false,
      comments_count: 0,
      saved: true,
    });
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByRole('button', { name: 'Saved' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('a failed community read leaves "Save" and logs', async () => {
    idea();
    routes[`GET /studio/designs/${D.id}/community`] = fail(new ApiError('RATE_LIMITED', 429, 'r'));
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(mockBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'ST-02 community not loaded' }),
    );
  });

  it('draws no like, heart, comment or count control on either screen', async () => {
    idea({ related: [design(2)] });
    routes[`GET /studio/designs/${D.id}/community`] = () => ({
      likes_count: 3,
      liked: true,
      comments_count: 2,
      saved: false,
    });
    const first = await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByText(NO_SOCIAL)).toBeNull();
    expect(screen.queryByLabelText(NO_SOCIAL)).toBeNull();
    first.unmount();
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.queryByText(NO_SOCIAL)).toBeNull();
    expect(screen.queryByLabelText(NO_SOCIAL)).toBeNull();
    expect(mockRequest.mock.calls.map((c) => c[0])).not.toContain(
      `/studio/designs/${L.id}/community`,
    );
  });
});

describe('"Adapt to my room" (D-TC-84)', () => {
  it('shows on an idea design while the design status is on, and opens DS-02 from the idea', async () => {
    idea();
    routes['GET /design/status'] = () => ({ enabled: true });
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByText('Adapt to my room'));
    expect(mockPush).toHaveBeenCalledWith(`/design/new?idea=${D.idea.id}`);
  });

  it('is hidden while the design status is off', async () => {
    idea();
    routes['GET /design/status'] = () => ({ enabled: false });
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByText('Adapt to my room')).toBeNull();
  });

  it('is hidden for the maker', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, professional: { id: PRO.id, slug: PRO.slug, verification_status: 'verified' } },
    };
    idea();
    routes['GET /design/status'] = () => ({ enabled: true });
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByText('Adapt to my room')).toBeNull();
  });

  it('is absent on a library design', async () => {
    routes['GET /design/status'] = () => ({ enabled: true });
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    expect(screen.queryByText('Adapt to my room')).toBeNull();
  });
});

describe('the project carousel (D-TC-85)', () => {
  it('shows three skeleton slots while the project loads', async () => {
    idea();
    routes[PROJECT_PATH] = () => new Promise(() => undefined);
    await show(<StudioDesignScreen id={D.id} />);
    // The slots are hidden from screen readers (the section says it is busy).
    expect(
      screen.getAllByTestId('project-photo-skeleton', { includeHiddenElements: true }),
    ).toHaveLength(3);
    expect(screen.getByTestId('project-photos-loading').props.accessibilityState).toEqual({
      busy: true,
    });
  });

  it('shows the other 8 photos in project order, opens the viewer at the tapped one, and swipes', async () => {
    idea();
    routes[PROJECT_PATH] = () => projectOf(NINE);
    await show(<StudioDesignScreen id={D.id} />);
    const strip = within(screen.getByTestId('studio-project-strip'));
    const tiles = strip.getAllByRole('button');
    expect(tiles.map((t) => t.props.accessibilityLabel as string)).toEqual([
      'Photo 1 of 9, Courtyard home',
      'Photo 2 of 9, Courtyard home',
      'Photo 3 of 9, Courtyard home',
      'Photo 4 of 9, Courtyard home',
      'Photo 6 of 9, Courtyard home',
      'Photo 7 of 9, Courtyard home',
      'Photo 8 of 9, Courtyard home',
      'Photo 9 of 9, Courtyard home',
    ]);
    fireEvent.press(tiles[2]!);
    expect(screen.getByLabelText('Close')).toBeTruthy();
    expect(screen.getByText('3 of 9')).toBeTruthy();
    expect(screen.getByLabelText('Photo 3 of 9')).toBeTruthy();
    // A swipe to the pair (position 9) changes the index; the toggle shows the before side.
    fireEvent(viewerScroller(), 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x: 390 * 8, y: 0 } },
    });
    expect(screen.getByText('9 of 9')).toBeTruthy();
    const before = `${TATVA_IMAGES}${uuid(0x219)}/display/1`;
    fireEvent.press(screen.getByRole('tab', { name: 'Before' }));
    const uris = screen
      .UNSAFE_getAllByType(Image)
      .map((i) => (i.props.source as { uri?: string } | undefined)?.uri);
    expect(uris).toContain(before);
  });

  it('sends studio_carousel_swiped once, on close, with the furthest index; never without a swipe', async () => {
    idea();
    routes[PROJECT_PATH] = () => projectOf(NINE);
    await show(<StudioDesignScreen id={D.id} />);
    const tiles = () => within(screen.getByTestId('studio-project-strip')).getAllByRole('button');
    // Opened and closed without a swipe: nothing.
    fireEvent.press(tiles()[2]!);
    fireEvent.press(screen.getByLabelText('Close'));
    expect(sent('studio_carousel_swiped')).toEqual([]);
    // Swiped forward twice and back once: the furthest index, once, on close.
    fireEvent.press(tiles()[2]!);
    fireEvent.press(screen.getByLabelText('Next photo'));
    fireEvent.press(screen.getByLabelText('Next photo'));
    fireEvent.press(screen.getByLabelText('Previous photo'));
    expect(sent('studio_carousel_swiped')).toEqual([]);
    fireEvent.press(screen.getByLabelText('Close'));
    expect(sent('studio_carousel_swiped')).toEqual([{ index: 4 }]);
    expect(mockTrack.mock.calls.find((c) => c[0] === 'studio_carousel_swiped')?.[2]).toBe('ST-02');
  });

  it('shows no strip and no "1 of 1" for a one-position project', async () => {
    idea();
    routes[PROJECT_PATH] = () => projectOf([projectImage(D.idea.id)]);
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByTestId('studio-project-strip')).toBeNull();
    expect(screen.queryByTestId('project-photos-loading')).toBeNull();
    expect(screen.queryByText('1 of 1')).toBeNull();
  });

  it('hides the strip and logs when the project read fails', async () => {
    idea();
    routes[PROJECT_PATH] = fail(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByTestId('studio-project-strip')).toBeNull();
    expect(screen.queryByTestId('project-photos-loading')).toBeNull();
    expect(mockBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'ST-02 project not loaded' }),
    );
    expect(screen.getByRole('header', { name: 'Design number 1' })).toBeTruthy();
  });

  it('opens without animation under reduced motion (the viewer’s own rule)', async () => {
    const original = AccessibilityInfo.isReduceMotionEnabled;
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(true));
    try {
      idea();
      routes[PROJECT_PATH] = () => projectOf(NINE);
      await show(<StudioDesignScreen id={D.id} />);
      fireEvent.press(
        within(screen.getByTestId('studio-project-strip')).getAllByRole('button')[0]!,
      );
      await flush();
      const modal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.visible === true)!;
      expect(modal.props.animationType).toBe('none');
    } finally {
      AccessibilityInfo.isReduceMotionEnabled = original;
    }
  });
});

describe('"From {first}" (D-TC-86)', () => {
  it('shows the same-maker designs, each opening ST-02 with from related', async () => {
    idea();
    const others = [design(3, { title: 'Garden flat' }), design(4, { title: 'Spa bathroom' })];
    routes[`GET /studio/designs/${D.id}/same-maker`] = () => ({ data: others });
    await show(<StudioDesignScreen id={D.id} />);
    const rail = within(screen.getByTestId('studio-same-maker'));
    expect(rail.getByRole('header', { name: 'From Kavya' })).toBeTruthy();
    expect(rail.getByText('Garden flat')).toBeTruthy();
    expect(rail.getByText('Spa bathroom')).toBeTruthy();
    fireEvent.press(rail.getAllByTestId('idea-photo')[0]!);
    expect(mockPush).toHaveBeenCalledWith(`/studio/${others[0]!.id}`);
    expect(sent('studio_design_opened')).toEqual([{ design_id: others[0]!.id, from: 'related' }]);
  });

  it('is hidden when empty or failing, and never asked on a library design', async () => {
    idea();
    routes[`GET /studio/designs/${D.id}/same-maker`] = () => ({ data: [] });
    const first = await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByTestId('studio-same-maker')).toBeNull();
    first.unmount();
    routes[`GET /studio/designs/${D.id}/same-maker`] = fail(new Error('down'));
    const second = await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByTestId('studio-same-maker')).toBeNull();
    expect(screen.queryByText('From Kavya')).toBeNull();
    second.unmount();
    routes[`GET /studio/library-designs/${L.id}`] = () => L;
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    expect(mockRequest.mock.calls.map((c) => c[0])).not.toContain(
      `/studio/designs/${L.id}/same-maker`,
    );
  });
});

describe('"See all" to ST-04 (D-TC-87)', () => {
  it('opens the category page from both ST-02 screens', async () => {
    idea({ related: [design(2)] });
    const first = await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByRole('link', { name: 'See all in Living rooms' }));
    expect(mockPush).toHaveBeenLastCalledWith('/studio/category/living-rooms?from=detail');
    first.unmount();
    routes[`GET /studio/library-designs/${L.id}`] = () => ({
      ...L,
      related: [{ kind: 'idea_design', design: design(2) }],
    });
    routes[`GET /studio/designs/${L.id}/attribution`] = () => libraryAttribution();
    await show(<LibraryDesignScreen id={L.id} />);
    fireEvent.press(screen.getByRole('link', { name: 'See all in Pooja corners' }));
    expect(mockPush).toHaveBeenLastCalledWith('/studio/category/pooja-corners?from=detail');
  });

  it('ST-04 reports from detail when opened from "See all", through its route', async () => {
    const PAGE = {
      id: uuid(0x800),
      slug: 'living-rooms',
      name: 'Living rooms',
      descriptor: null,
      rooms: ['living'],
    };
    routes['GET /studio/categories/living-rooms'] = () => PAGE;
    routes['GET /studio/feed'] = () => ({ data: [], next_cursor: null });
    mockParams = { slug: 'living-rooms', from: 'detail' };
    const first = await show(<StudioCategoryRoute />);
    expect(sent('studio_category_opened')).toEqual([{ category_id: PAGE.id, from: 'detail' }]);
    first.unmount();
    mockTrack.mockReset();
    // Any other value is a link.
    mockParams = { slug: 'living-rooms', from: 'somewhere' };
    const second = await show(<StudioCategoryRoute />);
    expect(sent('studio_category_opened')).toEqual([{ category_id: PAGE.id, from: 'link' }]);
    second.unmount();
    mockTrack.mockReset();
    await show(<CategoryPage slug="living-rooms" />);
    expect(sent('studio_category_opened')).toEqual([{ category_id: PAGE.id, from: 'link' }]);
  });
});
