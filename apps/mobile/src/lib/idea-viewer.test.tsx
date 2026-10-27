import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { IdeaDetail, Me, PortfolioProjectPublic, ProfessionalProfile } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IdeaScreen } from '@/components/ideas/IdeaScreen';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { resetDiscoveryCache } from './discovery';

// C-02 Idea detail after the canvas polish (tatva-canvas C-02): on-image AppBar and counter, the
// maker card with the verified line to H-33, the sticky action bar, the project and maker strips,
// related ideas in the masonry with "How related ideas are chosen", and the overflow with Report.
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

const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    },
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
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const CAT = { id: uuid(0x500), slug: 'interior-designer', name: 'Interior Designer' };
const LOC = { id: uuid(0x600), slug: 'golf-course-road', name: 'Golf Course Road' };
const T0 = '2026-08-12T06:00:00.000Z';
const PROJECT_ID = uuid(0x300);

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
const mockStartGated = jest.fn<void, unknown[]>();
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: (...a: unknown[]) => mockStartGated(...a) },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

const image = (n: number) => ({
  file_id: uuid(0xf00 + n),
  display: `https://img.test/${n}/display`,
  thumb: `https://img.test/${n}/thumb`,
  w400: `https://img.test/${n}/w400`,
  w800: `https://img.test/${n}/w800`,
  width: 800,
  height: 800,
  placeholder_hash: null,
  alt: 'Bedroom by Kavya Rao',
});
const IDEA: IdeaDetail = {
  id: uuid(0x201),
  is_sample: false,
  project_id: PROJECT_ID,
  project_title: '3 BHK apartment, Golf Course Road',
  professional: PRO,
  image: image(1),
  room_type: 'bedroom',
  styles: [{ slug: 'warm-modern', name: 'Warm modern' }],
  caption: 'Master bedroom, wood panel headboard with sheer curtains',
  is_main: false,
  pair: null,
  published_at: T0,
  colours: [],
  position: { index: 2, count: 3 },
  category: CAT,
  locality: LOC,
};
const projectImage = (n: number) => ({
  id: uuid(0x200 + n),
  file_id: uuid(0xf00 + n),
  url: `https://img.test/${n}/display`,
  width: 800,
  height: 600,
  alt: `Photo ${n}`,
  caption: n === 2 ? 'Stone vessel basin' : null,
  crop: null,
  pair: null,
});
const PROJECT: PortfolioProjectPublic = {
  id: PROJECT_ID,
  title: IDEA.project_title,
  room_type: 'bedroom',
  locality: LOC,
  year: 2026,
  description: 'A full interior for a family of four.',
  ai_edited: false,
  first_published_at: T0,
  professional: {
    id: PRO.id,
    slug: PRO.slug,
    display_name: PRO.display_name,
    primary_category: CAT,
  },
  images: [projectImage(0), projectImage(1), projectImage(2)],
  cover_image_id: null,
  viewer: null,
  is_sample: false,
};
const PROFILE: ProfessionalProfile = {
  id: PRO.id,
  slug: PRO.slug,
  display_name: PRO.display_name,
  business_name: 'Rao Design Studio',
  headline: null,
  bio: null,
  primary_category: CAT,
  categories: [CAT],
  services: [],
  localities: [LOC],
  years_experience: null,
  team_size: null,
  cover: null,
  verification: {
    verified_at: T0,
    checked_doc_types: [],
    coa_checked_at: null,
    references_confirmed: 0,
    checks: [
      { kind: 'gov_photo_id', doc_type: null, count: null, checked_at: T0 },
      { kind: 'business_proof', doc_type: null, count: null, checked_at: T0 },
    ],
  },
  first_reply_median_s: null,
  projects: [
    {
      id: PROJECT_ID,
      title: IDEA.project_title,
      room_type: 'bedroom',
      cover: null,
      image_count: 3,
      ai_edited: false,
      first_published_at: T0,
    },
    {
      id: uuid(0x301),
      title: 'Builder floor, Sector 56',
      room_type: 'living',
      cover: {
        file_id: uuid(0xf10),
        url: 'https://img.test/cover',
        width: 800,
        height: 600,
        alt: 'Living room',
      },
      image_count: 4,
      ai_edited: false,
      first_published_at: T0,
    },
  ],
  share_url: '/professionals/kavya-rao',
  viewer: null,
  is_sample: false,
};

