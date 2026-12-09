import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as RN from 'react-native';
import { Image, Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ProfileScreen from '@/app/professionals/[slug]/index';
import ProjectAtWebPathRoute from '@/app/professionals/[slug]/work/[projectId]';
import ProjectByIdRoute from '@/app/projects/[id]';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { flushEvents, resetAnalytics } from '@/lib/analytics';
import { peekCard, resetDiscoveryCache } from '@/lib/discovery';
import { routeFor } from '@/lib/routing';
import { isReturnPath, signInFlow } from '@/lib/sign-in-flow';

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
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: () => null,
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

jest.mock('@/components/RoleSwitchSheet', () => {
  const { Text } = jest.requireActual<typeof RN>('react-native');
  return {
    RoleSwitchSheet: ({ visible }: { visible: boolean }) =>
      visible ? <Text>Role sheet</Text> : null,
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

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PRO_ID = id(10);
const ME: Me = {
  id: id(1),
  name: 'Ananya Rao',
  phone_last2: '10',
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
const mockAuth = { state: { kind: 'signed_out' } as AuthState, setMe: jest.fn() };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const ref = (n: number, name: string) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
});
const ID_DESIGNER = ref(100, 'Interior Designer');
const project = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(500 + n),
  title: `Project ${n}`,
  room_type: 'kitchen',
  cover: null,
  image_count: 4,
  ai_edited: false,
  first_published_at: '2026-08-01T05:30:00.000Z',
  ...extra,
});
const AT = '2026-08-12T05:30:00.000Z';
const PROFILE = {
  id: PRO_ID,
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  business_name: 'Rao Design Studio',
  headline: null,
  bio: 'We design calm, practical homes for families in Gurugram.',
  primary_category: ID_DESIGNER,
  categories: [ID_DESIGNER, ref(101, 'Modular')],
  services: [ref(200, 'Wardrobes')],
  localities: [ref(300, 'DLF Phase 2'), ref(301, 'Golf Course Road'), ref(302, 'Sector 56')],
  years_experience: 9,
  team_size: 6,
  cover: null,
  verification: {
    verified_at: AT,
    checked_doc_types: ['gov_photo_id', 'gst_certificate'],
    coa_checked_at: null,
    references_confirmed: 2,
    checks: [
      { kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: AT },
      { kind: 'business_proof', doc_type: 'gst_certificate', count: null, checked_at: AT },
    ],
  },
  first_reply_median_s: 3 * 3600,
  is_sample: false,
  projects: [project(1, { ai_edited: true }), project(2)],
  share_url: 'https://tatva.example/professionals/kavya-rao',
  viewer: null as null | Record<string, unknown>,
};
const VIEWER = {
  is_self: false,
  saved: false,
  conversation_id: null,
  conversation_status: null,
  can_contact: true,
  contact_disabled_reason: null,
  reenquiry_after: null,
  following: false,
  reported_at: null,
};

const img = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(700 + n),
  url: `https://img.example/${n}.jpg`,
  width: 1600,
  height: 1200,
  alt: `Photo ${n}`,
  caption: null,
  crop: null,
  pair: null,
  ...extra,
});
const PAIR_KEY = id(900);
const PROJECT = {
  id: id(501),
  title: '3 BHK apartment, Golf Course Road',
  room_type: 'living',
  locality: ref(301, 'Golf Course Road'),
  year: 2026,
  description: 'A full interior for a family of four.',
  ai_edited: true,
  first_published_at: AT,
  professional: {
    id: PRO_ID,
    slug: 'kavya-rao',
    display_name: 'Kavya Rao',
    primary_category: ID_DESIGNER,
  },
  images: [
    img(1, { caption: 'Living room, oak veneer panelling' }),
    img(2, { caption: 'Passage storage' }),
    img(3, { pair: { key: PAIR_KEY, role: 'before', with_image_id: id(704) } }),
    img(4, {
      caption: 'Dining wall',
      pair: { key: PAIR_KEY, role: 'after', with_image_id: id(703) },
    }),
  ],
  cover_image_id: id(701),
  viewer: null,
};

