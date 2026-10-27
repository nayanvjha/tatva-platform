import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from '@/app/(tabs)/home';
import LocalitySheet from '@/app/locality';
import PlaceRedirect from '@/app/onboarding/homeowner/place';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { resetAppFlags } from '@/lib/boards';
import { signInFlow } from '@/lib/sign-in-flow';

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

const mockBack = jest.fn<void, []>();
const mockPush = jest.fn<void, unknown[]>();
const mockRedirect = jest.fn<void, [unknown]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    back: () => mockBack(),
    canGoBack: () => true,
    replace: jest.fn(),
    push: (...a: unknown[]) => mockPush(...a),
  },
  Redirect: ({ href }: { href: unknown }) => {
    mockRedirect(href);
    return null;
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = {
  id: id(9),
  phone_last2: '01',
  name: 'Ananya Mehra',
  status: 'active',
  roles: ['homeowner'],
  active_role: 'homeowner',
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: false,
    professional_step: null,
    professional_done: null,
  },
  professional: null,
} as unknown as Me;
const mockSetMe = jest.fn<void, [unknown]>();
const mockAuth = { state: { kind: 'signed_in', me: ME }, setMe: (m: unknown) => mockSetMe(m) };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const LOCALITIES = [
  { id: id(1), slug: 'sector-56', name: 'Sector 56', zone: null, sort_order: 3 },
  { id: id(2), slug: 'sector-54', name: 'Sector 54', zone: null, sort_order: 2 },
  { id: id(3), slug: 'dlf-phase-2', name: 'DLF Phase 2', zone: null, sort_order: 1 },
  { id: id(4), slug: 'sector-9', name: 'Sector 9', zone: null, sort_order: 4 },
];
const profile = (locality: (typeof LOCALITIES)[number] | null = null) => ({
  locality: locality ? { id: locality.id, slug: locality.slug, name: locality.name } : null,
  interest_category_ids: [],
  stage: null,
  home_type: null,
  budget_band: null,
  onboarded_at: null,
  budget_bands_available: false,
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: React.ReactElement = <LocalitySheet />) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );

function serve(current = profile(), patch?: () => Promise<unknown>) {
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/locations') return Promise.resolve({ data: LOCALITIES });
    if (path === '/me/homeowner-profile' && !opts?.method) return Promise.resolve(current);
    if (path === '/me/homeowner-profile') return patch ? patch() : Promise.resolve(profile());
    if (path === '/me') return Promise.resolve(ME);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const patchBody = () =>
  mockRequest.mock.calls.find(
    ([p, o]) => p === '/me/homeowner-profile' && o?.method === 'PATCH',
  )?.[1]?.body;
const names = () =>
  screen
    .getAllByRole('radio')
    .map((r) => (r.props as { accessibilityLabel?: string }).accessibilityLabel);
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};

beforeEach(() => {
  mockRequest.mockReset();
  mockBack.mockReset();
  mockPush.mockReset();
  mockRedirect.mockReset();
  mockSetMe.mockReset();
  mockParams = {};
  signInFlow.reset();
});

describe('H-10 area prompt card', () => {
  it('asks in context and opens the H-04 sheet', () => {
    show(<HomeScreen />);
    expect(screen.getByText('Where is your home?')).toBeTruthy();
    expect(
      screen.getByText('Tell us your area to see professionals who work there first.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Choose your area' }));
    expect(mockPush).toHaveBeenCalledWith('/locality');
  });

  it('stays hidden this session after "My area isn\'t listed"', () => {
    signInFlow.set({ areaPromptHidden: true });
    // Home now reads /app/flags for its doors: start from the off answer and keep reads pending.
    resetAppFlags();
    mockRequest.mockImplementation(() => new Promise(() => undefined));
    show(<HomeScreen />);
    expect(screen.queryByRole('button', { name: 'Choose your area' })).toBeNull();
  });

  it('the old route sends to the sheet, keeping edit mode', () => {
    mockParams = { mode: 'edit' };
    render(<PlaceRedirect />);
    expect(mockRedirect).toHaveBeenCalledWith('/locality?mode=edit');
  });
});

