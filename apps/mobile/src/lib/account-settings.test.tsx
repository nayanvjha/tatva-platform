import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Me, ProfessionalSelf } from '@tatva/contracts';
import AccountScreen from '@/app/(tabs)/account';
import YourDetailsScreen from '@/app/account/details';
import type * as Zod from 'zod';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { baseMe, emitConnection, proMe, show } from '@/lib/testing/fixtures';
import { useUnsavedChanges } from '@/lib/unsaved';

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

const mockReplace = jest.fn<void, unknown[]>();
const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
    push: (...a: unknown[]) => {
      mockPush(...a);
    },
    back: jest.fn(),
    canGoBack: () => true,
  },
}));

const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me },
  signIn: jest.fn(() => Promise.resolve()),
  forget: jest.fn(() => Promise.resolve()),
  signOut: jest.fn(() => Promise.resolve()),
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});
// The public web origin is a build setting; the tests give it one so the link row is drawn.
jest.mock('@/lib/share', () => ({
  publicUrl: (path: string) => `https://tatva.example${path}`,
  shareLink: jest.fn(() => Promise.resolve()),
}));
const mockSetString = jest.fn<Promise<boolean>, [string]>(() => Promise.resolve(true));
jest.mock('expo-clipboard', () => ({ setStringAsync: (t: string) => mockSetString(t) }));
jest.mock('@/lib/app-status', () => ({
  useAppStatus: () => ({ state: { kind: 'loading' }, refresh: jest.fn() }),
}));

const proSelf = (over: Partial<ProfessionalSelf> = {}) =>
  ({
    business_name: 'Khanna Design Studio',
    display_name: 'Meera Khanna',
    cover_image_url: null,
    verification_status: 'pending',
    ...over,
  }) as ProfessionalSelf;

type Routes = Record<string, () => Promise<unknown>>;
function serve(me: Me, over: Routes = {}, pro = proSelf()) {
  mockAuth.state = { kind: 'signed_in', me };
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (over[key]) return over[key]();
    if (key === 'GET /me') return Promise.resolve(me);
    if (key === 'GET /me/homeowner-profile')
      return Promise.resolve({
        locality: { id: '00000000-0000-4000-8000-0000000000c1', slug: 's56', name: 'Sector 56' },
      });
    if (key === 'GET /professionals/me') return Promise.resolve(pro);
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}

const dualHomeowner: Me = { ...proMe, name: 'Vikram Arora', active_role: 'homeowner' };

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockPush.mockReset();
  mockAuth.setMe.mockClear();
  mockAuth.signIn.mockClear();
  mockAuth.signOut.mockClear();
  mockAuth.forget.mockClear();
});