type Handler = () => unknown;
let routes: Record<string, Handler> = {};
let flags = { canvas: true, boards: true };
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockStartGated.mockReset();
  resetAppFlags();
  resetDiscoveryCache();
  flags = { canvas: true, boards: true };
  mockAuth.state = { kind: 'signed_in', me: ME };
  routes = {
    [`GET /ideas/${IDEA.id}`]: () => IDEA,
    [`GET /portfolio-projects/${PROJECT_ID}`]: () => PROJECT,
    [`GET /professionals/${PRO.slug}`]: () => PROFILE,
    [`GET /ideas/${IDEA.id}/related`]: () => ({ data: [], seed_id: IDEA.id, tiers_used: [] }),
  };
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve(flags);
    const hit = routes[key];
    return hit ? Promise.resolve(hit()) : Promise.reject(new Error(`unexpected ${key}`));
  });
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
async function show() {
  const r = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <IdeaScreen id={IDEA.id} />
      </ToastProvider>
    </SafeAreaProvider>,
  );
  goOnline();
  await flush();
  return r;
}

describe('C-02 header and photo', () => {
  it('draws the counter on the photo and no generic "Idea" title', async () => {
    await show();
    expect(screen.getByLabelText('Photo 2 of 3')).toBeTruthy();
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.queryByText('Idea')).toBeNull();
    expect(screen.getByLabelText('Back')).toBeTruthy();
  });

  it('the AppBar turns solid with the project title once the photo scrolls away', async () => {
    await show();
    expect(screen.getAllByText(IDEA.project_title)).toHaveLength(1);
    fireEvent.scroll(screen.getByTestId('idea-scroll'), {
      nativeEvent: { contentOffset: { y: 600 } },
    });
    expect(screen.getAllByText(IDEA.project_title)).toHaveLength(2);
  });

  it("tapping the photo opens the viewer on the project's photos", async () => {
    await show();
    expect(screen.queryByLabelText('Close')).toBeNull();
    fireEvent.press(screen.getByLabelText('Bedroom by Kavya Rao'));
    expect(screen.getByLabelText('Close')).toBeTruthy();
    // The viewer's own counter: photo 2 of the project's 3.
    expect(screen.getAllByLabelText('Photo 2 of 3').length).toBeGreaterThan(1);
  });
});

