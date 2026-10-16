import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ProfessionalSelf } from '@tatva/contracts';
import * as ReactNative from 'react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AreaStep from '@/app/onboarding/pro/area';
import CategoryStep from '@/app/onboarding/pro/category';
import ProfessionalIntro from '@/app/onboarding/pro/index';
import ServicesStep from '@/app/onboarding/pro/services';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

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
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => {
      mockPush(...a);
    },
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
    back: () => {
      mockBack();
    },
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
  useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
}));

const mockForget = jest.fn(() => Promise.resolve());
const mockSetMe = jest.fn();
let mockActiveRole: 'homeowner' | 'professional' = 'professional';
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: {
      kind: 'signed_in',
      me: { active_role: mockActiveRole, roles: ['homeowner', 'professional'], deletion: null },
    },
    setMe: mockSetMe,
    forget: mockForget,
  }),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  Promise.reject(new ApiError(code as never, status, 'r', details));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const category = (n: number, name: string, slug: string, coa = false) => ({
  id: id(n),
  slug,
  name,
  description: null,
  sort_order: n,
  requires_registration: coa ? ('coa' as const) : null,
  version: 1,
});
const CATEGORIES = [
  category(1, 'Interior Designer', 'interior-designers'),
  category(3, 'Carpenter', 'carpenters'),
  category(4, 'Architect', 'architects', true),
  category(9, 'Modular', 'modular'),
  category(10, 'Lighting', 'lighting'),
  category(11, 'Flooring', 'flooring'),
];
const locality = (n: number, name: string) => ({
  id: id(100 + n),
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  zone: 'Zone',
  sort_order: n,
});
const LOCALITIES = [
  locality(1, 'DLF Phase 1'),
  locality(2, 'Sector 43'),
  locality(3, 'Golf Course Road'),
  locality(4, 'Sohna Road'),
  locality(5, 'Palam Vihar'),
];
const service = (n: number, name: string, cat: number) => ({
  id: id(500 + n),
  category_id: id(cat),
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  sort_order: n,
});

const PRO: ProfessionalSelf = {
  id: id(900),
  slug: 'rohit-malhotra',
  display_name: 'Rohit Malhotra',
  business_name: null,
  headline: null,
  bio: null,
  primary_category: CATEGORIES[0]!,
  categories: [CATEGORIES[0]!],
  services: [],
  localities: [],
  years_experience: 8,
  team_size: null,
  cover_file_id: null,
  cover_image_url: null,
  verification: { verified_at: null, checked_doc_types: [], coa_checked_at: null },
  projects: [],
  gstin: null,
  coa_registration_no: null,
  coa_checked_at: null,
  verification_status: 'not_started',
  verified_at: null,
  onboarding_step: 'P-03',
  onboarding_completed_at: null,
  profile_missing_items: ['business_name', 'bio', 'localities', 'portfolio_images'],
  publishing_suspended_at: null,
  pending_changes: {},
  own_projects: [],
  public: false,
  public_reason: 'not_verified',
};
const REQUIREMENTS = {
  documents: [
    { doc_type: 'government_photo_id', required: true },
    { doc_type: 'business_proof', one_of: ['gst', 'trade_licence', 'udyam'], required: true },
  ],
  references_required: 2,
  min_portfolio_images: 3,
};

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
const notStarted = () => apiError('NOT_FOUND', 404, { reason: 'not_started' });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};
type Route = (opts?: RequestOpts) => Promise<unknown>;
/** Serves paths (method-specific keys like "PATCH /professionals/me" win over the bare path). */
function serve(routes: Record<string, Route>) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = routes[key] ?? routes[path];
    return hit ? hit(opts) : Promise.reject(new Error(`unexpected ${key}`));
  });
}
const ok = (v: unknown) => () => Promise.resolve(v);
const updated = ok({ professional: PRO, review_required: false });
const reason = (text: string) => expect(screen.getByText(text)).toBeTruthy();

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockSetMe.mockReset();
  mockForget.mockClear();
  mockParams = {};
  mockActiveRole = 'professional';
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