describe('A-09 homeowner', () => {
  // Label queries: the same accessible names as getByRole, much cheaper on a long screen.
  it('default: identity block, groups in order, rows, Log out and the version', async () => {
    serve(baseMe);
    show(<AccountScreen />);
    expect(await screen.findByText('Priya Malhotra')).toBeTruthy();
    expect(screen.getByText('Homeowner')).toBeTruthy();
    expect(screen.getByText('Mobile number ending 42')).toBeTruthy();
    for (const h of ['You', 'Role', 'Privacy', 'Help']) expect(screen.getByText(h)).toBeTruthy();
    // "Account" is both the bar title and the last group.
    expect(screen.getAllByText('Account')).toHaveLength(2);
    expect(await screen.findByLabelText('Your locality, Sector 56')).toBeTruthy();
    for (const name of [
      'Your details',
      'Join as a professional, Create a profile, add your work and get verified by Tatva',
      'Privacy and consent',
      'Help and support, opens the Tatva website',
      'Changed your number?',
      'Terms, opens the Tatva website',
      'Privacy notice, opens the Tatva website',
      'Delete account',
      'Log out',
    ])
      expect(screen.getByLabelText(name)).toBeTruthy();
    expect(screen.getByLabelText('Sign out of all devices')).toBeEnabled();
    expect(screen.getByText(/^Tatva \d+\.\d+\.\d+/)).toBeTruthy();
    expect(screen.queryByText('Finish setting up')).toBeNull();
    expect(screen.queryByText(/Switch to professional/)).toBeNull();
  });

  it('Blocked people sits under Privacy with its count, none at zero (P10)', async () => {
    const page =
      (n: number, next: string | null = null) =>
      () =>
        Promise.resolve({
          data: Array.from({ length: n }, (_, i) => ({
            user_id: `00000000-0000-4000-8000-${String(900 + i).padStart(12, '0')}`,
            display_name: `Person ${i}`,
            is_professional: false,
            avatar: null,
            blocked_at: '2026-10-20T10:00:00.000Z',
          })),
          next_cursor: next,
        });
    serve(baseMe, { 'GET /blocks': page(2) });
    const { unmount } = show(<AccountScreen />);
    await screen.findByText('Priya Malhotra');
    expect(await screen.findByLabelText('Blocked people, 2')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Blocked people, 2'));
    expect(mockPush).toHaveBeenCalledWith('/account/blocked');
    unmount();
    serve(baseMe, { 'GET /blocks': page(0) });
    show(<AccountScreen />);
    await screen.findByText('Priya Malhotra');
    expect(await screen.findByLabelText('Blocked people')).toBeTruthy();
    expect(screen.queryByLabelText(/Blocked people, /)).toBeNull();
  });

  it('a professional sees Blocked people too, "20+" with more pages', async () => {
    serve(proMe, {
      'GET /blocks': () =>
        Promise.resolve({
          data: Array.from({ length: 20 }, (_, i) => ({
            user_id: `00000000-0000-4000-8000-${String(800 + i).padStart(12, '0')}`,
            display_name: `Person ${i}`,
            is_professional: false,
            avatar: null,
            blocked_at: '2026-10-20T10:00:00.000Z',
          })),
          next_cursor: 'more',
        }),
    });
    show(<AccountScreen />);
    expect(await screen.findByLabelText('Blocked people, 20+')).toBeTruthy();
  });

  it('rows and the bell go where the sheet says', async () => {
    serve(baseMe);
    show(<AccountScreen />);
    await screen.findByText('Priya Malhotra');
    // The bell in the bar opens A-13; the Notifications row opens A-19 (P11).
    const [bell, row] = screen.getAllByLabelText('Notifications');
    fireEvent.press(bell!);
    expect(mockPush).toHaveBeenCalledWith('/notifications');
    fireEvent.press(row!);
    expect(mockPush).toHaveBeenCalledWith('/account/notifications');
    fireEvent.press(screen.getByLabelText('Your details'));
    expect(mockPush).toHaveBeenCalledWith('/account/details');
    fireEvent.press(screen.getByLabelText('Delete account'));
    expect(mockPush).toHaveBeenCalledWith('/account/delete');
  });

  it('loading: a skeleton for the identity block', () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<AccountScreen />);
    expect(screen.getByLabelText('Loading your details')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Your details' })).toBeTruthy();
  });

  it('details failed: the error replaces only the identity block', async () => {
    serve(baseMe, { 'GET /me': () => Promise.reject(new ApiError('INTERNAL' as never, 500, 'r')) });
    show(<AccountScreen />);
    expect(await screen.findByText("We couldn't load your account details")).toBeTruthy();
    expect(screen.getByText("Your settings haven't changed. Try again.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Privacy and consent' })).toBeEnabled();
    mockRequest.mockImplementation((p: string) =>
      Promise.resolve(p === '/me' ? baseMe : { locality: null }),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Priya Malhotra')).toBeTruthy();
  });

  it('offline: last updated time, sign out everywhere off, delete says why', async () => {
    serve(baseMe);
    show(<AccountScreen />);
    await screen.findByText('Priya Malhotra');
    act(() => emitConnection(false, false));
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out of all devices' })).toBeDisabled();
    expect(screen.getByText('Connect to make changes.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeEnabled();
  });

  it('cached details stay when the refresh finds no connection', async () => {
    serve(baseMe, { 'GET /me': () => Promise.reject(new NetworkError('r', false)) });
    show(<AccountScreen />);
    expect(await screen.findByText('Priya Malhotra')).toBeTruthy();
    expect(screen.queryByText("We couldn't load your account details")).toBeNull();
  });

  it('no locality reads "Add your locality"', async () => {
    serve(baseMe, { 'GET /me/homeowner-profile': () => Promise.resolve({ locality: null }) });
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Add your locality' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/homeowner/place?mode=edit');
  });

  it('dual role: the switch row comes first and the Role group is gone', async () => {
    serve(dualHomeowner);
    show(<AccountScreen />);
    expect(
      await screen.findByRole('button', {
        name: 'Switch to professional, Viewing as Homeowner',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Role' })).toBeNull();
  });

  it('log out: the dialog, "Logging out", then the welcome screen', async () => {
    serve(baseMe);
    let finish: () => void = () => undefined;
    mockAuth.signOut.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Log out' }));
    expect(screen.getByText('Log out of Tatva on this device?')).toBeTruthy();
    expect(
      screen.getByText("You'll need a code sent to your mobile number to sign in again."),
    ).toBeTruthy();
    fireEvent.press(screen.getAllByRole('button', { name: 'Log out' }).at(-1)!);
    expect(await screen.findByText('Logging out')).toBeTruthy();
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
  });

  it('sign out of all devices: confirm, signing out, failure keeps the sheet', async () => {
    let fail = true;
    serve(baseMe, {
      'POST /auth/logout-all': () =>
        fail ? Promise.reject(new ApiError('INTERNAL' as never, 500, 'r')) : Promise.resolve(),
    });
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out of all devices' }));
    expect(screen.getByText('Sign out of all devices?')).toBeTruthy();
    expect(
      screen.getByText("You'll be signed out on this phone and anywhere else you're signed in."),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Sign out everywhere' }));
      await Promise.resolve();
    });
    expect(await screen.findByText("We couldn't sign you out everywhere. Try again.")).toBeTruthy();
    expect(mockAuth.forget).not.toHaveBeenCalled();
    fail = false;
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Sign out everywhere' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockAuth.forget).toHaveBeenCalled());
    expect(mockReplace).toHaveBeenCalledWith('/');
    expect(mockRequest).toHaveBeenCalledWith(
      '/auth/logout-all',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('signing out everywhere: the button says so and Cancel is off', async () => {
    serve(baseMe, { 'POST /auth/logout-all': () => new Promise(() => undefined) });
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Sign out of all devices' }));
    fireEvent.press(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('Signing out')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('changed your number: support-assisted, with the contact placeholder', async () => {
    serve(baseMe);
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Changed your number?' }));
    expect(
      screen.getByText(
        "Your mobile number is how you sign in, so it can't be changed in the app. Contact Tatva support from the number ending 42 and we'll move your account to the new one.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Placeholder: support contact')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeTruthy();
  });
});

describe('A-09 professional', () => {
  it('in review: identity caption, profile rows, the pill and the link caption', async () => {
    serve(proMe);
    show(<AccountScreen />);
    expect(await screen.findByText('Meera Khanna')).toBeTruthy();
    expect(screen.getByText('Mobile number ending 21')).toBeTruthy();
    // The identity caption and the switch row's supporting line.
    expect(screen.getAllByText('Viewing as Professional')).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: 'Switch to homeowner, Viewing as Professional' }),
    ).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Your profile' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit profile' })).toBeTruthy();
    expect(await screen.findByText('In review')).toBeTruthy();
    expect(screen.getByLabelText('Verification, In review')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Preview my profile' })).toBeTruthy();
    expect(screen.getByText("Your public link works once you're verified.")).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Roles' })).toBeNull();
  });

  it('needs more from you, profile unfinished', async () => {
    const me: Me = {
      ...proMe,
      onboarding: { ...proMe.onboarding, professional_done: false },
      professional: { ...proMe.professional!, verification_status: 'needs_more' },
    };
    serve(me, {}, proSelf({ verification_status: 'needs_more' }));
    show(<AccountScreen />);
    expect(await screen.findByRole('button', { name: 'Finish your profile' })).toBeTruthy();
    expect(await screen.findByText('Needs more from you')).toBeTruthy();
  });

  it('verification suspended: the pill and the not-available caption', async () => {
    serve(proMe, {}, proSelf({ verification_status: 'suspended' }));
    show(<AccountScreen />);
    expect(await screen.findByText('Suspended')).toBeTruthy();
    expect(screen.getByText("Your public link shows 'not available' for now.")).toBeTruthy();
  });

  it('single role: no switch row, the Roles group offers the homeowner role', async () => {
    serve({ ...proMe, roles: ['professional'] });
    show(<AccountScreen />);
    expect(
      await screen.findByRole('button', {
        name: 'Add homeowner role, Browse and message professionals with the same phone number.',
      }),
    ).toBeTruthy();
    expect(screen.queryByText('Switch to homeowner')).toBeNull();
  });

  it('in review: no link row, and Preview my profile opens P-07', async () => {
    serve(proMe);
    show(<AccountScreen />);
    await screen.findByText('In review');
    expect(screen.queryByRole('button', { name: 'Copy public link' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Preview my profile' }));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview');
  });

  const verifiedMe: Me = {
    ...proMe,
    professional: { ...proMe.professional!, verification_status: 'verified' },
  };

  it('verified: My public profile opens H-32 and Copy public link copies the full link', async () => {
    mockSetString.mockClear();
    serve(verifiedMe, {}, proSelf({ verification_status: 'verified' }));
    show(<AccountScreen />);
    await screen.findByText('Verified');
    expect(screen.queryByText("Your public link works once you're verified.")).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'My public profile' }));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'khanna-design-studio' },
    });
    expect(screen.getByText('/professionals/khanna-design-studio')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Copy public link' }));
      await Promise.resolve();
    });
    expect(mockSetString).toHaveBeenCalledWith(
      'https://tatva.example/professionals/khanna-design-studio',
    );
    expect(await screen.findByText('Link copied')).toBeTruthy();
  });

  it('verified, copy failed: the Toast carries the retry', async () => {
    mockSetString.mockClear();
    mockSetString.mockRejectedValueOnce(new Error('denied'));
    serve(verifiedMe, {}, proSelf({ verification_status: 'verified' }));
    show(<AccountScreen />);
    await screen.findByText('Verified');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Copy public link' }));
      await Promise.resolve();
    });
    expect(await screen.findByText("Couldn't copy the link. Try again.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await Promise.resolve();
    });
    expect(mockSetString).toHaveBeenCalledTimes(2);
  });

  it('offline: sign out of all devices is off', async () => {
    serve(proMe);
    show(<AccountScreen />);
    await screen.findByText('Meera Khanna');
    act(() => emitConnection(false, false));
    expect(screen.getByRole('button', { name: 'Sign out of all devices' })).toBeDisabled();
    expect(screen.getByText(/^Viewing as Professional\. Last updated /)).toBeTruthy();
  });
});

describe('A-07 role switch sheet', () => {
  async function openSheet(me: Me) {
    serve(me);
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: /^Switch to / }));
    await screen.findByText('Viewing as');
  }

  it('select, then confirm with a button that names the target', async () => {
    await openSheet(dualHomeowner);
    expect(screen.getByRole('radio', { name: 'Homeowner' })).toBeChecked();
    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText('In review')).toBeTruthy();
    const go = screen.getByRole('button', { name: 'Switch to Professional' });
    expect(go).toBeDisabled();
    mockRequest.mockImplementation((path: string) =>
      path === '/me/active-role'
        ? Promise.resolve({ ...dualHomeowner, active_role: 'professional' })
        : Promise.resolve(dualHomeowner),
    );
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    expect(mockRequest).not.toHaveBeenCalledWith('/me/active-role', expect.anything());
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
      await Promise.resolve();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      '/me/active-role',
      expect.objectContaining({ method: 'PATCH', body: { role: 'professional' } }),
    );
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
    expect(await screen.findByText('Now viewing as Professional')).toBeTruthy();
  });

  it('switching: "Switching" while the request runs', async () => {
    await openSheet(dualHomeowner);
    mockRequest.mockReturnValue(new Promise(() => undefined));
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
    expect(await screen.findByText('Switching')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Homeowner' })).toBeDisabled();
  });

  it('switch failed: a Toast above the sheet, still in the current role', async () => {
    await openSheet(dualHomeowner);
    mockRequest.mockRejectedValue(new NetworkError('r', false));
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
      await Promise.resolve();
    });
    expect(await screen.findByText("We couldn't switch roles. Try again.")).toBeTruthy();
    expect(screen.getByText('Viewing as')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('offline: the button is off with "Connect to switch."', async () => {
    await openSheet(dualHomeowner);
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    act(() => emitConnection(false, false));
    expect(screen.getByRole('button', { name: 'Switch to Professional' })).toBeDisabled();
    expect(screen.getByText('Connect to switch.')).toBeTruthy();
  });

  it('role not held (403): the row goes and a banner explains', async () => {
    await openSheet(dualHomeowner);
    mockRequest.mockRejectedValue(new ApiError('ROLE_NOT_HELD', 403, 'r'));
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
      await Promise.resolve();
    });
    expect(
      await screen.findByText("You don't have a professional profile yet. Add one to switch."),
    ).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Professional' })).toBeNull();
  });

  it('unsaved changes elsewhere ask first: keep editing, or discard and switch', async () => {
    function Dirty() {
      useUnsavedChanges(true, "The name you typed hasn't been saved.");
      return null;
    }
    serve(dualHomeowner);
    show(
      <>
        <Dirty />
        <AccountScreen />
      </>,
    );
    fireEvent.press(await screen.findByRole('button', { name: /^Switch to / }));
    fireEvent.press(screen.getByRole('radio', { name: 'Professional' }));
    fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
    expect(screen.getByText('Discard your changes and switch?')).toBeTruthy();
    expect(screen.getByText("The name you typed hasn't been saved.")).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith('/me/active-role', expect.anything());
    mockRequest.mockResolvedValue({ ...dualHomeowner, active_role: 'professional' });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Discard and switch' }));
      await Promise.resolve();
    });
    expect(mockRequest).toHaveBeenCalledWith('/me/active-role', expect.anything());
  });

  it('single role: "Join as a professional" adds the role and opens P-01', async () => {
    serve(baseMe);
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: /^Join as a professional,/ }));
    expect(screen.getByRole('radio', { name: 'Homeowner' })).toBeChecked();
    expect(
      screen.getByText('Set up a profile, add a project and send documents for verification.'),
    ).toBeTruthy();
    const added = { ...baseMe, roles: ['homeowner', 'professional'] };
    mockRequest.mockImplementation((path: string) =>
      path === '/me/roles'
        ? Promise.resolve({
            user: added,
            session: { token: 't'.repeat(43), expires_at: '2026-12-01T00:00:00.000Z' },
          })
        : Promise.resolve({ ...added, active_role: 'professional' }),
    );
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Join as a professional' }).at(-1)!);
      await Promise.resolve();
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro'));
    expect(mockAuth.signIn).toHaveBeenCalledWith('t'.repeat(43), added);
    expect(mockRequest).toHaveBeenCalledWith(
      '/me/roles',
      expect.objectContaining({ body: { add: 'professional' } }),
    );
  });

  it('professional side: the business name, the caption and "Switch to Homeowner"', async () => {
    await openSheet(proMe);
    expect(screen.getByRole('radio', { name: 'Professional' })).toBeChecked();
    expect(screen.getAllByText('Khanna Design Studio').length).toBeGreaterThan(0);
    expect(screen.getByText('Find and message professionals')).toBeTruthy();
    expect(
      screen.getByText('Your professional profile stays public while you browse as a homeowner.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch to Homeowner' })).toBeDisabled();
  });

  it('professional, single role: "Add homeowner role" goes to Home with a toast', async () => {
    const single: Me = { ...proMe, roles: ['professional'] };
    serve(single);
    show(<AccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: /^Add homeowner role,/ }));
    const added = { ...single, roles: ['professional', 'homeowner'] };
    mockRequest.mockImplementation((path: string) =>
      path === '/me/roles'
        ? Promise.resolve({
            user: added,
            session: { token: 't'.repeat(43), expires_at: '2026-12-01T00:00:00.000Z' },
          })
        : Promise.resolve({ ...added, active_role: 'homeowner' }),
    );
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Add homeowner role' }).at(-1)!);
      await Promise.resolve();
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
    expect(await screen.findByText('Now viewing as Homeowner')).toBeTruthy();
  });
});