describe('C-02 content blocks', () => {
  it('fact tags, caption, description and the find link with the trade and area', async () => {
    await show();
    for (const t of ['Bedroom', 'Warm modern', 'Interior Designer', 'Golf Course Road', '2026']) {
      expect(screen.getByText(t)).toBeTruthy();
    }
    expect(screen.getByText(IDEA.caption!)).toBeTruthy();
    expect(screen.getByText('A full interior for a family of four.')).toBeTruthy();
    fireEvent.press(screen.getByText('Find Interior Designer professionals in Golf Course Road'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/discover/results',
      params: { category: CAT.id, locality: LOC.id },
    });
  });

  it('the maker card: business and trade, the verified line opening H-33, View profile', async () => {
    await show();
    expect(screen.getByText('Rao Design Studio, Interior Designer')).toBeTruthy();
    expect(
      screen.getByText('Verified by Tatva: identity and business checked, Aug 2026'),
    ).toBeTruthy();
    expect(
      screen.getByLabelText('Kavya Rao, Rao Design Studio, Interior Designer, verified'),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Verified by Tatva. See what was checked'));
    expect(screen.getByText('What Tatva checked')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('View profile'));
    expect(mockPush).toHaveBeenLastCalledWith('/professionals/kavya-rao');
  });

  it('More from this project opens the viewer; More from Kavya opens the other project', async () => {
    await show();
    expect(screen.getByText('More from this project')).toBeTruthy();
    expect(screen.getByText('2 more')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Stone vessel basin'));
    expect(screen.getByLabelText('Close')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close'));
    expect(screen.getByText('More from Kavya')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Builder floor, Sector 56'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/professionals/[slug]/work/[projectId]',
      params: { slug: 'kavya-rao', projectId: uuid(0x301), from: 'C-02' },
    });
  });

  it('a profile or project that fails leaves its blocks out and keeps the rest', async () => {
    delete routes[`GET /portfolio-projects/${PROJECT_ID}`];
    delete routes[`GET /professionals/${PRO.slug}`];
    await show();
    expect(screen.queryByText('More from this project')).toBeNull();
    expect(screen.queryByText('More from Kavya')).toBeNull();
    expect(screen.getByText('Verified by Tatva')).toBeTruthy();
    // The trade as a tag and, with no business name, alone on the maker line.
    expect(screen.getAllByText('Interior Designer')).toHaveLength(2);
    expect(screen.getByLabelText('Message Kavya')).toBeTruthy();
  });
});

describe('C-02 related ideas', () => {
  it('a masonry grid under the rule with "How related ideas are chosen"', async () => {
    routes[`GET /ideas/${IDEA.id}/related`] = () => ({
      data: [
        { ...IDEA, id: uuid(0x210) },
        { ...IDEA, id: uuid(0x211) },
      ],
      seed_id: IDEA.id,
      tiers_used: [0],
    });
    await show();
    expect(screen.getByText('Related ideas')).toBeTruthy();
    expect(screen.getAllByTestId('masonry-column')).toHaveLength(2);
    fireEvent.press(screen.getByLabelText('How related ideas are chosen'));
    expect(
      screen.getByText(
        'Related ideas are the same room first, then the same style, the same trade and the same area.',
      ),
    ).toBeTruthy();
  });
});

describe('C-02 action bar', () => {
  it('Save and Message Kavya sit in the sticky bar, outside the scroll', async () => {
    await show();
    const bar = screen.getByTestId('idea-action-bar');
    expect(screen.getByTestId('idea-scroll')).not.toContainElement(bar);
    expect(screen.getByLabelText('Save')).toBeTruthy();
    expect(screen.getByLabelText('Message Kavya')).toBeTruthy();
  });

  it('a photo already on a board reads Saved before the sheet is opened', async () => {
    routes[`GET /boards/saved-in?portfolio_image_id=${IDEA.id}`] = () => ({
      board_ids: [uuid(0x900)],
    });
    await show();
    expect(screen.getByLabelText('Saved')).toBeTruthy();
    expect(screen.queryByLabelText('Save')).toBeNull();
  });

  it('a block keeps Message visible but off, with the reason', async () => {
    routes[`GET /professionals/${PRO.slug}`] = () => ({
      ...PROFILE,
      viewer: {
        is_self: false,
        saved: null,
        conversation_id: null,
        conversation_status: null,
        can_contact: false,
        contact_disabled_reason: 'blocked',
        reenquiry_after: null,
        following: false,
        reported_at: null,
      },
    });
    await show();
    expect(screen.getByLabelText('Message Kavya')).toBeDisabled();
    expect(screen.getByText("You can't contact this professional.")).toBeTruthy();
  });

  it('offline: both wait with one line above them', async () => {
    await show();
    goOffline();
    await flush();
    expect(screen.getByText('Connect to save or message.')).toBeTruthy();
    expect(screen.getByLabelText('Save')).toBeDisabled();
    expect(screen.getByLabelText('Message Kavya')).toBeDisabled();
  });

  it("the maker's own idea: Save only and no overflow", async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, professional: { id: PRO.id, slug: PRO.slug, verification_status: 'verified' } },
    };
    await show();
    expect(screen.getByLabelText('Save')).toBeTruthy();
    expect(screen.queryByLabelText('Message Kavya')).toBeNull();
    expect(screen.queryByLabelText('More options')).toBeNull();
  });
});

describe('C-02 overflow', () => {
  it('offers Report this photo and Report this project; a report opens A-22', async () => {
    await show();
    fireEvent.press(screen.getByLabelText('More options'));
    expect(screen.getByText('Report this project')).toBeTruthy();
    fireEvent.press(screen.getByText('Report this photo'));
    await flush();
    expect(screen.getAllByText('Report this photo').length).toBeGreaterThan(0);
    expect(screen.getByText('Spam')).toBeTruthy();
  });

  it('a guest signs in first and comes back to this idea', async () => {
    mockAuth.state = { kind: 'signed_out' };
    await show();
    fireEvent.press(screen.getByLabelText('More options'));
    fireEvent.press(screen.getByText('Report this photo'));
    expect(mockStartGated).toHaveBeenCalledWith(expect.any(String), `/ideas/${IDEA.id}`);
    expect(mockPush).toHaveBeenLastCalledWith('/sign-in');
  });

  it('a project the viewer reported shows the reminder Banner', async () => {
    routes[`GET /portfolio-projects/${PROJECT_ID}`] = () => ({
      ...PROJECT,
      viewer: {
        is_self: false,
        can_contact: true,
        contact_disabled_reason: null,
        reported_at: '2026-10-01T06:00:00.000Z',
      },
    });
    await show();
    expect(screen.getByText(/You reported this on .*It's being reviewed\./)).toBeTruthy();
  });
});
