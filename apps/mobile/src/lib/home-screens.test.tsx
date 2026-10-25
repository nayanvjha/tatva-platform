import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ProfessionalDashboard } from '@tatva/contracts';
import type * as ReactModule from 'react';
import * as SecureStore from 'expo-secure-store';
import { Linking, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from '@/app/(tabs)/home';
import { ToastProvider } from '@/components/Overlays';
import type { VerificationBannerInput } from '@/components/verification/VerificationBanner';
import type * as ApiModule from '@/lib/api';
import { bannerInput, bannerRoute, greeting, homeChecklist, P10_SLOTS } from '@/lib/dashboard';
import { resetInbox } from '@/lib/inbox';
import { resetVerificationCache, verificationDraft } from '@/lib/verification';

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
let mockParams: Record<string, string> = {};
const mockNavigate = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => {
        mockPush(...a);
      },
      navigate: (...a: unknown[]) => mockNavigate(...a),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: () => null,
    useLocalSearchParams: () => mockParams,
    // Runs once on mount, as the first focus does.
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

jest.mock('@/lib/links', () => ({
  supportMailto: (s: string) => `mailto:support@example.test?subject=${s}`,
  websiteUrl: () => null,
}));

const OWNER = '00000000-0000-4000-8000-000000000001';
let mockMe: Record<string, unknown>;
const mockSetMe = jest.fn((m: Record<string, unknown>) => {
  mockMe = m;
});
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({ state: { kind: 'signed_in', me: mockMe }, setMe: mockSetMe }),
}));

const ME = {
  id: OWNER,
  name: 'Meera Kapoor',
  active_role: 'professional',
  roles: ['homeowner', 'professional'],
  status: 'active',
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: true,
    professional_step: 'P-07',
    professional_done: true,
  },
  professional: { id: '00000000-0000-4000-8000-000000000002' },
};

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

// 04:30 UTC is 10:00 in India.
const THU = '2026-10-01T04:30:00.000Z';
const MON19 = '2026-10-19T04:30:00.000Z';
const NOTE = 'The copy is cropped. Please upload all four corners.';

type Banner = ProfessionalDashboard['banner'];
function dash(
  state: Banner['state'],
  over: Omit<Partial<ProfessionalDashboard>, 'banner'> & { banner?: Partial<Banner> } = {},
): ProfessionalDashboard {
  const { banner, ...rest } = over;
  return {
    banner: {
      state,
      items: [],
      decided_at: null,
      suspended_at: null,
      reason_code: null,
      ...banner,
    },
    chip: { state, first_session_after_decision: false },
    missing_items: [],
    counts: null,
    deletion: null,
    onboarding_done: true,
    ...rest,
  };
}
const PRO = {
  id: '00000000-0000-4000-8000-000000000002',
  display_name: 'Meera Kapoor',
  verification_status: 'not_started',
  cover_file_id: '00000000-0000-4000-8000-000000000003',
  profile_missing_items: [],
};

/** New enquiries for the P-10 block (P9.13); the New filter answers oldest first. */
let mockEnquiries: unknown[] = [];
type Route = (opts?: RequestOpts) => Promise<unknown>;
function serve(d: ProfessionalDashboard | Route, pro: Record<string, unknown> = PRO) {
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/professionals/me/dashboard')
      return typeof d === 'function' ? d(opts) : Promise.resolve(d);
    if (path === '/professionals/me') return Promise.resolve(pro);
    if (path.startsWith('/conversations?filter=new'))
      return Promise.resolve({
        data: mockEnquiries,
        next_cursor: null,
        meta: { unread_conversations: mockEnquiries.length, new_total: mockEnquiries.length },
      });
    if (path === '/me/active-role' && opts?.method === 'PATCH')
      return Promise.resolve({ ...mockMe, active_role: 'professional' });
    return Promise.reject(new Error(`unexpected ${opts?.method ?? 'GET'} ${path}`));
  });
}

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <HomeScreen />
      </ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
  await flush();
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
/** Host views with this role (banners are not focusable elements of their own). */
const withRole = (role: string) =>
  screen.UNSAFE_root.findAll(
    (x) => typeof x.type === 'string' && x.props.accessibilityRole === role,
  );
