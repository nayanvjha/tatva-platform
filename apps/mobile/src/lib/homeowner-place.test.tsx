import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PlaceStep from '@/app/onboarding/homeowner/place';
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

const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { back: () => mockBack(), canGoBack: () => true, replace: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

const mockSetMe = jest.fn<void, [unknown]>();
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ setMe: mockSetMe }) }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LOCALITIES = [
  { id: id(1), slug: 'sector-43', name: 'Sector 43', zone: 'Golf Course Road', sort_order: 2 },
  { id: id(2), slug: 'dlf-phase-1', name: 'DLF Phase 1', zone: null, sort_order: 1 },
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
const ME = {
  id: id(9),
  phone_last2: '01',
  name: 'Meera Iyer',
  email: null,
  email_verified: false,
  locale: 'en-IN',
  status: 'active',
  roles: ['homeowner'],
  active_role: 'homeowner',
};

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PlaceStep />
    </SafeAreaProvider>,
  );

function serve(current = profile()) {
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/locations') return Promise.resolve({ data: LOCALITIES });
    if (path === '/me/homeowner-profile' && !opts?.method) return Promise.resolve(current);
    if (path === '/me/homeowner-profile') return Promise.resolve(profile());
    if (path === '/me') return Promise.resolve(ME);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const patchBody = () =>
  mockRequest.mock.calls.find(
    ([p, o]) => p === '/me/homeowner-profile' && o?.method === 'PATCH',
  )?.[1]?.body;

beforeEach(() => {
  mockRequest.mockReset();
  mockBack.mockReset();
  mockSetMe.mockReset();
  mockParams = {};
});

describe('H-04 locality', () => {
  it('saves the chosen area, marks onboarding done and refreshes the account', async () => {
    serve();
    show();
    const names = (await screen.findAllByRole('radio')).map(
      (r) => (r.props as { accessibilityLabel?: string }).accessibilityLabel,
    );
    expect(names).toEqual(['DLF Phase 1', 'Sector 43', "My area isn't listed"]);
    fireEvent.press(screen.getByRole('radio', { name: 'Sector 43' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ locality_id: id(1), mark_onboarded: true });
    expect(mockSetMe).toHaveBeenCalledWith(ME);
  });

  it("'My area isn't listed' explains Gurugram only and saves no locality", async () => {
    serve();
    show();
    fireEvent.press(await screen.findByRole('radio', { name: "My area isn't listed" }));
    expect(screen.getByText(/Tatva is only in Gurugram for now/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ locality_id: null, mark_onboarded: true });
  });

  it('Skip records the answer as seen without a locality; search says when nothing matches', async () => {
    serve();
    show();
    fireEvent.changeText(await screen.findByLabelText('Search Gurugram areas'), 'Noida');
    expect(screen.getByText(/No Gurugram area matches/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(patchBody()).toEqual({ mark_onboarded: true });
  });

  it('edit mode starts on the saved area and offers no Skip', async () => {
    mockParams = { mode: 'edit' };
    serve(profile(LOCALITIES[1]));
    show();
    const dlf = await screen.findByRole('radio', { name: 'DLF Phase 1' });
    expect(dlf.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });
});