let onProfile: (slug: string) => unknown;
let onProject: () => unknown;
const notFound = () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r'));

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockFiles.clear();
  mockParams = { slug: 'kavya-rao', from: 'H-30' };
  mockAuth.state = { kind: 'signed_in', me: ME };
  resetDiscoveryCache();
  resetAnalytics();
  signInFlow.reset();
  onProfile = () => ({ ...PROFILE, viewer: VIEWER });
  onProject = () => PROJECT;
  mockRequest.mockImplementation((path) => {
    if (path === '/events') return Promise.resolve({ results: [] });
    if (path.startsWith('/portfolio-projects/')) {
      const v = onProject();
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    if (path.startsWith('/professionals/')) {
      const v = onProfile(decodeURIComponent(path.split('/')[2]!));
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const netinfo = () =>
  jest.requireMock<{ __emit: (s: object) => void }>('@react-native-community/netinfo');
afterEach(() => {
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (
  name: string | RegExp,
  role: 'button' | 'link' | 'tab' | 'imagebutton' = 'button',
) => {
  await act(async () => {
    fireEvent.press(screen.getAllByRole(role, { name })[0]!);
    await Promise.resolve();
  });
  await flush();
};
const events = async () => {
  await act(async () => {
    await flushEvents();
  });
  return mockRequest.mock.calls
    .filter(([p]) => p === '/events')
    .flatMap(
      ([, o]) => (o!.body as { events: { name: string; props: Record<string, unknown> }[] }).events,
    );
};
const asPro = (roles: Me['roles']) =>
  (mockAuth.state = {
    kind: 'signed_in',
    me: { ...ME, active_role: 'professional', roles, professional: { id: id(99) } } as Me,
  });

describe('H-32 profile', () => {
  it('homeowner: work, identity and trust in order, and one Message action', async () => {
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByRole('header', { name: 'Kavya Rao' })).toBeTruthy();
    expect(screen.getByText('Rao Design Studio')).toBeTruthy();
    expect(
      screen.getByText('Verified by Tatva: identity and business checked, Aug 2026'),
    ).toBeTruthy();
    for (const line of [
      'Interior Designer, Modular',
      'Works in DLF Phase 2, Golf Course Road, Sector 56',
      '9 years of experience',
      'Team of 6',
      'Usually replies in 3 hours',
    ])
      expect(screen.getByText(line)).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name: 'Project 1, Kitchen · 4 photos, Edited or created with AI',
      }),
    ).toBeTruthy();
    expect(
      screen.getByText('We design calm, practical homes for families in Gurugram.'),
    ).toBeTruthy();
    expect(screen.getByText('Wardrobes')).toBeTruthy();
    expect(
      screen.getByText('Tatva never shares phone numbers. Message Kavya here to start.'),
    ).toBeTruthy();
    await press('Message Kavya');
    // P9: with no conversation the homeowner opens M-03 for this professional.
    expect(mockPush).toHaveBeenCalledWith('/messages/new/kavya-rao');
    expect((await events()).find((e) => e.name === 'profile_viewed')?.props).toEqual({
      professional_id: PRO_ID,
      source_screen_id: 'H-30',
      viewer_role: 'homeowner',
    });
  });

  it("the professional's own approved photo is the avatar; a project cover leaves initials (MVP-T5)", async () => {
    const pic = (n: number, url: string) => ({
      file_id: id(n),
      url,
      width: 800,
      height: 800,
      alt: 'Work by Kavya Rao',
    });
    // The avatar is the one element labelled with the name: a host Image, or the initials.
    const avatarUri = () =>
      (screen.getByLabelText('Kavya Rao').props as { source?: { uri?: string } }).source?.uri ??
      null;

    onProfile = () => ({ ...PROFILE, cover: pic(800, 'https://img.test/own.jpg'), viewer: VIEWER });
    const first = show(<ProfileScreen />);
    await flush();
    expect(avatarUri()).toBe('https://img.test/own.jpg');
    first.unmount();

    resetDiscoveryCache();
    const work = pic(801, 'https://img.test/work.jpg');
    onProfile = () => ({
      ...PROFILE,
      cover: work,
      projects: [project(1, { cover: work }), project(2)],
      viewer: VIEWER,
    });
    show(<ProfileScreen />);
    await flush();
    expect(avatarUri()).toBeNull();
  });

  it('a project opens at the web path with the source screen', async () => {
    show(<ProfileScreen />);
    await flush();
    await press(/^Project 2/, 'link');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]/work/[projectId]',
      params: { slug: 'kavya-rao', projectId: id(502), from: 'H-32' },
    });
  });

  it('guest: Message signs in and lands on M-03 for this professional (AUTH-014, P9)', async () => {
    mockAuth.state = { kind: 'signed_out' };
    onProfile = () => PROFILE;
    show(<ProfileScreen />);
    await flush();
    await press('Message Kavya');
    expect(signInFlow.get().context).toBe('Sign in to message Kavya');
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    signInFlow.finish();
    expect(routeFor('home')).toBe('/messages/new/kavya-rao');
    expect(routeFor('home')).toBe('/home');
  });

  it('own profile: how homeowners see it, Edit profile, no Message and no profile_viewed', async () => {
    onProfile = () => ({
      ...PROFILE,
      viewer: { ...VIEWER, is_self: true, contact_disabled_reason: 'own_profile' },
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByText('This is how homeowners see your profile')).toBeTruthy();
    await press('Edit profile');
    expect(mockPush).toHaveBeenCalledWith('/pro/profile');
    expect(screen.queryByRole('button', { name: 'Message Kavya' })).toBeNull();
    expect((await events()).some((e) => e.name === 'profile_viewed')).toBe(false);
  });

  it('a professional with a homeowner profile is asked to switch; one without, to add one', async () => {
    asPro(['homeowner', 'professional']);
    show(<ProfileScreen />).unmount();
    show(<ProfileScreen />);
    await flush();
    await press('Message Kavya');
    expect(screen.getByText('Switch to your homeowner profile to send enquiries.')).toBeTruthy();
    await press('Switch role');
    expect(screen.getByText('Role sheet')).toBeTruthy();
  });

  it('professional only: Add a homeowner profile', async () => {
    asPro(['professional']);
    show(<ProfileScreen />);
    await flush();
    await press('Message Kavya');
    expect(
      screen.getByText("You don't have a homeowner profile yet. Add one to switch."),
    ).toBeTruthy();
  });

  it('restricted viewer: the action is off with its reason', async () => {
    onProfile = () => ({
      ...PROFILE,
      viewer: { ...VIEWER, can_contact: false, contact_disabled_reason: 'account_restricted' },
    });
    show(<ProfileScreen />);
    await flush();
    const b = screen.getByRole('button', { name: 'Message Kavya' });
    expect(b.props.accessibilityState).toMatchObject({ disabled: true });
    expect(b.props.accessibilityHint).toBe(
      "Your account is restricted, so you can't send messages right now.",
    );
  });

  it('not available: one screen for every cause, back to Discover', async () => {
    onProfile = notFound;
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByText('This professional is no longer available')).toBeTruthy();
    expect(screen.getByText('You can find other verified professionals in Discover.')).toBeTruthy();
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    await press('Back to Discover');
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('load failure offers Try again', async () => {
    onProfile = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByText("We couldn't load this profile")).toBeTruthy();
    onProfile = () => PROFILE;
    await press('Try again');
    expect(screen.getByRole('header', { name: 'Kavya Rao' })).toBeTruthy();
  });

  it('offline: the saved copy with its time, and Message waits for a connection', async () => {
    const first = show(<ProfileScreen />);
    await flush();
    first.unmount();
    onProfile = () => Promise.reject(new NetworkError('r', false));
    show(<ProfileScreen />);
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Message Kavya' }).props.accessibilityHint).toBe(
      'Connect to contact Kavya.',
    );
  });

  it('a previous slug is replaced by the current one (D-P8-18)', async () => {
    mockParams = { slug: 'kavya-old' };
    show(<ProfileScreen />);
    await flush();
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'kavya-rao' },
    });
  });

  it('arriving from a card: the name shows at once and Message waits for the profile', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    onProfile = () => new Promise((r) => (resolve = r));
    peekCard({
      id: PRO_ID,
      slug: 'kavya-rao',
      display_name: 'Kavya Rao',
      business_name: null,
      primary_category: ID_DESIGNER,
      categories: [ID_DESIGNER],
      localities: [],
      years_experience: null,
      cover: null,
      verified_at: AT,
      first_reply_median_s: null,
      is_sample: false,
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByRole('header', { name: 'Kavya Rao' })).toBeTruthy();
    expect(screen.getByLabelText('Loading the profile')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Message Kavya' }).props.accessibilityHint).toBe(
      'Loading the profile',
    );
    resolve({ ...PROFILE, viewer: VIEWER });
    await flush();
    expect(screen.getByText('Team of 6')).toBeTruthy();
  });

  it('long content: more areas in a sheet, six projects then Show all, and Read more', async () => {
    onProfile = () => ({
      ...PROFILE,
      bio: 'A'.repeat(300),
      localities: [...PROFILE.localities, ref(303, 'Sushant Lok'), ref(304, 'Sector 54')],
      projects: Array.from({ length: 8 }, (_, i) => project(i + 1)),
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.getAllByRole('link', { name: /^Project / })).toHaveLength(6);
    await press('Show all 8 projects');
    expect(screen.getAllByRole('link', { name: /^Project / })).toHaveLength(8);
    await press('and 2 more');
    expect(screen.getByText('Sector 54')).toBeTruthy();
    await press('Read more');
    expect(screen.queryByRole('button', { name: 'Read more' })).toBeNull();
  });

  it('no projects: one plain sentence; Message stays', async () => {
    onProfile = () => ({
      ...PROFILE,
      projects: [],
      team_size: null,
      business_name: null,
      first_reply_median_s: null,
      is_sample: false,
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByText("Kavya hasn't published any projects right now.")).toBeTruthy();
    expect(screen.queryByText(/Team of/)).toBeNull();
    expect(screen.queryByText(/Usually replies/)).toBeNull();
    expect(screen.getByText('ID')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Message Kavya' }).props.accessibilityState,
    ).toMatchObject({ disabled: false });
  });

  it('share uses the system sheet with the canonical link and "{name} on Tatva"', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    show(<ProfileScreen />);
    await flush();
    await press('Share profile');
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://tatva.example/professionals/kavya-rao',
        title: 'Kavya Rao on Tatva',
      }),
    );
  });
});