const chip = (label: string) => `Verification: ${label}. Opens verification status`;
/** The P-10 slots on screen, top to bottom. */
const slots = () => {
  const seen: string[] = [];
  for (const n of screen.UNSAFE_root.findAll(
    (x) => typeof x.props.testID === 'string' && x.props.testID.startsWith('p10-'),
  )) {
    const key = String(n.props.testID).slice(4);
    if (!seen.includes(key)) seen.push(key);
  }
  return seen;
};
const checklist = () =>
  within(screen.getByLabelText('Finish your profile'))
    .getAllByRole('button')
    .map((b) => b.props.accessibilityLabel as string);

async function open(d: ProfessionalDashboard | Route, pro: Record<string, unknown> = PRO) {
  serve(d, pro);
  show();
  await flush();
}

beforeEach(async () => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockSetMe.mockClear();
  mockParams = {};
  mockMe = { ...ME };
  mockEnquiries = [];
  resetInbox();
  resetVerificationCache();
  await SecureStore.deleteItemAsync('tatva.pro.p06-draft');
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

describe('P-10 rules', () => {
  it('greets by the time of day in India, first name only', () => {
    expect(greeting('Meera Kapoor', new Date('2026-10-01T06:29:00Z'))).toBe('Good morning, Meera');
    expect(greeting('Meera', new Date('2026-10-01T06:30:00Z'))).toBe('Good afternoon, Meera');
    expect(greeting('Meera', new Date('2026-10-01T11:30:00Z'))).toBe('Good evening, Meera');
    expect(greeting(null, new Date('2026-10-01T02:00:00Z'))).toBe('Good morning');
  });

  it('checklist: only what is missing, main sheet names, cover after the bio, routes to the fix', () => {
    const rows = homeChecklist(
      ['portfolio_images', 'bio', 'verification_documents', 'primary_category', 'services'],
      { cover_file_id: null },
    );
    expect(rows.map((r) => [r.label, r.route])).toEqual([
      ['Add a short bio', '/pro/profile'],
      ['Add a cover photo', '/pro/profile'],
      ['Add the services you offer', '/onboarding/pro/services?from=edit'],
      ['Publish your first project', '/portfolio'],
      ['Submit verification documents', '/pro/verification/documents'],
    ]);
    expect(homeChecklist([], { cover_file_id: null }).map((r) => r.key)).toEqual(['cover']);
    expect(homeChecklist(['business_name'], { cover_file_id: null }).map((r) => r.key)).toEqual([
      'business_name',
      'cover',
    ]);
    expect(homeChecklist([], null)).toEqual([]);
  });

  it('banner per dashboard state; verified has none; every action has a route', () => {
    expect(bannerInput(dash('verified'), false)).toBeNull();
    expect(bannerInput(dash('not_started'), true)).toEqual({ state: 'draft' });
    expect(
      bannerInput(dash('rejected', { banner: { reason_code: 'fake_identity' } }), false),
    ).toEqual({ state: 'rejected', reasonCode: null, note: null });
    expect(bannerInput(dash('suspended'), false)).toBeNull();
    expect(
      (
        [
          { state: 'not_started' },
          { state: 'draft' },
          { state: 'pending' },
          { state: 'needs_more', items: [] },
          { state: 'rejected', reasonCode: null, note: null },
          { state: 'suspended', suspendedAt: THU, reasonCode: null },
          { state: 'verified_first', city: 'Gurugram' },
        ] as VerificationBannerInput[]
      ).map(bannerRoute),
    ).toEqual([
      '/pro/verification/documents',
      '/pro/verification/documents',
      '/pro/verification',
      '/pro/verification/documents?mode=resubmit',
      '/pro/verification/documents',
      null,
      '/onboarding/pro/preview',
    ]);
    expect(P10_SLOTS[0]).toBe('deletion');
  });
});

describe('P-10 professional home', () => {
  const FIRST_RUN = dash('not_started', {
    missing_items: ['bio', 'portfolio_images', 'verification_documents'],
  });
  const NO_COVER = { ...PRO, cover_file_id: null };

  it('first run, not started: chip, greeting, one banner, the checklist, the stats caption, preview', async () => {
    await open(FIRST_RUN, NO_COVER);
    expect(screen.getByRole('button', { name: chip('Not started') })).toBeTruthy();
    expect(
      screen.getByRole('header', { name: /^Good (morning|afternoon|evening), Meera$/ }),
    ).toBeTruthy();
    expect(screen.getByText('Get verified to appear in search')).toBeTruthy();
    expect(
      screen.getByText('Homeowners can only find and message verified professionals.'),
    ).toBeTruthy();
    expect(checklist()).toEqual([
      'Add a short bio',
      'Add a cover photo',
      'Publish your first project',
      'Submit verification documents',
    ]);
    expect(screen.getByText('Stats appear once you are verified')).toBeTruthy();
    // D-P6-118: the stale "next builds" line is gone.
    expect(screen.queryByText(/arrive in the next builds/)).toBeNull();
    await press('Submit documents');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents');
    await press('Add a cover photo');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/profile');
    await press('Publish your first project');
    expect(mockPush).toHaveBeenLastCalledWith('/portfolio');
    await press('Preview your profile');
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/pro/preview');
    await press(chip('Not started'));
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification');
  });

  it('first run at 360: the chip collapses, the banner and checklist come before the counts', async () => {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 1 });
    await open(FIRST_RUN, NO_COVER);
    expect(screen.queryByText('Not started')).toBeNull();
    expect(screen.getByRole('button', { name: chip('Not started') })).toBeTruthy();
    expect(slots()).toEqual(['verification', 'checklist', 'counts', 'preview']);
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  });

  it('in review: info banner, View status, the verification row has left the checklist', async () => {
    await open(dash('pending', { missing_items: ['bio', 'portfolio_images'] }));
    expect(screen.getByRole('button', { name: chip('In review') })).toBeTruthy();
    expect(screen.getByText("We're checking your documents")).toBeTruthy();
    expect(
      screen.getByText("We usually review within 24 hours. We'll notify you when it's done."),
    ).toBeTruthy();
    expect(checklist()).toEqual(['Add a short bio', 'Publish your first project']);
    await press('View status');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification');
  });

  it('needs more, one document: names it, prints the note, Upload opens resubmit', async () => {
    await open(
      dash('needs_more', {
        banner: {
          items: [{ kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE }],
        },
        missing_items: ['portfolio_images'],
      }),
    );
    expect(screen.getByRole('button', { name: chip('Needs more from you') })).toBeTruthy();
    expect(screen.getByText('We need another document: GST certificate')).toBeTruthy();
    expect(screen.getByText(`"${NOTE}"`)).toBeTruthy();
    await press('Upload GST certificate');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents?mode=resubmit');
  });

  it('needs more, two documents with a long note: both named, nothing truncated', async () => {
    const long =
      'The electricity bill is older than three months. Please upload a bill, a rent agreement or a bank statement dated after Wed 1 Jul 2026 that shows the studio address in DLF Phase 2 exactly as you entered it.';
    await open(
      dash('needs_more', {
        banner: {
          items: [
            { kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE },
            { kind: 'document', doc_type: 'trade_licence', reason_code: null, note: long },
          ],
        },
      }),
    );
    expect(
      screen.getByText('We need two more documents: GST certificate and trade licence'),
    ).toBeTruthy();
    const message = screen.getByText(
      `GST certificate: the copy is cropped. Please upload all four corners. Trade licence: the electricity bill is older than three months. Please upload a bill, a rent agreement or a bank statement dated after Wed 1 Jul 2026 that shows the studio address in DLF Phase 2 exactly as you entered it.`,
    );
    expect(message.props.numberOfLines).toBeUndefined();
    await press('Upload documents');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents?mode=resubmit');
  });

  it('needs more, three items: one banner naming the first and "and 2 more"', async () => {
    await open(
      dash('needs_more', {
        banner: {
          items: [
            {
              kind: 'document',
              doc_type: 'gov_photo_id',
              reason_code: 'document_expired',
              note: null,
            },
            { kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE },
            { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
          ],
        },
      }),
    );
    expect(
      screen.getByText('We need another document: Government photo ID, and 2 more'),
    ).toBeTruthy();
    expect(screen.getByText('"This document has expired. Upload a current one."')).toBeTruthy();
    expect(withRole('summary')).toHaveLength(1);
  });

  it('needs more, a reference: the reference is not named, Give another reference', async () => {
    await open(
      dash('needs_more', {
        banner: {
          items: [
            { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
          ],
        },
      }),
    );
    expect(screen.getByText('We need another reference')).toBeTruthy();
    await press('Give another reference');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents?mode=resubmit');
  });

  it('not approved: danger banner announced as an alert, the reason, Submit again', async () => {
    await open(dash('rejected', { banner: { reason_code: 'document_mismatch' } }));
    expect(screen.getByRole('button', { name: chip('Not approved') })).toBeTruthy();
    expect(withRole('alert')).toHaveLength(1);
    const alert = withRole('alert')[0]!;
    expect(within(alert).getByText("We couldn't verify your profile")).toBeTruthy();
    expect(
      within(alert).getByText(
        'Reason: the details on this document do not match your profile. You can fix this and submit again.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Stats appear once you are verified')).toBeTruthy();
    await press('Submit again');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents');
  });

  it('suspended: the paused line with the date, Contact support opens the support link', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await open(dash('suspended', { banner: { suspended_at: THU, reason_code: 'fake_identity' } }));
    expect(screen.getByRole('button', { name: chip('Suspended') })).toBeTruthy();
    expect(screen.getByText('Your profile is hidden from homeowners')).toBeTruthy();
    expect(
      screen.getByText(
        "We paused your verification on Thu 1 Oct 2026. Your existing conversations continue, but you can't receive new enquiries.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Stats appear once you are verified')).toBeTruthy();
    await press('Contact support');
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:.*Verification$/));
    openURL.mockRestore();
  });

  it('just verified, first open: no banner, the "Verified" chip, real counts, the no-enquiries block', async () => {
    await open(
      dash('verified', {
        chip: { state: 'verified', first_session_after_decision: true },
        counts: { profile_views_7d: 12, enquiries_7d: 0 },
      }),
      { ...PRO, verification_status: 'verified' },
    );
    expect(screen.getByRole('button', { name: chip('Verified') })).toBeTruthy();
    expect(withRole('summary')).toHaveLength(0);
    expect(screen.queryByText("You're verified")).toBeNull();
    expect(screen.getByLabelText('Profile views, last 7 days: 12')).toBeTruthy();
    expect(screen.getByLabelText('Enquiries, last 7 days: 0')).toBeTruthy();
    expect(screen.getByText('No enquiries yet.')).toBeTruthy();
    await press('Add a project');
    expect(mockPush).toHaveBeenLastCalledWith('/portfolio');
  });

  it('verified with new enquiries: the count, the oldest, two rows, and Reply', async () => {
    const enquiry = (n: number, hours: number) => ({
      id: `00000000-0000-4000-8000-00000000010${n}`,
      status: 'new',
      origin: 'enquiry',
      counterpart: { kind: 'homeowner', name: `Ritu ${n}`, is_former_member: false },
      category: null,
      locality: null,
      last_message: {
        snippet: `We have a 3 BHK ${n}`,
        kind: 'text',
        sender_is_me: false,
        created_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
      },
      last_message_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
      unread_count: 1,
      can_send: true,
      read_only_reason: null,
      has_open_consultation: false,
      created_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
      enquiry_at: new Date(Date.now() - hours * 3_600_000).toISOString(),
    });
    mockEnquiries = [enquiry(1, 5), enquiry(2, 2), enquiry(3, 1)];
    await open(dash('verified', { counts: { profile_views_7d: 38, enquiries_7d: 4 } }), {
      ...PRO,
      verification_status: 'verified',
    });
    expect(screen.queryByText('No enquiries yet.')).toBeNull();
    expect(screen.getByText('3 waiting for your reply')).toBeTruthy();
    expect(screen.getByText('Oldest: 5 h')).toBeTruthy();
    expect(screen.getByText('We have a 3 BHK 1')).toBeTruthy();
    expect(screen.getByText('We have a 3 BHK 2')).toBeTruthy();
    expect(screen.queryByText('We have a 3 BHK 3')).toBeNull();
    expect(slots()[0]).toBe('enquiries');
    await press('Reply');
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/messages', params: { filter: 'new' } });
  });

  it('verified, no enquiries yet, later session: the wordmark alone, no chip', async () => {
    await open(dash('verified', { counts: { profile_views_7d: 12, enquiries_7d: 0 } }), {
      ...PRO,
      verification_status: 'verified',
    });
    expect(screen.queryByRole('button', { name: /^Verification:/ })).toBeNull();
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(slots()).toEqual(['enquiries', 'counts', 'preview']);
  });

  it('draft, files not submitted: "Finish verification" with Continue; the chip stays Not started', async () => {
    await verificationDraft.save(OWNER, {
      photo_id: { docType: 'gov_photo_id', photos: [{ fileId: PRO.cover_file_id, size: 1 }] },
    });
    await open(dash('not_started'));
    expect(screen.getByText('Finish verification')).toBeTruthy();
    expect(screen.getByText("Your documents aren't submitted yet.")).toBeTruthy();
    expect(screen.getByRole('button', { name: chip('Not started') })).toBeTruthy();
    await press('Continue');
    expect(mockPush).toHaveBeenLastCalledWith('/pro/verification/documents');
  });

  it('a draft of another professional on this phone is not shown', async () => {
    await verificationDraft.save('someone-else', {
      photo_id: { docType: 'gov_photo_id', photos: [{ fileId: PRO.cover_file_id, size: 1 }] },
    });
    await open(dash('not_started'));
    expect(screen.getByText('Get verified to appear in search')).toBeTruthy();
  });

  it('refresh failed: the last known banner stays above the notice, with its time; Try again', async () => {
    await open(dash('pending'));
    screen.unmount();
    let fail = true;
    serve(() =>
      fail
        ? Promise.reject(new ApiError('SERVICE_UNAVAILABLE', 503, 'r', {}))
        : Promise.resolve(dash('pending')),
    );
    show();
    await flush();
    expect(screen.getByText("We're checking your documents")).toBeTruthy();
    expect(screen.getByText("We couldn't refresh your home. Try again.")).toBeTruthy();
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(slots()).toEqual(['verification', 'refresh', 'counts', 'preview']);
    fail = false;
    await press('Try again');
    expect(screen.queryByText("We couldn't refresh your home. Try again.")).toBeNull();
    expect(screen.queryByText(/^Last updated/)).toBeNull();
  });

  it('offline, cached: the banner action is off with its reason and Last updated shows', async () => {
    await open(dash('pending'));
    screen.unmount();
    serve(() => Promise.reject(new NetworkError('r', false)));
    show();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(
      screen.getByRole('button', { name: 'View status' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getByText('Connect to the internet to continue.')).toBeTruthy();
    expect(screen.getByText(/^Last updated/)).toBeTruthy();
    expect(screen.queryByText("We couldn't refresh your home. Try again.")).toBeNull();
  });

  it('loading: the header and greeting at once, the page busy', async () => {
    serve(() => new Promise(() => undefined));
    show();
    await flush();
    expect(
      screen.getByRole('header', { name: /^Good (morning|afternoon|evening), Meera$/ }),
    ).toBeTruthy();
    expect(screen.getByLabelText('Loading your home')).toBeTruthy();
    expect(screen.queryByText('Stats appear once you are verified')).toBeNull();
  });

  it('error, nothing cached: the error state with its code; Try again reads again', async () => {
    let fail = true;
    await open(() =>
      fail
        ? Promise.reject(new ApiError('SERVICE_UNAVAILABLE', 503, 'r', {}))
        : Promise.resolve(dash('pending')),
    );
    expect(screen.getByText('We could not load your home')).toBeTruthy();
    expect(screen.getByText('Check your connection and try again.')).toBeTruthy();
    expect(screen.getByText('Code: TVA-HOME-503')).toBeTruthy();
    fail = false;
    await press('Try again');
    expect(screen.getByText("We're checking your documents")).toBeTruthy();
  });

  it('scheduled for deletion: the reminder banner first, Open Account', async () => {
    await open(
      dash('verified', {
        deletion: { execute_after: MON19 },
        counts: { profile_views_7d: 0, enquiries_7d: 0 },
      }),
      { ...PRO, verification_status: 'verified' },
    );
    expect(screen.getByText('Your account will be deleted on Mon 19 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText(
        'Until then everything works as usual. You can keep your account from Account.',
      ),
    ).toBeTruthy();
    expect(slots()[0]).toBe('deletion');
    await press('Open Account');
    expect(mockPush).toHaveBeenLastCalledWith('/account');
  });

  it('nothing missing: the checklist block is not rendered', async () => {
    await open(dash('pending'));
    expect(screen.queryByLabelText('Finish your profile')).toBeNull();
  });

  it('a deactivated main category: the new-primary prompt, not a checklist row', async () => {
    await open(dash('pending', { missing_items: ['primary_category', 'bio'] }));
    expect(screen.getByText('Your main category is no longer offered on Tatva')).toBeTruthy();
    expect(checklist()).toEqual(['Add a short bio']);
    await press('Choose a category');
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/pro/category?from=edit');
  });

  it('profile not finished: the set-up card stays, P-10 is not drawn', async () => {
    mockMe = { ...ME, onboarding: { ...ME.onboarding, professional_done: false } };
    await open(dash('not_started'));
    expect(screen.getByText('Continue your profile')).toBeTruthy();
    expect(mockRequest.mock.calls.map((c) => c[0])).not.toContain('/professionals/me/dashboard');
  });
});

describe('P-10 active role is homeowner', () => {
  it('a link to the professional home asks before switching; Stay keeps the homeowner home', async () => {
    mockMe = { ...ME, active_role: 'homeowner' };
    mockParams = { as: 'professional' };
    serve(dash('pending'));
    show();
    await flush();
    expect(screen.getByText('Switch to your professional account?')).toBeTruthy();
    expect(screen.getByText('This screen is part of your professional account.')).toBeTruthy();
    await press('Stay as homeowner');
    expect(screen.queryByText('Switch to your professional account?')).toBeNull();
    expect(
      screen.getByText('Find a verified professional for your home in Gurugram.'),
    ).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith('/me/active-role', expect.anything());
  });

  it('Switch and open changes the active role; never a silent switch', async () => {
    mockMe = { ...ME, active_role: 'homeowner' };
    serve(dash('pending'));
    show();
    await flush();
    expect(screen.queryByText('Switch to your professional account?')).toBeNull();
    screen.unmount();
    mockParams = { as: 'professional' };
    show();
    await flush();
    await press('Switch and open');
    expect(mockRequest).toHaveBeenCalledWith(
      '/me/active-role',
      expect.objectContaining({ method: 'PATCH', body: { role: 'professional' } }),
    );
    expect(mockSetMe).toHaveBeenCalledWith(
      expect.objectContaining({ active_role: 'professional' }),
    );
  });
});