describe('A-09 section: Your details', () => {
  it('saves a changed name and confirms inline', async () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    mockRequest.mockResolvedValue({ ...baseMe, name: 'Priya M Malhotra' });
    show(<YourDetailsScreen />);
    expect(screen.getByText('This is the name professionals see in messages.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText(/Your name/), 'Priya M Malhotra');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
      await Promise.resolve();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      '/me',
      expect.objectContaining({ method: 'PATCH', body: { name: 'Priya M Malhotra' } }),
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('invalid: the canon error string', () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    show(<YourDetailsScreen />);
    fireEvent.changeText(screen.getByLabelText(/Your name/), 'P');
    fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByText('Enter your name using 2 to 60 characters.')).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('save failed: a banner and the typed value is kept', async () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    mockRequest.mockRejectedValue(new ApiError('INTERNAL' as never, 500, 'r'));
    show(<YourDetailsScreen />);
    fireEvent.changeText(screen.getByLabelText(/Your name/), 'Priya M Malhotra');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
      await Promise.resolve();
    });
    expect(await screen.findByText("We couldn't save your name. Try again.")).toBeTruthy();
    expect(screen.getByDisplayValue('Priya M Malhotra')).toBeTruthy();
  });

  it('offline: read-only with the reason under the button', () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    show(<YourDetailsScreen />);
    act(() => emitConnection(false, false));
    expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled();
    expect(screen.getByText('Connect to make changes.')).toBeTruthy();
  });
});
