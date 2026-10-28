import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { PortfolioProjectOwn, ProfessionalSelf } from '@tatva/contracts';
import { Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PreviewStep from '@/app/onboarding/pro/preview';
import EditProfile from '@/app/pro/profile';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import type * as ShareModule from '@/lib/share';
import type React from 'react';
import type { UploadPhase } from '@/lib/upload';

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

// The public web origin is a build setting; the tests give it one so Share is drawn.
jest.mock('@/lib/share', () => ({
  ...jest.requireActual<typeof ShareModule>('@/lib/share'),
  publicUrl: (path: string) => `https://tatva.example${path}`,
}));
const mockSetString = jest.fn<Promise<boolean>, [string]>(() => Promise.resolve(true));
jest.mock('expo-clipboard', () => ({ setStringAsync: (t: string) => mockSetString(t) }));

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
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
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => undefined,
  useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
}));

let mockActiveRole: 'homeowner' | 'professional' = 'professional';
const mockSetMe = jest.fn();
let mockDeletion: { execute_after: string } | null = null;
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: {
      kind: 'signed_in',
      me: {
        active_role: mockActiveRole,
        roles: ['homeowner', 'professional'],
        status: mockDeletion ? 'deletion_pending' : 'active',
        deletion: mockDeletion,
      },
    },
    setMe: mockSetMe,
    forget: jest.fn(() => Promise.resolve()),
  }),
}));