describe('P-01 professional intro', () => {
  it('first visit: requirements from the setting, the one time line and the honesty note', async () => {
    serve({ '/professionals/requirements': ok(REQUIREMENTS), '/professionals/me': notStarted });
    show(<ProfessionalIntro />);
    expect(await screen.findByText('Set up your professional profile')).toBeTruthy();
    expect(screen.getByText('A government photo ID')).toBeTruthy();
    expect(
      screen.getByText('Business proof: GST, trade licence or Udyam registration'),
    ).toBeTruthy();
    expect(screen.getByText('Two references who have worked with you')).toBeTruthy();
    expect(screen.getByText('At least 3 photos of your work')).toBeTruthy();
    expect(screen.getByText('We usually review within 24 hours.')).toBeTruthy();
    expect(screen.getByText('Your progress is saved at every step.')).toBeTruthy();
    expect(screen.getByText(/Verification is not a guarantee of work quality/)).toBeTruthy();
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(screen.queryByText(/Step \d of 7/)).toBeNull();
    await press('Start');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/category'));
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(mockReplace).toHaveBeenCalledWith('/home');
  });

  it('a fifth requirement and a long label grow the list', async () => {
    serve({
      '/professionals/requirements': ok({
        ...REQUIREMENTS,
        documents: [...REQUIREMENTS.documents, { doc_type: 'coa_registration', required: false }],
      }),
      '/professionals/me': notStarted,
    });
    show(<ProfessionalIntro />);
    expect(
      await screen.findByText('Council of Architecture registration number, for architects only'),
    ).toBeTruthy();
  });

  it('requirements list failed: the seeded rows with the note; Start stays enabled', async () => {
    serve({
      '/professionals/requirements': () => apiError('INTERNAL', 500),
      '/professionals/me': notStarted,
    });
    show(<ProfessionalIntro />);
    expect(
      await screen.findByText("We'll confirm the exact document list before you submit."),
    ).toBeTruthy();
    expect(screen.getByText('A government photo ID')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start' }).props.accessibilityState).toMatchObject({
      disabled: false,
    });
  });

  it('returning: "Continue your profile", where they stopped, and Continue resumes there', async () => {
    serve({ '/professionals/requirements': ok(REQUIREMENTS), '/professionals/me': ok(PRO) });
    show(<ProfessionalIntro />);
    expect(await screen.findByText('Continue your profile')).toBeTruthy();
    expect(screen.getByText('You stopped at: Service area.')).toBeTruthy();
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area'));
  });

  it('loading: Start waits for the account with its reason', () => {
    mockRequest.mockImplementation(() => new Promise(() => undefined));
    show(<ProfessionalIntro />);
    reason('Loading your account');
  });

  it('offline: Start is off with its reason; Not now still works', async () => {
    serve({ '/professionals/requirements': ok(REQUIREMENTS), '/professionals/me': notStarted });
    show(<ProfessionalIntro />);
    await screen.findByText('Set up your professional profile');
    goOffline();
    reason('Connect to the internet to start. Nothing is lost.');
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(mockReplace).toHaveBeenCalledWith('/home');
  });

  it('request failed in flight: a toast, and Start returns to rest', async () => {
    let calls = 0;
    serve({
      '/professionals/requirements': ok(REQUIREMENTS),
      '/professionals/me': () =>
        calls++ === 0 ? notStarted() : Promise.reject(new NetworkError('r', false)),
    });
    show(<ProfessionalIntro />);
    await screen.findByText('Set up your professional profile');
    await press('Start');
    expect(
      await screen.findByText(
        "We couldn't reach Tatva. Check your connection and tap Start again.",
      ),
    ).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  it('role added from the role switch sheet: a toast', async () => {
    mockParams = { added: '1' };
    serve({ '/professionals/requirements': ok(REQUIREMENTS), '/professionals/me': notStarted });
    show(<ProfessionalIntro />);
    expect(await screen.findByText('Professional profile added.')).toBeTruthy();
  });

  it('active role is homeowner: the card replaces the content and switches', async () => {
    mockActiveRole = 'homeowner';
    serve({
      '/professionals/requirements': ok(REQUIREMENTS),
      '/professionals/me': () => apiError('ROLE_REQUIRED', 403),
      'PATCH /me/active-role': ok({ active_role: 'professional' }),
    });
    show(<ProfessionalIntro />);
    expect(await screen.findByText("You're using Tatva as a homeowner.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    await press('Switch to professional');
    const patch = mockRequest.mock.calls.find(([p]) => p === '/me/active-role');
    expect(patch?.[1]?.body).toEqual({ role: 'professional' });
  });
});

describe('P-02 category and experience', () => {
  const fresh = (extra: Record<string, Route> = {}) =>
    serve({
      '/taxonomy/categories': ok({ data: CATEGORIES }),
      'GET /professionals/me': notStarted,
      'POST /professionals/me': ok(PRO),
      'PATCH /professionals/me': updated,
      ...extra,
    });

  it('first pass: step frame, tiles, reasons above Continue, then creates the profile', async () => {
    fresh();
    show(<CategoryStep />);
    expect(await screen.findByLabelText('Step 2 of 7: Category')).toBeTruthy();
    expect(await screen.findByRole('radio', { name: 'Interior Designer' })).toBeTruthy();
    reason('Choose a main category to continue');
    fireEvent.press(screen.getByRole('radio', { name: 'Interior Designer' }));
    expect(
      screen.getByRole('radio', { name: 'Interior Designer' }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    reason('Add your years of experience to continue');
    fireEvent.press(screen.getByRole('button', { name: 'Increase years of experience' }));
    expect(screen.getByText('Include yourself.')).toBeTruthy();
    expect(screen.getByText('Never shown on your profile.')).toBeTruthy();
    expect(screen.getByText('Business or studio name (optional)')).toBeTruthy();
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area'));
    const post = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'POST',
    );
    expect(post?.[1]?.body).toMatchObject({
      primary_category_id: CATEGORIES[0]!.id,
      additional_category_ids: [],
      years_experience: 1,
      team_size: 1,
    });
    const step = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'PATCH',
    );
    expect(step?.[1]?.body).toEqual({ onboarding_step: 'P-03' });
  });

  it('Architect: the registration field, "Why we ask", and Continue names what is missing', async () => {
    fresh();
    show(<CategoryStep />);
    fireEvent.press(await screen.findByRole('radio', { name: 'Architect' }));
    expect(screen.getByText('Council of Architecture registration number')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Increase years of experience' }));
    reason('Enter your Council of Architecture registration number to continue.');
    fireEvent.press(screen.getByRole('button', { name: 'Why we ask' }));
    expect(screen.getByText('About the Architect title')).toBeTruthy();
    expect(
      screen.getByText('The Architect title after the check. Your number is never shown.'),
    ).toBeTruthy();
    fireEvent.changeText(
      screen.getByLabelText('Council of Architecture registration number'),
      'CA/2011/52418',
    );
    expect(
      screen.queryByText('Enter your Council of Architecture registration number to continue.'),
    ).toBeNull();
  });

  it('other categories: behind a link, 3 at most with the limit warning, removable chips', async () => {
    fresh();
    show(<CategoryStep />);
    fireEvent.press(await screen.findByRole('radio', { name: 'Interior Designer' }));
    expect(screen.getByText('Add up to 3 more.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add other categories' }));
    // The main category is removed from this grid.
    expect(screen.queryByRole('checkbox', { name: 'Interior Designer' })).toBeNull();
    for (const n of ['Carpenter', 'Modular', 'Lighting'])
      fireEvent.press(screen.getByRole('checkbox', { name: n }));
    expect(screen.getByText('3 of 3 added')).toBeTruthy();
    fireEvent.press(screen.getByRole('checkbox', { name: 'Flooring' }));
    expect(
      screen.getByText('You can add up to 3 more categories. Remove one to choose another.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'Flooring' }).props.accessibilityState,
    ).toMatchObject({ checked: false });
    fireEvent.press(screen.getByRole('button', { name: 'Remove Modular' }));
    expect(screen.getByText('2 of 3 added')).toBeTruthy();
    expect(screen.getByText('Add up to 3 more.')).toBeTruthy();
  });

  it('GSTIN is checked on blur and forced to upper case', async () => {
    fresh();
    show(<CategoryStep />);
    const field = await screen.findByLabelText('GSTIN (optional)');
    fireEvent.changeText(field, '06abcde1234f1z');
    expect(screen.getByDisplayValue('06ABCDE1234F1Z')).toBeTruthy();
    fireEvent(field, 'blur');
    expect(screen.getByText(/This GSTIN doesn't look right/)).toBeTruthy();
  });

  it('save failed: danger banner with Try again; the answers stay', async () => {
    fresh({ 'POST /professionals/me': () => apiError('INTERNAL', 500) });
    show(<CategoryStep />);
    fireEvent.press(await screen.findByRole('radio', { name: 'Carpenter' }));
    fireEvent.press(screen.getByRole('button', { name: 'Increase years of experience' }));
    await press('Continue');
    expect(
      await screen.findByText("We couldn't save your answers. They're still here. Try again."),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Carpenter' }).props.accessibilityState).toMatchObject(
      { checked: true },
    );
    serve({
      '/taxonomy/categories': ok({ data: CATEGORIES }),
      'POST /professionals/me': ok(PRO),
      'PATCH /professionals/me': updated,
    });
    await press('Try again');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area'));
  });

  it('too many changes: warning banner and Continue off for the wait', async () => {
    fresh({
      'POST /professionals/me': () => apiError('RATE_LIMITED', 429, { retry_after_s: 720 }),
    });
    show(<CategoryStep />);
    fireEvent.press(await screen.findByRole('radio', { name: 'Carpenter' }));
    fireEvent.press(screen.getByRole('button', { name: 'Increase years of experience' }));
    await press('Continue');
    expect(
      await screen.findByText(
        "You've made a lot of changes in a short time. Try again in 12 minutes.",
      ),
    ).toBeTruthy();
    reason('You can save again in 12 minutes.');
  });

  it('a category no longer offered is removed and the choice cleared', async () => {
    const modular = { ...PRO, primary_category: CATEGORIES[3]!, categories: [CATEGORIES[3]!] };
    serve({
      '/taxonomy/categories': ok({ data: CATEGORIES.filter((c) => c.slug !== 'modular') }),
      'GET /professionals/me': ok(modular),
    });
    show(<CategoryStep />);
    expect(
      await screen.findByText('Modular is no longer offered. Choose another category.'),
    ).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Modular' })).toBeNull();
    reason('Choose a main category to continue');
  });

  it('offline: answers stay, Continue off with its reason', async () => {
    serve({ '/taxonomy/categories': ok({ data: CATEGORIES }), 'GET /professionals/me': ok(PRO) });
    show(<CategoryStep />);
    await screen.findByRole('radio', { name: 'Interior Designer' });
    goOffline();
    reason('Connect to the internet to save and continue.');
  });

  it('edit mode: title "Categories", Save, the toast "Saved" and back', async () => {
    mockParams = { from: 'edit' };
    serve({
      '/taxonomy/categories': ok({ data: CATEGORIES }),
      'GET /professionals/me': ok(PRO),
      'PATCH /professionals/me': updated,
      'POST /professionals/me/categories': updated,
    });
    show(<CategoryStep />);
    expect(await screen.findByText('Categories')).toBeTruthy();
    expect(screen.queryByText(/Step 2 of 7/)).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'Interior Designer' }).props.accessibilityState,
      ).toMatchObject({ checked: true }),
    );
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('load error and empty list: the retry is the only action', async () => {
    serve({
      '/taxonomy/categories': () => apiError('INTERNAL', 500),
      'GET /professionals/me': notStarted,
    });
    const { unmount } = show(<CategoryStep />);
    expect(await screen.findByText("We couldn't load the categories")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    unmount();
    serve({ '/taxonomy/categories': ok({ data: [] }), 'GET /professionals/me': notStarted });
    show(<CategoryStep />);
    expect(await screen.findByText("Categories aren't available right now")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('session expired while saving: a local draft, sign in, then the typed values come back', async () => {
    fresh({ 'POST /professionals/me': () => apiError('SESSION_EXPIRED', 401) });
    const first = show(<CategoryStep />);
    fireEvent.press(await screen.findByRole('radio', { name: 'Carpenter' }));
    fireEvent.press(screen.getByRole('button', { name: 'Increase years of experience' }));
    fireEvent.changeText(
      screen.getByLabelText('Business or studio name (optional)'),
      'Kumar Interior Works',
    );
    await press('Continue');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/sign-in'));
    expect(mockForget).toHaveBeenCalled();
    first.unmount();
    fresh();
    show(<CategoryStep />);
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'Carpenter' }).props.accessibilityState,
      ).toMatchObject({ checked: true }),
    );
    expect(screen.getByDisplayValue('Kumar Interior Works')).toBeTruthy();
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area'));
  });

  it('text at 200%: tiles drop to one column', async () => {
    const dims = jest
      .spyOn(ReactNative, 'useWindowDimensions')
      .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 2 });
    fresh();
    show(<CategoryStep />);
    await screen.findByRole('radio', { name: 'Carpenter' });
    const cell = screen.getAllByTestId('tile-cell')[0]!;
    expect(StyleSheet.flatten(cell.props.style as object)).toMatchObject({ width: '100%' });
    dims.mockRestore();
  });

  it('active role is homeowner: the role card, no Continue', async () => {
    mockActiveRole = 'homeowner';
    fresh();
    show(<CategoryStep />);
    expect(await screen.findByText("You're using Tatva as a homeowner.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });
});

describe('P-03 service area', () => {
  const area = (extra: Record<string, Route> = {}, pro = PRO) =>
    serve({
      '/locations': ok({ data: LOCALITIES }),
      'GET /professionals/me': ok(pro),
      'PUT /professionals/me/localities': ok({ localities: LOCALITIES }),
      'PATCH /professionals/me': updated,
      ...extra,
    });

  it('none selected: the exact reason; All of Gurugram selects every locality', async () => {
    area();
    show(<AreaStep />);
    expect(await screen.findByLabelText('Step 3 of 7: Service area')).toBeTruthy();
    expect(await screen.findByRole('checkbox', { name: 'DLF Phase 1' })).toBeTruthy();
    reason('Choose at least one locality, or All of Gurugram.');
    fireEvent.press(screen.getByRole('checkbox', { name: 'All of Gurugram' }));
    expect(screen.getByText('All 5 selected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove All of Gurugram' })).toBeTruthy();
    // Unticking one row turns the All row off.
    fireEvent.press(screen.getByRole('checkbox', { name: 'Sector 43' }));
    expect(
      screen.getByRole('checkbox', { name: 'All of Gurugram' }).props.accessibilityState,
    ).toMatchObject({ checked: false });
    fireEvent.press(screen.getByRole('checkbox', { name: 'All of Gurugram' }));
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/services'));
    const put = mockRequest.mock.calls.find(([p]) => p === '/professionals/me/localities');
    expect(put?.[1]?.body).toEqual({ all_gurugram: true });
  });

  it('chips with a live count, "+n more", Clear all, and removing a chip unticks its row', async () => {
    area();
    show(<AreaStep />);
    for (const n of ['DLF Phase 1', 'Sector 43'])
      fireEvent.press(await screen.findByRole('checkbox', { name: n }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Sector 43' }));
    expect(
      screen.getByRole('checkbox', { name: 'Sector 43' }).props.accessibilityState,
    ).toMatchObject({ checked: false });
    for (const n of ['Sector 43', 'Golf Course Road', 'Sohna Road'])
      fireEvent.press(screen.getByRole('checkbox', { name: n }));
    expect(screen.getByText('+1 more')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
    reason('Choose at least one locality, or All of Gurugram.');
  });

  it('search filters as typed; no match offers Clear search', async () => {
    area();
    show(<AreaStep />);
    await screen.findByRole('checkbox', { name: 'DLF Phase 1' });
    fireEvent.changeText(screen.getByLabelText('Search localities'), 'sector');
    expect(screen.queryByRole('checkbox', { name: 'DLF Phase 1' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Sector 43' })).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Search localities'), 'manesar');
    expect(screen.getByText('No locality matches "manesar"')).toBeTruthy();
    // The field's own clear and the empty state's tertiary action both clear the search.
    fireEvent.press(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!);
    expect(screen.getByRole('checkbox', { name: 'DLF Phase 1' })).toBeTruthy();
  });

  it('save failed: danger banner; choices stay selected', async () => {
    area({ 'PUT /professionals/me/localities': () => apiError('INTERNAL', 500) });
    show(<AreaStep />);
    fireEvent.press(await screen.findByRole('checkbox', { name: 'DLF Phase 1' }));
    await press('Continue');
    expect(
      await screen.findByText(
        "We couldn't save your areas. Your choices are still selected. Try again.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'DLF Phase 1' }).props.accessibilityState,
    ).toMatchObject({ checked: true });
  });

  it('offline and load error', async () => {
    area();
    const { unmount } = show(<AreaStep />);
    fireEvent.press(await screen.findByRole('checkbox', { name: 'DLF Phase 1' }));
    goOffline();
    reason('Connect to the internet to save.');
    unmount();
    act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
    area({ '/locations': () => apiError('INTERNAL', 500) });
    show(<AreaStep />);
    expect(await screen.findByText("We couldn't load the localities")).toBeTruthy();
  });

  it('edit mode: title, Save, "n of total" and the toast on return', async () => {
    mockParams = { from: 'edit' };
    area({}, { ...PRO, localities: LOCALITIES.slice(0, 4) });
    show(<AreaStep />);
    expect(await screen.findByText('Service area')).toBeTruthy();
    expect(await screen.findByText('4 of 5 selected')).toBeTruthy();
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(await screen.findByText('Saved')).toBeTruthy();
  });
});

describe('P-04 services', () => {
  const withServices = { ...PRO, categories: [CATEGORIES[0]!, CATEGORIES[1]!] };

  it('the launch state: a neutral banner, a line per group, Continue on and nothing sent', async () => {
    serve({
      'GET /professionals/me': ok(withServices),
      [`/taxonomy/categories/${id(1)}/services`]: ok({ data: [] }),
      [`/taxonomy/categories/${id(3)}/services`]: ok({ data: [] }),
      'PATCH /professionals/me': updated,
    });
    show(<ServicesStep />);
    expect(
      await screen.findByText(
        "Services for your categories aren't listed yet. You can continue now and choose them later from Edit profile.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Step 4 of 7: Services')).toBeTruthy();
    expect(screen.getByText('Choose what you take on yourself.')).toBeTruthy();
    expect(
      screen.getByText(/No services are listed for Carpenter yet\. You can continue/),
    ).toBeTruthy();
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/portfolio'));
    expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/me/services')).toBe(false);
  });

  it('populated: toggle chips, counts per group, the full reason when none is chosen', async () => {
    serve({
      'GET /professionals/me': ok(withServices),
      [`/taxonomy/categories/${id(1)}/services`]: ok({
        data: [service(1, 'Modular kitchen', 1), service(2, 'Wardrobes', 1)],
      }),
      [`/taxonomy/categories/${id(3)}/services`]: ok({ data: [] }),
      'PUT /professionals/me/services': ok({ services: [] }),
      'PATCH /professionals/me': updated,
    });
    show(<ServicesStep />);
    expect(await screen.findByRole('button', { name: 'Modular kitchen' })).toBeTruthy();
    reason('Choose at least one service so homeowners know what you do.');
    fireEvent.press(screen.getByRole('button', { name: 'Modular kitchen' }));
    expect(screen.getByRole('button', { name: 'Modular kitchen, selected' })).toBeTruthy();
    expect(screen.getByText('1 chosen')).toBeTruthy();
    await press('Continue');
    const put = mockRequest.mock.calls.find(([p]) => p === '/professionals/me/services');
    expect(put?.[1]?.body).toEqual({ service_ids: [id(501)] });
  });

  it('categories changed elsewhere: the info banner, groups reload, valid choices kept', async () => {
    let first = true;
    serve({
      'GET /professionals/me': () =>
        Promise.resolve(
          first
            ? { ...withServices, services: [service(1, 'Modular kitchen', 1)] }
            : { ...PRO, services: [service(1, 'Modular kitchen', 1)] },
        ),
      [`/taxonomy/categories/${id(1)}/services`]: ok({ data: [service(1, 'Modular kitchen', 1)] }),
      [`/taxonomy/categories/${id(3)}/services`]: ok({ data: [service(3, 'Doors', 3)] }),
      'PUT /professionals/me/services': () => {
        first = false;
        return apiError('SERVICE_NOT_IN_CATEGORY', 400);
      },
    });
    show(<ServicesStep />);
    expect(await screen.findByRole('button', { name: 'Modular kitchen, selected' })).toBeTruthy();
    await press('Continue');
    expect(await screen.findByText('Your categories changed. Review your services.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Carpenter')).toBeNull());
    expect(screen.getByRole('button', { name: 'Modular kitchen, selected' })).toBeTruthy();
  });

  it('save failed, and edit mode with the toast', async () => {
    serve({
      'GET /professionals/me': ok(PRO),
      [`/taxonomy/categories/${id(1)}/services`]: ok({ data: [service(1, 'Wardrobes', 1)] }),
      'PUT /professionals/me/services': () => apiError('INTERNAL', 500),
    });
    const { unmount } = show(<ServicesStep />);
    fireEvent.press(await screen.findByRole('button', { name: 'Wardrobes' }));
    await press('Continue');
    expect(
      await screen.findByText(
        "We couldn't save your services. Your choices are still selected. Try again.",
      ),
    ).toBeTruthy();
    unmount();
    mockParams = { from: 'preview' };
    serve({
      'GET /professionals/me': ok({ ...PRO, services: [service(1, 'Wardrobes', 1)] }),
      [`/taxonomy/categories/${id(1)}/services`]: ok({ data: [service(1, 'Wardrobes', 1)] }),
      'PUT /professionals/me/services': ok({ services: [] }),
    });
    show(<ServicesStep />);
    expect(await screen.findByText('Services')).toBeTruthy();
    await screen.findByRole('button', { name: 'Wardrobes, selected' });
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it('load error, offline and the role card', async () => {
    serve({
      'GET /professionals/me': ok(PRO),
      [`/taxonomy/categories/${id(1)}/services`]: () => apiError('INTERNAL', 500),
    });
    const a = show(<ServicesStep />);
    expect(await screen.findByText("We couldn't load the services")).toBeTruthy();
    a.unmount();
    serve({
      'GET /professionals/me': ok(PRO),
      [`/taxonomy/categories/${id(1)}/services`]: ok({ data: [] }),
    });
    const b = show(<ServicesStep />);
    await screen.findByText(/No services are listed for Interior Designer/);
    goOffline();
    reason('Connect to the internet to save.');
    b.unmount();
    mockActiveRole = 'homeowner';
    show(<ServicesStep />);
    expect(await screen.findByText("You're using Tatva as a homeowner.")).toBeTruthy();
  });
});