describe('H-04 Locality sheet', () => {
  it('Sheet, default: the title, the line, search and the list; Save area off until a choice', async () => {
    serve();
    show();
    expect(await screen.findByRole('radio', { name: 'Sector 56' })).toBeTruthy();
    expect(screen.getByText('Where is your home?')).toBeTruthy();
    expect(
      screen.getByText(
        'We only use your area to show professionals who work there. We only ask for an address when you order something to be delivered.',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Search areas')).toBeTruthy();
    expect(names()).toEqual([
      'DLF Phase 2',
      'Sector 9',
      'Sector 54',
      'Sector 56',
      "My area isn't listed",
    ]);
    expect(screen.getByText('Choose an area to save')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save area' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('Search filtered: the count and the matched letters; no request per key', async () => {
    serve();
    show();
    await screen.findByRole('radio', { name: 'Sector 56' });
    const calls = mockRequest.mock.calls.length;
    fireEvent.changeText(screen.getByLabelText('Search areas'), 'Sector 5');
    expect(screen.getByText('2 areas')).toBeTruthy();
    expect(names()).toEqual(['Sector 54', 'Sector 56', "My area isn't listed"]);
    expect(screen.getAllByText('Sector 5')).toHaveLength(2);
    expect(mockRequest.mock.calls.length).toBe(calls);
  });

  it('Row selected, then Save area: saves, marks the answer and confirms with a toast', async () => {
    serve();
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Sector 56' }));
    expect(screen.getByRole('radio', { name: 'Sector 56' })).toBeChecked();
    expect(mockBack).not.toHaveBeenCalled();
    await press('Save area');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ locality_id: id(1), mark_onboarded: true });
    expect(mockSetMe).toHaveBeenCalledWith(ME);
    expect(screen.getByText('Area saved')).toBeTruthy();
  });

  it('No match: the sheet line, and the last row stays', async () => {
    serve();
    show();
    await screen.findByRole('radio', { name: 'Sector 56' });
    fireEvent.changeText(screen.getByLabelText('Search areas'), 'Sohna Road');
    expect(
      screen.getByText(
        "No Gurugram area matches ‘Sohna Road’. Check the spelling or choose ‘My area isn't listed’.",
      ),
    ).toBeTruthy();
    expect(names()).toEqual(["My area isn't listed"]);
  });

  it('"My area isn\'t listed": the info banner; Continue saves nothing and hides the card', async () => {
    serve();
    show();
    fireEvent.press(await screen.findByRole('radio', { name: "My area isn't listed" }));
    expect(screen.getByText('Tatva is only in Gurugram for now')).toBeTruthy();
    expect(
      screen.getByText("You can still browse professionals, and we'll show you all of Gurugram."),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(patchBody()).toBeUndefined();
    expect(signInFlow.get().areaPromptHidden).toBe(true);
    expect(mockBack).toHaveBeenCalled();
  });

  it('Loading: skeleton rows; search and the button are off', () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show();
    expect(screen.getByLabelText('Loading areas')).toBeTruthy();
    expect(screen.getByText('Loading areas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save area' })).toBeDisabled();
    expect(screen.getByLabelText('Search areas').props.editable).toBe(false);
  });

  it('List failed: the region error with Try again; the sheet can still be closed', async () => {
    mockRequest.mockRejectedValueOnce(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    show();
    expect(await screen.findByText("We couldn't load the list of areas")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(mockBack).toHaveBeenCalled();
    serve();
    await press('Try again');
    expect(await screen.findByRole('radio', { name: 'Sector 56' })).toBeTruthy();
  });

  it('Saving: rows lock at the current selection', async () => {
    serve(profile(), () => new Promise(() => undefined));
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Sector 56' }));
    await press('Save area');
    expect(screen.getByText('Saving')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Sector 54' })).toBeDisabled();
  });

  it('Save failed: "your area" line, selection kept', async () => {
    serve(profile(), () => Promise.reject(new ApiError('UNEXPECTED_RESPONSE', 500, 'r')));
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Sector 56' }));
    await press('Save area');
    expect(await screen.findByText("We couldn't save your area. Try again.")).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Sector 56' })).toBeChecked();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('Offline: a loaded list stays browsable; Save area waits with its reason', async () => {
    serve();
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Sector 56' }));
    const netinfo = jest.requireMock<{ __emit: (s: object) => void }>(
      '@react-native-community/netinfo',
    );
    act(() => netinfo.__emit({ isConnected: false, isInternetReachable: false }));
    expect(screen.getByText("You're offline. Connect to save your area.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save area' })).toBeDisabled();
    fireEvent.press(screen.getByRole('radio', { name: 'Sector 54' }));
    expect(screen.getByRole('radio', { name: 'Sector 54' })).toBeChecked();
  });

  it('Edit from Account: the saved area selected; Remove my area clears it', async () => {
    mockParams = { mode: 'edit' };
    serve(profile(LOCALITIES[0]));
    show();
    expect(await screen.findByRole('radio', { name: 'Sector 56' })).toBeChecked();
    await press('Remove my area');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ locality_id: null });
  });

  it('Edit from Account: saving a new area does not re-mark onboarding', async () => {
    mockParams = { mode: 'edit' };
    serve(profile(LOCALITIES[0]));
    show();
    fireEvent.press(await screen.findByRole('radio', { name: 'Sector 54' }));
    await press('Save area');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ locality_id: id(2) });
  });
});