describe('H-33 What Tatva checked', () => {
  it('opens from the verification row with the checks, and is counted', async () => {
    show(<ProfileScreen />);
    await flush();
    await press('Verified by Tatva. See what was checked');
    expect(screen.getByText('What Tatva checked')).toBeTruthy();
    expect(screen.getByText('Government photo ID')).toBeTruthy();
    expect(screen.getByText('Business proof (GST certificate)')).toBeTruthy();
    expect(screen.getAllByText('Checked on Wed 12 Aug 2026')).toHaveLength(2);
    expect(screen.queryByText(/GSTIN|\d{6,}/)).toBeNull();
    expect((await events()).find((e) => e.name === 'verification_facts_opened')?.props).toEqual({
      professional_id: PRO_ID,
    });
  });

  it('offline: How verification works waits for a connection', async () => {
    show(<ProfileScreen />);
    await flush();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await press('Verified by Tatva. See what was checked');
    const link = screen.getByRole('button', { name: 'How verification works' });
    expect(link.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('Connect to open this page.')).toBeTruthy();
  });
});

describe('H-34 project', () => {
  beforeEach(() => {
    mockParams = { slug: 'kavya-rao', projectId: id(501), from: 'H-32' };
  });

  it('title, facts, Tatva AI declaration, photos with captions, a pair block and the professional strip', async () => {
    show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.getByRole('header', { name: '3 BHK apartment, Golf Course Road' })).toBeTruthy();
    for (const f of ['Living room', 'Golf Course Road', '2026', '4 photos'])
      expect(screen.getByText(f)).toBeTruthy();
    expect(
      screen.getByText('Edited or created with AI, as declared by the professional'),
    ).toBeTruthy();
    expect(screen.getByText('A full interior for a family of four.')).toBeTruthy();
    expect(screen.getByText('Passage storage')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'After' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText('Dining wall')).toBeTruthy();
    await press('Before', 'tab');
    expect(screen.queryByText('Dining wall')).toBeNull();
    await press('Kavya Rao, Interior Designer, verified. View profile', 'link');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'kavya-rao', from: 'H-34' },
    });
    expect((await events()).find((e) => e.name === 'portfolio_project_viewed')?.props).toEqual({
      professional_id: PRO_ID,
      project_id: id(501),
      image_count: 4,
      source_screen_id: 'H-32',
    });
  });

  it('a photo opens the viewer at it; a pair is one position with its own toggle', async () => {
    show(<ProjectAtWebPathRoute />);
    await flush();
    await press('Passage storage', 'imagebutton');
    expect(screen.getByLabelText('Photo 2 of 3')).toBeTruthy();
    await press('Next photo');
    expect(screen.getByLabelText('Photo 3 of 3')).toBeTruthy();
    expect(screen.getAllByRole('tab', { name: 'Before' }).length).toBeGreaterThan(1);
  });

  it('opens at a given photo from the route (A2 C-02)', async () => {
    mockParams = { id: id(501), image: id(704) };
    show(<ProjectByIdRoute />);
    await flush();
    expect(screen.getByLabelText('Photo 3 of 3')).toBeTruthy();
  });

  it('a photo that fails says so in place and retries on tap', async () => {
    show(<ProjectAtWebPathRoute />);
    await flush();
    const images = screen.UNSAFE_getAllByType(Image);
    act(() => fireEvent(images[1]!, 'error'));
    expect(screen.getByText("This photo didn't load. Tap to try again.")).toBeTruthy();
    await press("This photo didn't load. Tap to try again.", 'imagebutton');
    expect(screen.queryByText("This photo didn't load. Tap to try again.")).toBeNull();
  });

  it('owner: no Message action', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: {
        ...ME,
        active_role: 'professional',
        roles: ['professional'],
        professional: { id: PRO_ID },
      } as Me,
    };
    show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.queryByRole('button', { name: 'Message Kavya' })).toBeNull();
    expect((await events()).some((e) => e.name === 'portfolio_project_viewed')).toBe(false);
  });

  it('guest: Message signs in and lands on M-03 for the project’s professional (P9)', async () => {
    mockAuth.state = { kind: 'signed_out' };
    show(<ProjectAtWebPathRoute />);
    await flush();
    await press('Message Kavya');
    expect(routeFor('home')).toBe('/messages/new/kavya-rao');
  });

  it('not available: back to the profile while it exists, else to Discover', async () => {
    onProject = notFound;
    const first = show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.getByText('This project is no longer available')).toBeTruthy();
    expect(screen.getByText('The professional may have hidden or removed it.')).toBeTruthy();
    await press("See Kavya's profile");
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'kavya-rao' },
    });
    first.unmount();
    onProfile = notFound;
    show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.getByRole('button', { name: 'Back to Discover' })).toBeTruthy();
  });

  it('load failure offers Try again', async () => {
    onProject = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.getByText("We couldn't load this project")).toBeTruthy();
    expect(within(screen.root).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('guest return paths (D-P8-35b)', () => {
  it('accepts only profile and project screens', () => {
    expect(isReturnPath('/professionals/kavya-rao')).toBe(true);
    expect(isReturnPath(`/professionals/kavya-rao/work/${id(1)}`)).toBe(true);
    expect(isReturnPath(`/projects/${id(1)}`)).toBe(true);
    expect(isReturnPath('https://evil.example')).toBe(false);
    expect(isReturnPath('/account/delete')).toBe(false);
    signInFlow.startGated('Sign in', '/account/delete');
    expect(signInFlow.get().returnTo).toBeNull();
  });
});

describe('H-32 and H-34 block and report (P10, phase 5.6)', () => {
  const posts = (path: string) =>
    mockRequest.mock.calls.filter(([p, o]) => p === path && o?.method === 'POST');
  beforeEach(() => {
    const base = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/reports') return Promise.resolve({ report_id: id(800), status: 'open' });
      if (path === '/blocks')
        return Promise.resolve({
          blocked_user_id: id(11),
          created_at: AT,
          blocked_user: {
            user_id: id(11),
            display_name: 'Kavya Rao',
            is_professional: true,
            avatar: null,
            blocked_at: AT,
          },
        });
      if (path.startsWith('/conversations?'))
        return Promise.resolve({
          data: [],
          next_cursor: null,
          meta: { unread_conversations: 0, new_total: null },
        });
      return base(path, opts);
    });
  });
  const pressText = async (text: string) => {
    await act(async () => {
      fireEvent.press(screen.getByText(text));
      await Promise.resolve();
    });
    await flush();
  };

  it('H-32: the top bar overflow reports the professional by profile', async () => {
    show(<ProfileScreen />);
    await flush();
    await press('More options');
    await pressText('Block or report');
    await pressText('Report Kavya');
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Fake or misleading' }));
      await Promise.resolve();
    });
    await press('Send report');
    expect(posts('/reports')[0]![1]?.body).toEqual({
      target_type: 'user',
      professional_id: PRO_ID,
      reason: 'fake',
      source_screen_id: 'H-32',
    });
    expect(screen.getByText('Thanks. Our team will review this.')).toBeTruthy();
  });

  it('H-32: blocking from the sheet reads the profile again', async () => {
    show(<ProfileScreen />);
    await flush();
    const reads = () =>
      mockRequest.mock.calls.filter(([p]) => p.startsWith('/professionals/')).length;
    const before = reads();
    onProfile = () => ({
      ...PROFILE,
      viewer: { ...VIEWER, can_contact: false, contact_disabled_reason: 'blocked' },
    });
    await press('More options');
    await pressText('Block or report');
    await pressText('Block Kavya');
    await press('Block Kavya');
    expect(posts('/blocks')[0]![1]?.body).toEqual({
      professional_id: PRO_ID,
      source_screen_id: 'H-32',
    });
    expect(reads()).toBeGreaterThan(before);
    expect(screen.getByText("You can't contact this professional.")).toBeTruthy();
  });

  it("H-32: no overflow on one's own profile (H5)", async () => {
    onProfile = () => ({
      ...PROFILE,
      viewer: { ...VIEWER, is_self: true, contact_disabled_reason: 'own_profile' },
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });

  it('H-32: a guest signs in first and comes back to the profile', async () => {
    mockAuth.state = { kind: 'signed_out' };
    onProfile = () => PROFILE;
    show(<ProfileScreen />);
    await flush();
    await press('More options');
    await pressText('Block or report');
    expect(signInFlow.get().context).toBe('Sign in to report this');
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(posts('/reports')).toHaveLength(0);
  });

  it('H-32: blocked either way turns contact off and the reporter sees their report', async () => {
    onProfile = () => ({
      ...PROFILE,
      viewer: {
        ...VIEWER,
        can_contact: false,
        contact_disabled_reason: 'blocked',
        reported_at: '2026-10-01T05:30:00.000Z',
      },
    });
    show(<ProfileScreen />);
    await flush();
    expect(screen.getByText("You can't contact this professional.")).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Message Kavya/ }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByText('You reported this profile on Thu 1 Oct 2026. Our team is reviewing it.'),
    ).toBeTruthy();
  });

  it('H-34: the overflow reports the project, and the viewer reports a photo', async () => {
    mockParams = { slug: 'kavya-rao', projectId: id(501), from: 'H-32' };
    show(<ProjectAtWebPathRoute />);
    await flush();
    await press('More options');
    await pressText('Report this project');
    expect(screen.getByText('Report this project', { exact: true })).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Copyright' }));
      await Promise.resolve();
    });
    await press('Send report');
    expect(posts('/reports')[0]![1]?.body).toEqual({
      target_type: 'portfolio_project',
      target_id: id(501),
      reason: 'copyright',
      source_screen_id: 'H-34',
    });
    await press('Passage storage', 'imagebutton');
    await press('Report this photo');
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Inappropriate content' }));
      await Promise.resolve();
    });
    await press('Send report');
    expect(posts('/reports')[1]![1]?.body).toEqual({
      target_type: 'portfolio_image',
      target_id: id(702),
      reason: 'inappropriate',
      source_screen_id: 'H-34',
    });
  });

  it("H-34: blocked turns contact off and shows the reporter's banner", async () => {
    mockParams = { slug: 'kavya-rao', projectId: id(501), from: 'H-32' };
    onProject = () => ({
      ...PROJECT,
      viewer: {
        is_self: false,
        can_contact: false,
        contact_disabled_reason: 'blocked',
        reported_at: '2026-10-01T05:30:00.000Z',
      },
    });
    show(<ProjectAtWebPathRoute />);
    await flush();
    expect(screen.getByText("You can't contact this professional.")).toBeTruthy();
    expect(
      screen.getByText("You reported this on Thu 1 Oct 2026. It's being reviewed."),
    ).toBeTruthy();
  });
});