// The photo flow has its own tests (upload.test.tsx); here a stand-in reports a phase.
let mockPhotoPhase: UploadPhase = 'idle';
jest.mock('@/components/ProfileImage', () => ({
  ProfileImage: ({ onPhase }: { onPhase?: (p: UploadPhase) => void }) => {
    const { useEffect: mockUseEffect } = jest.requireActual<typeof React>('react');
    mockUseEffect(() => onPhase?.(mockPhotoPhase), [onPhase]);
    return null;
  },
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  Promise.reject(new ApiError(code as never, status, 'r', details));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cat = (n: number, name: string, coa = false) => ({
  id: id(n),
  slug: name.toLowerCase(),
  name,
  description: null,
  sort_order: n,
  requires_registration: coa ? ('coa' as const) : null,
  version: 1,
});
const DESIGNER = cat(1, 'Interior Designer');
const ARCHITECT = cat(4, 'Architect', true);
const loc = (n: number, name: string) => ({
  id: id(100 + n),
  slug: `l${n}`,
  name,
  zone: null,
  sort_order: n,
});

const PRO: ProfessionalSelf = {
  id: id(900),
  slug: 'meera-khanna',
  display_name: 'Meera Khanna',
  business_name: 'Khanna Design Studio',
  headline: 'Kitchens and full-home interiors',
  bio: 'We design calm, practical homes.',
  primary_category: DESIGNER,
  categories: [DESIGNER],
  services: [],
  localities: [
    loc(1, 'DLF Phase 2'),
    loc(2, 'Sushant Lok'),
    loc(3, 'Golf Course Road'),
    loc(4, 'Sector 54'),
    loc(5, 'Sohna Road'),
  ],
  years_experience: 11,
  team_size: 6,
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
  profile_missing_items: ['services', 'portfolio_images', 'verification_documents'],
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
type Route = (opts?: RequestOpts) => Promise<unknown>;
function serve(routes: Record<string, Route>) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit =
      routes[key] ??
      routes[path] ??
      (path.endsWith('/services') ? () => Promise.resolve({ data: [] }) : undefined);
    return hit ? hit(opts) : Promise.reject(new Error(`unexpected ${key}`));
  });
}
const ok = (v: unknown) => () => Promise.resolve(v);
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockActiveRole = 'professional';
  mockDeletion = null;
  mockPhotoPhase = 'idle';
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

describe('P-07 profile preview', () => {
  it('onboarding: Step 7 of 7, the frame, Still to add, the H-32 body and Done completes', async () => {
    serve({
      'GET /professionals/me': ok(PRO),
      'PATCH /professionals/me': ok({ professional: PRO, review_required: false }),
    });
    show(<PreviewStep />);
    expect(await screen.findByText('Meera Khanna')).toBeTruthy();
    expect(screen.getByText('Preview')).toBeTruthy();
    expect(screen.getByLabelText('Step 7 of 7: Preview')).toBeTruthy();
    expect(screen.getByText('Only you can see this')).toBeTruthy();
    expect(
      screen.getByText(
        'Homeowners see only verified professionals. Submit your documents to start the check.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Still to add')).toBeTruthy();
    expect(screen.getByText('Add at least 3 project photos')).toBeTruthy();
    expect(screen.getByText('Submit your verification documents')).toBeTruthy();
    expect(screen.getByText('Khanna Design Studio')).toBeTruthy();
    expect(screen.getByText('11 years')).toBeTruthy();
    expect(screen.getByText('Team of 6')).toBeTruthy();
    expect(screen.getByText('Work')).toBeTruthy();
    expect(
      screen.getByText('Your first project will appear here once it is published'),
    ).toBeTruthy();
    expect(screen.getByText('We design calm, practical homes.')).toBeTruthy();
    const message = screen.getByRole('button', { name: 'Message Meera' });
    expect(message.props.accessibilityState).toMatchObject({ disabled: true });
    expect(
      screen.getByText("Preview only. Homeowners see this button once you're verified"),
    ).toBeTruthy();
    // The row in "Still to add" and the empty Services box both go to P-04.
    for (const b of screen.getAllByRole('button', { name: 'Add the services you offer' }))
      fireEvent.press(b);
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/services?from=preview');
    fireEvent.press(screen.getByRole('button', { name: 'Edit service area' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/area?from=preview');
    // After "Finish later" on P-06 the one thing left is the primary (pro-profile, PROPOSED).
    fireEvent.press(screen.getByRole('button', { name: 'Submit documents' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/verification');
    await press('Done');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
    const patch = mockRequest.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch?.[1]?.body).toEqual({ onboarding_completed: true });
    // Home needs the member read again to open P-10 (D-P7-127).
    expect(mockRequest.mock.calls.some(([p]) => p === '/me')).toBe(true);
  });

  it('the Architect title waits for the Council of Architecture check', async () => {
    serve({ 'GET /professionals/me': ok({ ...PRO, categories: [DESIGNER, ARCHITECT] }) });
    show(<PreviewStep />);
    expect(await screen.findByText('Interior Designer')).toBeTruthy();
    expect(screen.queryByText('Architect')).toBeNull();
  });

  it('empty bio: a dashed box with its one link', async () => {
    serve({ 'GET /professionals/me': ok({ ...PRO, bio: null }) });
    show(<PreviewStep />);
    fireEvent.press(await screen.findByRole('button', { name: 'Add a short bio' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/profile');
  });

  it('load failed: the ErrorState; Done still leaves', async () => {
    serve({ 'GET /professionals/me': () => apiError('INTERNAL', 500) });
    show(<PreviewStep />);
    expect(
      await screen.findByText("We couldn't load your preview. Your details are saved."),
    ).toBeTruthy();
    await press('Done');
    expect(mockReplace).toHaveBeenCalledWith('/home');
  });

  it('offline: the cached preview, dated, with Edit links off', async () => {
    serve({ 'GET /professionals/me': ok(PRO) });
    const first = show(<PreviewStep />);
    await screen.findByText('Meera Khanna');
    first.unmount();
    serve({ 'GET /professionals/me': () => Promise.reject(new NetworkError('r', false)) });
    show(<PreviewStep />);
    expect(
      await screen.findByText(/^Last updated .*Connect to the internet to continue\.$/),
    ).toBeTruthy();
    expect(screen.getByText('Meera Khanna')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Edit service area' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it('deletion pending: the frame names the date and has no action', async () => {
    mockDeletion = { execute_after: '2026-10-18T06:30:00.000Z' };
    serve({ 'GET /professionals/me': ok({ ...PRO, public_reason: 'deletion_pending' }) });
    show(<PreviewStep />);
    expect(
      await screen.findByText(
        'Your profile is hidden until 18 Oct 2026, when your account is deleted',
      ),
    ).toBeTruthy();
  });

  it('in review and returning: info frame with View status, the chip and no step bar', async () => {
    serve({
      'GET /professionals/me': ok({
        ...PRO,
        verification_status: 'pending',
        onboarding_completed_at: '2026-10-10T10:00:00.000Z',
      }),
    });
    show(<PreviewStep />);
    expect(
      await screen.findByText("We're checking your documents. We usually review within 24 hours."),
    ).toBeTruthy();
    expect(screen.getByText('In review')).toBeTruthy();
    expect(screen.queryByLabelText('Step 7 of 7: Preview')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'View status' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
    fireEvent.press(
      screen.getByRole('button', { name: 'Verification: In review. Opens verification status' }),
    );
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  const returning = { onboarding_completed_at: '2026-10-10T10:00:00.000Z' };

  it('needs more: "Not public yet" names the document; Upload again opens P-11', async () => {
    serve({
      'GET /professionals/me': ok({ ...PRO, ...returning, verification_status: 'needs_more' }),
      'GET /professionals/me/dashboard': ok({
        banner: {
          state: 'needs_more',
          items: [{ kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: null }],
          decided_at: null,
          suspended_at: null,
          reason_code: null,
        },
        chip: { state: 'needs_more', first_session_after_decision: false },
      }),
    });
    show(<PreviewStep />);
    expect(await screen.findByText('Not public yet')).toBeTruthy();
    expect(await screen.findByText('We need another copy of your GST certificate.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Upload again' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
  });

  it('not approved: "Not public" with the reason; See what to do opens P-11', async () => {
    serve({
      'GET /professionals/me': ok({ ...PRO, ...returning, verification_status: 'rejected' }),
      'GET /professionals/me/dashboard': ok({
        banner: {
          state: 'rejected',
          items: [],
          decided_at: null,
          suspended_at: null,
          reason_code: 'document_mismatch',
        },
        chip: { state: 'rejected', first_session_after_decision: false },
      }),
    });
    show(<PreviewStep />);
    expect(await screen.findByText('Not public')).toBeTruthy();
    expect(
      await screen.findByText(
        'Verification not approved: the details on this document do not match your profile.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'See what to do' })).toBeTruthy();
  });

  it('suspended: hidden from homeowners with the date; See why opens P-11', async () => {
    serve({
      'GET /professionals/me': ok({ ...PRO, ...returning, verification_status: 'suspended' }),
      'GET /professionals/me/dashboard': ok({
        banner: {
          state: 'suspended',
          items: [],
          decided_at: null,
          suspended_at: '2026-10-02T04:30:00.000Z',
          reason_code: 'fake_identity',
        },
        chip: { state: 'suspended', first_session_after_decision: false },
      }),
    });
    show(<PreviewStep />);
    expect(await screen.findByText('Your profile is hidden from homeowners')).toBeTruthy();
    expect(
      await screen.findByText(
        "Your verification was paused on Fri 2 Oct 2026. Your existing conversations stay open. Your shared link shows 'not available' until this is resolved.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See why' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
  });

  it('verified: My profile, the public frame and badge; a change under review says what stays', async () => {
    serve({
      'GET /professionals/me': ok({
        ...PRO,
        ...returning,
        verification_status: 'verified',
        public: true,
        public_reason: null,
        pending_changes: { business_name: { from: 'Khanna Design Studio', to: 'Khanna Studio' } },
      }),
    });
    show(<PreviewStep />);
    expect(await screen.findByText('This is your public profile')).toBeTruthy();
    expect(screen.getByText('My profile')).toBeTruthy();
    expect(
      screen.getByText('Homeowners in Gurugram can find you and send enquiries.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Your new business name shows after we review it. The earlier name stays public until then.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Preview only. Homeowners see this button filled and tap it to message you.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Verification: / })).toBeNull();
  });

  const verifiedPro = {
    ...PRO,
    ...returning,
    verification_status: 'verified' as const,
    verified_at: '2026-10-02T04:30:00.000Z',
    public: true,
    public_reason: null,
  };

  it('verified: Share profile is the primary, Edit profile the secondary, share in the AppBar', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    serve({ 'GET /professionals/me': ok(verifiedPro) });
    show(<PreviewStep />);
    expect(await screen.findByText('This is your public profile')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    // The AppBar icon and the bar's primary share the same name and action.
    const shares = screen.getAllByRole('button', { name: 'Share profile' });
    expect(shares).toHaveLength(2);
    await act(async () => {
      fireEvent.press(shares[1]!);
      await Promise.resolve();
    });
    expect(share).toHaveBeenCalledWith({
      message:
        'Meera Khanna, Khanna Design Studio on Tatva https://tatva.example/professionals/meera-khanna',
      url: 'https://tatva.example/professionals/meera-khanna',
      title: 'Meera Khanna, Khanna Design Studio on Tatva',
    });
    fireEvent.press(screen.getByRole('button', { name: 'Edit profile' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/profile');
    share.mockRestore();
  });

  it('verified, share sheet unavailable: the link is copied with a Toast', async () => {
    const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('no sheet'));
    mockSetString.mockClear();
    serve({ 'GET /professionals/me': ok(verifiedPro) });
    show(<PreviewStep />);
    await screen.findByText('This is your public profile');
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Share profile' })[0]!);
      await Promise.resolve();
    });
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(mockSetString).toHaveBeenCalledWith('https://tatva.example/professionals/meera-khanna');
    share.mockRestore();
  });

  it('verified, share sheet and clipboard both unavailable: the copy failed Toast', async () => {
    const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('no sheet'));
    mockSetString.mockRejectedValueOnce(new Error('denied'));
    serve({ 'GET /professionals/me': ok(verifiedPro) });
    show(<PreviewStep />);
    await screen.findByText('This is your public profile');
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Share profile' })[0]!);
      await Promise.resolve();
    });
    expect(await screen.findByText("Couldn't copy the link. Try again.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    share.mockRestore();
  });

  it('verified, offline: share off with its reason, no AppBar share', async () => {
    serve({ 'GET /professionals/me': ok(verifiedPro) });
    show(<PreviewStep />);
    await screen.findByText('This is your public profile');
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    expect(await screen.findByText('Connect to the internet to share')).toBeTruthy();
    const shares = screen.getAllByRole('button', { name: 'Share profile' });
    expect(shares).toHaveLength(1);
    expect(shares[0]!.props.accessibilityState).toMatchObject({ disabled: true });
    expect(
      screen.getByRole('button', { name: 'Edit profile' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it('verified: the VerifiedBadge opens H-33 with the public checks', async () => {
    serve({
      'GET /professionals/me': ok(verifiedPro),
      'GET /professionals/meera-khanna': ok({
        verification: {
          verified_at: '2026-10-02T04:30:00.000Z',
          checked_doc_types: ['gov_photo_id'],
          coa_checked_at: null,
          references_confirmed: 0,
          checks: [
            { kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: null },
          ],
        },
      }),
    });
    show(<PreviewStep />);
    await screen.findByText('This is your public profile');
    await press('Verified by Tatva. See what was checked');
    expect(await screen.findByText('What Tatva checked')).toBeTruthy();
    expect(
      await screen.findByText(
        "Our team checked these before Meera's profile appeared on Tatva. Verified Oct 2026.",
      ),
    ).toBeTruthy();
    expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/meera-khanna')).toBe(true);
  });

  it('not verified: no share anywhere and no badge', async () => {
    serve({
      'GET /professionals/me': ok({ ...PRO, ...returning, verification_status: 'pending' }),
    });
    show(<PreviewStep />);
    await screen.findByText('Only you can see this');
    expect(screen.queryByRole('button', { name: 'Share profile' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Verified by Tatva. See what was checked' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('not started after onboarding: the frame carries Submit documents to P-06', async () => {
    serve({ 'GET /professionals/me': ok({ ...PRO, ...returning }) });
    show(<PreviewStep />);
    expect(await screen.findByText('Only you can see this')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Submit documents' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/verification/documents');
  });

  it('active role is homeowner: the role dialog', async () => {
    mockActiveRole = 'homeowner';
    serve({ 'GET /professionals/me': () => apiError('ROLE_REQUIRED', 403) });
    show(<PreviewStep />);
    expect(await screen.findByText("You're using Tatva as a homeowner")).toBeTruthy();
    expect(
      screen.getByText('Switch to your professional side to preview this profile.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(mockBack).toHaveBeenCalled();
  });

  const project = (n: number, over: Partial<PortfolioProjectOwn> = {}): PortfolioProjectOwn => ({
    id: id(0xb00 + n),
    title: `Project ${n}`,
    status: 'published',
    moderation_hidden: false,
    public: false,
    public_reason: 'not_verified',
    cover_image_url: `https://store.test/cover-${n}`,
    room_type: 'kitchen',
    locality: { id: id(101), name: 'DLF Phase 2' },
    year: 2026,
    image_count: 6,
    ready_image_count: 5,
    held_image_count: 0,
    checking_image_count: 1,
    ai_edited: false,
    rights_confirmed: true,
    sort_order: n,
    first_published_at: '2026-10-01T00:00:00.000Z',
    published_at: '2026-10-01T00:00:00.000Z',
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-01T00:00:00.000Z',
    ...over,
  });

  it('Work: published projects as public cards, newest first; the draft and held lines', async () => {
    serve({
      'GET /professionals/me': ok({
        ...PRO,
        profile_missing_items: [],
        own_projects: [
          project(3, { title: 'Villa living room, Golf Course Road' }),
          project(2, { status: 'draft', public_reason: 'draft' }),
          project(1, { title: 'Modular kitchen, Sushant Lok' }),
          project(4, { status: 'held_for_review', public_reason: 'held_for_review' }),
          project(5, { status: 'hidden', public_reason: 'hidden' }),
        ],
      }),
    });
    show(<PreviewStep />);
    const first = await screen.findByLabelText('Villa living room, Golf Course Road, 5 photos');
    const second = screen.getByLabelText('Modular kitchen, Sushant Lok, 5 photos');
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(screen.getAllByText('Kitchen · DLF Phase 2 · 2026')).toHaveLength(2);
    expect(screen.queryByText('Project 2')).toBeNull();
    expect(screen.queryByText('Project 5')).toBeNull();
    expect(
      screen.queryByText('Your first project will appear here once it is published'),
    ).toBeNull();
    expect(
      screen.getByText('1 draft is not shown. Homeowners see published projects only.'),
    ).toBeTruthy();
    expect(screen.getByText('1 project is held for review.')).toBeTruthy();
    expect(screen.queryByText('Publish your first project')).toBeNull();
    // Onboarding: "Open portfolio" and the Work Edit link open P-05.
    fireEvent.press(screen.getByRole('button', { name: 'Open portfolio' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/portfolio');
    fireEvent.press(screen.getByRole('button', { name: 'Edit portfolio' }));
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/pro/portfolio');
  });

  it('Work: no published project, the dashed box, "Publish your first project" and photos row open P-05', async () => {
    serve({
      'GET /professionals/me': ok({
        ...PRO,
        own_projects: [project(2, { status: 'draft', public_reason: 'draft' })],
      }),
    });
    show(<PreviewStep />);
    expect(
      await screen.findByText('Your first project will appear here once it is published'),
    ).toBeTruthy();
    expect(
      screen.getByText('1 draft is not shown. Homeowners see published projects only.'),
    ).toBeTruthy();
    expect(screen.queryByText('Adding photos arrives in the next build.')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Publish your first project' }));
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/pro/portfolio');
    fireEvent.press(screen.getByRole('button', { name: 'Add at least 3 project photos' }));
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/pro/portfolio');
  });

  it('Work after onboarding: Open portfolio opens the Portfolio tab', async () => {
    serve({
      'GET /professionals/me': ok({
        ...PRO,
        onboarding_completed_at: '2026-10-02T00:00:00.000Z',
        verification_status: 'pending',
      }),
    });
    show(<PreviewStep />);
    fireEvent.press(await screen.findByRole('button', { name: 'Open portfolio' }));
    expect(mockPush).toHaveBeenCalledWith('/portfolio');
  });
});

describe('P-12 edit profile', () => {
  const edit = (pro: ProfessionalSelf = PRO, extra: Record<string, Route> = {}) =>
    serve({
      'GET /professionals/me': ok(pro),
      'PATCH /professionals/me': ok({ professional: pro, review_required: false }),
      ...extra,
    });

  it('sections, Preview in the app bar, the first-visit line and Finish your profile', async () => {
    edit();
    show(<EditProfile />);
    expect(await screen.findByText('Identity')).toBeTruthy();
    for (const h of ['About', 'Trade', 'Registration', 'Service area', 'Services'])
      expect(screen.getByText(h)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByText("Changes show on your profile once you're verified.")).toBeTruthy();
    expect(screen.getByText('Finish your profile')).toBeTruthy();
    expect(screen.getByText('Add the services you offer')).toBeTruthy();
    expect(screen.getByText('Interior Designer (main)')).toBeTruthy();
    expect(screen.getByText('Areas you serve')).toBeTruthy();
    expect(screen.getByText('DLF Phase 2, Sushant Lok, Golf Course Road and 2 more')).toBeTruthy();
    expect(screen.getByText('Services you offer')).toBeTruthy();
    expect(await screen.findByText('No services are listed for your categories yet.')).toBeTruthy();
    expect(screen.getByText('These numbers are never shown on your profile.')).toBeTruthy();
    expect(screen.getByPlaceholderText('15 characters')).toBeTruthy();
    expect(screen.getByText('32/400')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('a change turns Save on; Save sends only what changed and confirms with "Saved"', async () => {
    edit();
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'Calm family homes');
    fireEvent.press(screen.getByRole('button', { name: 'Increase team size' }));
    await press('Save');
    expect(await screen.findByText('Saved')).toBeTruthy();
    const patch = mockRequest.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch?.[1]?.body).toEqual({ headline: 'Calm family homes', team_size: 7 });
  });

  it('validation on Save: messages under each field; the bio is not cut at 400', async () => {
    edit();
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Display name'), 'M');
    fireEvent.changeText(screen.getByLabelText('Bio (optional)'), 'x'.repeat(412));
    expect(screen.getByText('412/400')).toBeTruthy();
    await press('Save');
    expect(screen.getByText('Enter a name of 2 to 80 characters.')).toBeTruthy();
    expect(screen.getByText('Keep your bio to 400 characters.')).toBeTruthy();
    expect(mockRequest.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  });

  it('registration required: the Council of Architecture field while an Architect category is held', async () => {
    edit({ ...PRO, categories: [ARCHITECT], primary_category: ARCHITECT });
    show(<EditProfile />);
    expect(await screen.findByPlaceholderText('Registration number')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('GSTIN (optional)'), '06aakck4821m1');
    fireEvent(screen.getByLabelText('GSTIN (optional)'), 'blur');
    expect(screen.getByText(/This GSTIN doesn't look right/)).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('GSTIN (optional)'), '06AAKCK4821M1Z7');
    await press('Save');
    expect(
      screen.getByText(
        "Enter your Council of Architecture registration number. It's required for the Architect category.",
      ),
    ).toBeTruthy();
  });

  it('save failed and too many saves: banners above the first section', async () => {
    edit(PRO, { 'PATCH /professionals/me': () => apiError('INTERNAL', 500) });
    const a = show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'New line');
    await press('Save');
    expect(
      await screen.findByText("We couldn't save your changes. They're still here. Try again."),
    ).toBeTruthy();
    expect(screen.getByDisplayValue('New line')).toBeTruthy();
    a.unmount();
    edit(PRO, {
      'PATCH /professionals/me': () => apiError('RATE_LIMITED', 429, { retry_after_s: 720 }),
    });
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'New line');
    await press('Save');
    expect(
      await screen.findByText(
        "You've saved many changes in a short time. Try again in 12 minutes.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('offline: edits stay, the reason sits above the disabled Save', async () => {
    edit();
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'New line');
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    expect(screen.getByText('Connect to the internet to save.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('leaving with changes asks first; Discard goes, Keep editing stays', async () => {
    edit();
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'New line');
    fireEvent.press(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    expect(screen.getByText("You changed 1 field. It hasn't been saved.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Display name'), 'Meera K');
    fireEvent.press(screen.getAllByRole('button', { name: 'Change' })[0]!);
    expect(screen.getByText("You changed 2 fields. They haven't been saved.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Discard' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/category?from=edit');
  });

  it('Save while the photo is still being checked says so and waits', async () => {
    mockPhotoPhase = 'checking';
    edit();
    show(<EditProfile />);
    fireEvent.changeText(await screen.findByLabelText('Headline (optional)'), 'New line');
    await press('Save');
    expect(
      await screen.findByText('Your photo is still being checked. Try again in a moment.'),
    ).toBeTruthy();
    expect(mockRequest.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  });

  it('no active main category: the banner opens P-02 in edit mode', async () => {
    edit({ ...PRO, profile_missing_items: ['primary_category'] });
    show(<EditProfile />);
    expect(
      await screen.findByText('Your main category is no longer offered on Tatva'),
    ).toBeTruthy();
    expect(screen.getByText('No main category')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Choose a category' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/category?from=edit');
  });

  it('active role is homeowner: one action, no form and no Save', async () => {
    mockActiveRole = 'homeowner';
    edit();
    show(<EditProfile />);
    expect(
      await screen.findByText('Switch to your professional side to edit this profile.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('loading: the skeleton, with the real app bar and Save bar', () => {
    mockRequest.mockImplementation(() => new Promise(() => undefined));
    show(<EditProfile />);
    expect(screen.getByLabelText('Loading your profile')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('Finish your profile: project photos open the Portfolio tab, no "later build" line', async () => {
    edit();
    show(<EditProfile />);
    fireEvent.press(await screen.findByRole('button', { name: 'Add at least 3 project photos' }));
    expect(mockPush).toHaveBeenCalledWith('/portfolio');
    expect(screen.queryByText('Adding photos arrives in the next build.')).toBeNull();
    expect(screen.queryByText('Verification arrives in a later build.')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Submit your verification documents' }));
    expect(mockPush).toHaveBeenCalledWith('/pro/verification/documents');
  });
});
