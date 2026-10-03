import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ProfessionalSelf } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AreaStep from '@/app/onboarding/pro/area';
import CategoryStep from '@/app/onboarding/pro/category';
import PreviewStep from '@/app/onboarding/pro/preview';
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
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => {
      mockPush(...a);
    },
    replace: jest.fn(),
    back: jest.fn(),
  },
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => undefined,
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const category = (n: number, name: string, coa = false) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: null,
  sort_order: n,
  requires_registration: coa ? ('coa' as const) : null,
  version: 1,
});
const CATEGORIES = [category(1, 'Interior Designer'), category(4, 'Architect', true)];
const LOCALITIES = [
  {
    id: id(101),
    slug: 'dlf-phase-1',
    name: 'DLF Phase 1',
    zone: 'Old Gurugram and DLF',
    sort_order: 1,
  },
  { id: id(102), slug: 'sector-43', name: 'Sector 43', zone: 'Golf Course Road', sort_order: 2 },
];
const pro: ProfessionalSelf = {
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
  onboarding_step: 'P-07',
  onboarding_completed_at: null,
  profile_missing_items: ['business_name', 'bio', 'localities', 'portfolio_images'],
  publishing_suspended_at: null,
  pending_changes: {},
  own_projects: [],
  public: false,
  public_reason: 'not_verified',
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
const notStarted = () => {
  const err = new (jest.requireActual<typeof ApiModule>('@/lib/api').ApiError)(
    'NOT_FOUND',
    404,
    'r',
    { reason: 'not_started' },
  );
  return Promise.reject(err);
};

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
});

describe('P-02 category and experience', () => {
  it('asks for the COA number only for Architect, then creates the profile and moves to P-03', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/taxonomy/categories') return Promise.resolve({ data: CATEGORIES });
      if (path === '/professionals/me' && !opts?.method) return notStarted();
      if (path === '/professionals/me' && opts?.method === 'POST') return Promise.resolve(pro);
      if (path === '/professionals/me' && opts?.method === 'PATCH')
        return Promise.resolve({ professional: pro, review_required: false });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    show(<CategoryStep />);
    const architect = await screen.findAllByRole('radio', { name: 'Architect' });
    expect(screen.queryByText('Council of Architecture registration number')).toBeNull();
    fireEvent.press(architect[0]!);
    expect(screen.getByText('Council of Architecture registration number')).toBeTruthy();

    fireEvent.press(screen.getAllByRole('radio', { name: 'Interior Designer' })[0]!);
    expect(screen.queryByText('Council of Architecture registration number')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Years of experience'), '85');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area'));
    const post = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'POST',
    );
    expect(post?.[1]?.body).toMatchObject({
      primary_category_id: CATEGORIES[0]!.id,
      additional_category_ids: [],
      years_experience: 70,
    });
    const step = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'PATCH',
    );
    expect(step?.[1]?.body).toEqual({ onboarding_step: 'P-03' });
  });
});

describe('P-03 service area', () => {
  it('All of Gurugram selects every locality and saves as all_gurugram', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/locations') return Promise.resolve({ data: LOCALITIES });
      if (path === '/professionals/me' && !opts?.method) return Promise.resolve(pro);
      if (path === '/professionals/me/localities')
        return Promise.resolve({ localities: LOCALITIES });
      if (path === '/professionals/me')
        return Promise.resolve({ professional: pro, review_required: false });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    show(<AreaStep />);
    fireEvent.press(await screen.findByRole('switch', { name: 'All of Gurugram' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/services'));
    const put = mockRequest.mock.calls.find(([p]) => p === '/professionals/me/localities');
    expect(put?.[1]?.body).toEqual({ all_gurugram: true });
  });
});

describe('P-04 services', () => {
  it('says when a category has no services yet and lets the professional continue', async () => {
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/professionals/me' && !opts?.method) return Promise.resolve(pro);
      if (path.endsWith('/services')) return Promise.resolve({ data: [] });
      if (path === '/professionals/me')
        return Promise.resolve({ professional: pro, review_required: false });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    show(<ServicesStep />);
    expect(
      await screen.findByText(
        /No services are listed for Interior Designer yet\. You can continue/,
      ),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview'));
    expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/me/services')).toBe(false);
  });
});

describe('P-07 preview', () => {
  it('shows the private-preview banner and the named items still to do', async () => {
    mockRequest.mockResolvedValue(pro);
    show(<PreviewStep />);
    expect(await screen.findByText('Rohit Malhotra')).toBeTruthy();
    expect(screen.getByText('Preview: only you can see this.')).toBeTruthy();
    expect(screen.getByText(/Add your business name/)).toBeTruthy();
    expect(screen.getByText(/Choose where you work/)).toBeTruthy();
    expect(screen.getByText(/Adding photos arrives in the next build/)).toBeTruthy();
  });
});
