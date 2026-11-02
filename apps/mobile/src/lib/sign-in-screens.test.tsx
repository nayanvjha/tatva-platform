import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabsLayout from '@/app/(tabs)/_layout';
import ConsentScreen from '@/app/onboarding/consent';
import NameScreen from '@/app/onboarding/name';
import RoleScreen from '@/app/onboarding/role';
import PhoneScreen from '@/app/sign-in/index';
import VerifyScreen from '@/app/sign-in/verify';
import WelcomeScreen from '@/app/welcome';
import { ToastProvider } from '@/components/Overlays';
import type * as ReactModule from 'react';
import type * as ZodModule from 'zod';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { resetAnalytics } from '@/lib/analytics';
import { countdown, homeFor, shortDate, signInFlow } from '@/lib/sign-in-flow';

// Tests live outside src/app so expo-router never treats them as routes.
type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
/** Calls other than the analytics batch: `/events` flushes on its own timer and may land in any test. */
const apiCalls = () => mockRequest.mock.calls.filter(([path]) => path !== '/events');
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockReplace = jest.fn<void, unknown[]>();
const mockPush = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
const mockRedirect = jest.fn<void, [unknown]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      replace: (...a: unknown[]) => mockReplace(...a),
      push: (...a: unknown[]) => mockPush(...a),
      back: () => mockBack(),
      canGoBack: () => true,
    },
    Redirect: ({ href }: { href: unknown }) => {
      mockRedirect(href);
      return null;
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    Tabs: Object.assign(() => null, { Screen: () => null }),
  };
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const baseMe: Me = {
  id: id(1),
  name: null,
  phone_last2: '10',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: [],
  active_role: null,
  status: 'pending_consent',
  push_quiet_hours: true,
  contact_warning_seen: false,
  consent: { required: true, reason: 'first_consent', notice_ids: [] },
  onboarding: {
    name_done: false,
    role_done: false,
    homeowner_done: null,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: '2026-10-01T00:00:00.000Z',
};

type AuthState = { kind: 'loading' } | { kind: 'signed_out' } | { kind: 'signed_in'; me: Me };
const mockAuth = {
  state: { kind: 'signed_out' } as AuthState,
  signIn: jest.fn((_t: string, _m: Me) => Promise.resolve()),
  forget: jest.fn(() => Promise.resolve()),
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => ({
  useAuth: () => mockAuth,
  NoContent: jest.requireActual<typeof ZodModule>('zod').z.undefined(),
}));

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

const apiError = (code: string, details: Record<string, unknown> = {}, status = 400) =>
  new ApiError(code as ApiError['code'], status, 'req-1', details);

function goOffline() {
  const netinfo = jest.requireMock<{ __emit: (s: object) => void }>(
    '@react-native-community/netinfo',
  );
  act(() => netinfo.__emit({ isConnected: false, isInternetReachable: false }));
}

const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};

let openURL: jest.SpyInstance;

beforeEach(() => {
  // A screen view queued in one case flushes 5 s later; without this it lands in a later case and
  // takes that case's queued response (CI runs 41482213693, 41485561345).
  resetAnalytics();
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockPush.mockReset();
  mockBack.mockReset();
  mockRedirect.mockReset();
  mockAuth.signIn.mockClear();
  mockAuth.forget.mockClear();
  mockAuth.setMe.mockClear();
  mockAuth.state = { kind: 'signed_out' };
  mockParams = {};
  signInFlow.reset();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});

afterEach(() => {
  resetAnalytics();
  jest.useRealTimers();
});

describe('sign-in flow helpers', () => {
  it('formats countdowns and dates as the sheet prints them', () => {
    expect(countdown(24)).toBe('0:24');
    expect(countdown(760)).toBe('12:40');
    expect(countdown(899)).toBe('14:59');
    expect(shortDate('2026-10-01T04:00:00.000Z')).toBe('Thu 1 Oct 2026');
    expect(shortDate('2026-10-17T00:00:00.000Z')).toBe('Sat 17 Oct 2026');
  });

  it('sends a person to the step they still owe (A-02 session check)', () => {
    expect(homeFor(baseMe)).toBe('/onboarding/consent');
    const consented = { ...baseMe, consent: { ...baseMe.consent, required: false } };
    expect(homeFor(consented)).toBe('/onboarding/name?resumed=1');
    const named = { ...consented, onboarding: { ...consented.onboarding, name_done: true } };
    expect(homeFor(named)).toBe('/onboarding/role');
    expect(homeFor({ ...named, onboarding: { ...named.onboarding, role_done: true } })).toBe(
      '/home',
    );
    expect(homeFor({ ...baseMe, status: 'suspended' })).toBe('/suspended');
  });
});

describe('A-02 Welcome', () => {
  it('Default: headline, line, two actions and the legal links', () => {
    show(<WelcomeScreen />);
    expect(screen.getByText('Find verified people\nfor your home.')).toBeTruthy();
    expect(screen.getByText(/See their real work and collect ideas for your home/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Get started' }));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(screen.getByRole('link', { name: 'Terms' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Privacy' })).toBeTruthy();
    expect(screen.getByTestId('welcome-photo')).toBeTruthy();
  });

  it('Browse without signing in opens Discover as a guest', () => {
    show(<WelcomeScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Browse without signing in' }));
    expect(signInFlow.get().browsing).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('Loading, session check: the wordmark only, no buttons', () => {
    mockAuth.state = { kind: 'loading' };
    show(<WelcomeScreen />);
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a signed-in person is sent on to the step they owe', () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    show(<WelcomeScreen />);
    expect(mockRedirect).toHaveBeenCalledWith('/onboarding/consent');
  });

  it('Photograph failed: the subtle ground, same words, both actions usable', () => {
    show(<WelcomeScreen />);
    fireEvent(screen.getByTestId('welcome-photo'), 'error');
    expect(screen.queryByTestId('welcome-photo')).toBeNull();
    expect(screen.getByText('Find verified people\nfor your home.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Browse without signing in' }));
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('Offline: the banner, and both buttons stay enabled', () => {
    show(<WelcomeScreen />);
    goOffline();
    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(screen.getByText('Browsing and signing in need a connection.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Get started' }));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });

  it('Deletion scheduled note: shown once, dismissible', () => {
    signInFlow.set({ deletionOn: '2026-10-17T00:00:00.000Z' });
    show(<WelcomeScreen />);
    expect(
      screen.getByText('Your account is scheduled for deletion on Sat 17 Oct 2026'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/scheduled for deletion/)).toBeNull();
    expect(signInFlow.get().deletionOn).toBeNull();
  });
});

describe('entry routing (tabs layout)', () => {
  it('signed out starts on Welcome until the guest chooses to browse', () => {
    show(<TabsLayout />);
    expect(mockRedirect).toHaveBeenCalledWith('/welcome');
    mockRedirect.mockReset();
    act(() => signInFlow.set({ browsing: true }));
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('the session check shows the wordmark only', () => {
    mockAuth.state = { kind: 'loading' };
    show(<TabsLayout />);
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('holds a signed-in person on the step they still owe', () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    show(<TabsLayout />);
    expect(mockRedirect).toHaveBeenCalledWith('/onboarding/consent');
  });
});

describe('A-03 Phone number', () => {
  it('Default: title, line, boxed field and the legal line; no caption below', () => {
    show(<PhoneScreen />);
    expect(screen.getByText('Enter your mobile number')).toBeTruthy();
    expect(screen.getByText("We'll send a 6-digit code by SMS to confirm it's you.")).toBeTruthy();
    expect(screen.getByText('Mobile number')).toBeTruthy();
    expect(screen.getByText(/By continuing you agree to Tatva's/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Terms of Use' })).toBeTruthy();
    expect(screen.queryByText(/never shows your number/)).toBeNull();
  });

  it('Invalid number: Send code stays enabled and validates on tap', async () => {
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '5876543210');
    await press('Send code');
    expect(
      screen.getByText('Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.'),
    ).toBeTruthy();
    expect(apiCalls()).toEqual([]);
  });

  it('groups 5 + 5 and a pasted +91 number keeps the 10 digits', () => {
    show(<PhoneScreen />);
    const field = screen.getByLabelText('Mobile number, India +91');
    fireEvent.changeText(field, '+91 98765 43210');
    expect(screen.getByDisplayValue('98765 43210')).toBeTruthy();
  });

  it('sends the code and keeps the number in memory, never in the route', async () => {
    mockRequest.mockResolvedValue({ resend_after_s: 30, expires_in_s: 300 });
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    await press('Send code');
    expect(mockRequest).toHaveBeenCalledWith('/auth/otp/request', {
      method: 'POST',
      body: { phone: '9876543210' },
      schema: expect.anything() as unknown,
    });
    expect(mockPush).toHaveBeenCalledWith('/sign-in/verify');
    expect(signInFlow.get().phone).toBe('9876543210');
  });

  it('Sending: the loading label', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    await press('Send code');
    expect(screen.getByText('Sending code')).toBeTruthy();
  });

  it('Send failed: a danger banner with Try again; the number is kept', async () => {
    mockRequest.mockRejectedValueOnce(apiError('SERVICE_UNAVAILABLE', {}, 503));
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    await press('Send code');
    expect(screen.getByText("We couldn't send the code just now")).toBeTruthy();
    expect(screen.getByText('Your number is fine. Try again in a minute.')).toBeTruthy();
    expect(screen.getByDisplayValue('98765 43210')).toBeTruthy();
    mockRequest.mockResolvedValueOnce({ resend_after_s: 30, expires_in_s: 300 });
    await act(async () => {
      fireEvent.press(screen.getByRole('link', { name: 'Try again' }));
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith('/sign-in/verify');
  });

  it('Rate limited: the warning banner and a counting button', async () => {
    mockRequest.mockRejectedValueOnce(apiError('RATE_LIMITED', { retry_after_s: 760 }, 429));
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    await press('Send code');
    expect(screen.getByText("You've asked for several codes")).toBeTruthy();
    expect(screen.getByText('You can request a new one in 12:40.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send code in 12:40' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Need help?' })).toBeTruthy();
  });

  it('Locked: the lock banner, the field disabled and the countdown', async () => {
    mockRequest.mockRejectedValueOnce(apiError('OTP_LOCKED', { retry_after_s: 899 }, 423));
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    await press('Send code');
    expect(screen.getByText('Too many wrong codes')).toBeTruthy();
    expect(
      screen.getByText(
        'For your security, this number is locked for 14:59. You can try again after that.',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Mobile number, India +91').props.editable).toBe(false);
    expect(screen.getByRole('button', { name: 'Send code in 14:59' })).toBeTruthy();
  });

  it('Offline: the primary is off with its reason; the number is kept', () => {
    show(<PhoneScreen />);
    fireEvent.changeText(screen.getByLabelText('Mobile number, India +91'), '9876543210');
    goOffline();
    expect(screen.getByText('Signing in needs a connection.')).toBeTruthy();
    expect(
      screen.getByText("You're offline. Connect to the internet to get your code."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send code' })).toBeDisabled();
  });

  it('Sent from a gated action: the context line names the action', () => {
    signInFlow.startGated('Sign in to message Kavya');
    show(<PhoneScreen />);
    expect(screen.getByText('Sign in to message Kavya')).toBeTruthy();
  });

  it('Session expired: the info banner above the title', () => {
    signInFlow.set({ sessionExpired: true });
    show(<PhoneScreen />);
    expect(screen.getByText('You were signed out')).toBeTruthy();
    expect(screen.getByText('Sign in again to go back to where you were.')).toBeTruthy();
  });

  it('Back from Change number: the previous number is prefilled', () => {
    signInFlow.set({ phone: '9876543210' });
    show(<PhoneScreen />);
    expect(screen.getByDisplayValue('98765 43210')).toBeTruthy();
  });
});

describe('A-04 Verify code', () => {
  const verified = {
    user: baseMe,
    is_new: true,
    next: 'consent',
    session: { token: 'x'.repeat(48), expires_at: '2026-11-01T00:00:00.000Z' },
  };
  const typeCode = async (value: string) => {
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('6-digit code'), value);
      await Promise.resolve();
    });
  };

  beforeEach(() => {
    signInFlow.set({ phone: '9876543210', resendAfterS: 24 });
  });

  it('without a number in memory it goes back to A-03', () => {
    signInFlow.reset();
    show(<VerifyScreen />);
    expect(mockRedirect).toHaveBeenCalledWith('/sign-in');
  });

  it('Default: masked number, Change number, the label and the resend countdown', () => {
    show(<VerifyScreen />);
    expect(screen.getByText('Enter the code')).toBeTruthy();
    expect(screen.getByText(/We sent a 6-digit code to your number ending 10\./)).toBeTruthy();
    expect(screen.queryByText(/98765/)).toBeNull();
    expect(screen.getByText('6-digit code')).toBeTruthy();
    expect(screen.getByText('Resend code in 0:24')).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Change number' }));
    expect(mockBack).toHaveBeenCalled();
  });

  it('Incomplete: Verify tapped early says to enter all 6 digits', async () => {
    show(<VerifyScreen />);
    await typeCode('4829');
    await press('Verify');
    expect(screen.getByText('Enter all 6 digits.')).toBeTruthy();
    expect(apiCalls()).toEqual([]);
  });

  it('Verifying, then Success: "Code accepted", "Signing you in", then the next screen', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mockRequest.mockReturnValue(new Promise((r) => (resolve = r)));
    show(<VerifyScreen />);
    await typeCode('482913');
    expect(screen.getByText('Checking your code')).toBeTruthy();
    expect(screen.getByText('Checking')).toBeTruthy();
    expect(mockRequest.mock.calls[0]?.[1]?.body).toMatchObject({
      phone: '9876543210',
      code: '482913',
    });
    await act(async () => {
      resolve(verified);
      await Promise.resolve();
    });
    expect(screen.getByText('Code accepted')).toBeTruthy();
    expect(screen.getByText('Signing you in')).toBeTruthy();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/onboarding/consent'));
    expect(mockAuth.signIn).toHaveBeenCalledWith(verified.session.token, baseMe);
    expect(signInFlow.get().phone).toBe('');
  });

  it('Wrong code: attempts left in words, cells cleared', async () => {
    mockRequest.mockRejectedValueOnce(apiError('OTP_INVALID', { attempts_left: 2 }, 401));
    show(<VerifyScreen />);
    await typeCode('482931');
    expect(
      screen.getByText(
        "That code doesn't match. You have 2 attempts left before this number is locked for 15 minutes.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('6-digit code').props.value).toBe('');
  });

  it('Expired: its own sentence and "Send a new code"', async () => {
    mockRequest.mockRejectedValueOnce(apiError('OTP_EXPIRED', {}, 401));
    show(<VerifyScreen />);
    await typeCode('482913');
    expect(
      screen.getByText('This code has expired. Codes last 5 minutes. Send a new one.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeTruthy();
  });

  it('Could not check: the digits stay and Verify tries again', async () => {
    mockRequest.mockRejectedValueOnce(apiError('UNEXPECTED_RESPONSE', {}, 500));
    show(<VerifyScreen />);
    await typeCode('482913');
    expect(
      screen.getByText("We couldn't check your code. Nothing was lost. Try again."),
    ).toBeTruthy();
    expect(screen.getByLabelText('6-digit code').props.value).toBe('482913');
  });

  it('Locked, countdown: the lock banner, cells off, Verify off with the time', async () => {
    mockRequest.mockRejectedValueOnce(apiError('OTP_LOCKED', { retry_after_s: 899 }, 423));
    show(<VerifyScreen />);
    await typeCode('482913');
    expect(screen.getByText('Too many wrong codes')).toBeTruthy();
    expect(screen.getByText(/this number is locked for 14:59/)).toBeTruthy();
    expect(screen.getByText('Locked for 14:59')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled();
    expect(screen.getByLabelText('6-digit code').props.editable).toBe(false);
  });

  it('the fifth wrong code locks the number for 15 minutes', async () => {
    mockRequest.mockRejectedValueOnce(apiError('OTP_INVALID', { attempts_left: 0 }, 401));
    show(<VerifyScreen />);
    await typeCode('111111');
    expect(screen.getByText('Locked for 15:00')).toBeTruthy();
  });

  it('Resend available, then New code sent with a fresh countdown', async () => {
    signInFlow.set({ resendAfterS: 0 });
    mockRequest.mockResolvedValueOnce({ resend_after_s: 30, expires_in_s: 300 });
    show(<VerifyScreen />);
    await press('Resend code');
    expect(mockRequest).toHaveBeenCalledWith('/auth/otp/request', {
      method: 'POST',
      body: { phone: '9876543210' },
      schema: expect.anything() as unknown,
    });
    expect(screen.getByText('New code sent. Resend code in 0:30')).toBeTruthy();
  });

  it('Resend rate limited: the warning banner; the last code can still be entered', async () => {
    signInFlow.set({ resendAfterS: 0 });
    mockRequest.mockRejectedValueOnce(apiError('RATE_LIMITED', { retry_after_s: 760 }, 429));
    show(<VerifyScreen />);
    await press('Resend code');
    expect(screen.getByText("You've asked for several codes")).toBeTruthy();
    expect(screen.getByText('You can request another in 12:40.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resend code' })).toBeNull();
    expect(screen.getByLabelText('6-digit code').props.editable).toBe(true);
  });

  it('Help row after 60 s', () => {
    jest.useFakeTimers();
    show(<VerifyScreen />);
    expect(screen.queryByText("Didn't get a code?")).toBeNull();
    act(() => jest.advanceTimersByTime(60_000));
    fireEvent.press(screen.getByRole('button', { name: "Didn't get a code?" }));
    expect(openURL).toHaveBeenCalledWith(expect.stringContaining('/help/sign-in'));
  });

  it('Offline, digits kept: Verify waits for a connection', async () => {
    show(<VerifyScreen />);
    goOffline();
    await typeCode('482913');
    expect(screen.getByText('Checking a code needs a connection.')).toBeTruthy();
    expect(
      screen.getByText(
        "You're offline. Your code works for up to 5 minutes; connect and tap Verify.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Connect to verify')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled();
    expect(apiCalls()).toEqual([]);
    expect(screen.getByLabelText('6-digit code').props.value).toBe('482913');
  });

  it('a network drop while checking reads as offline, digits kept', async () => {
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    show(<VerifyScreen />);
    await typeCode('482913');
    expect(screen.getByText(/You're offline. Your code works for up to 5 minutes/)).toBeTruthy();
  });
});

const notice = (kind: 'privacy' | 'terms', n: number, purposes: string[]) => ({
  id: id(n),
  kind,
  version: '1.0',
  language: 'en',
  body_url: `/legal/${kind}`,
  summary: {},
  purposes,
  material_change: false,
  is_placeholder: true,
  effective_at: '2026-10-01T04:00:00.000Z',
});
const NOTICES = [
  notice('privacy', 11, ['account', 'profile', 'messaging']),
  notice('terms', 12, ['terms_acceptance']),
];

describe('A-18 Consent and privacy notice', () => {
  const consented = {
    ...baseMe,
    status: 'active' as const,
    consent: { required: false, reason: null, notice_ids: [] },
  };
  beforeEach(() => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
  });
  const serve = () =>
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/legal/notices/current') return Promise.resolve({ data: NOTICES });
      if (path === '/me/consents' && (opts?.body as { action: string }).action === 'given')
        return Promise.resolve({ consents: [], me: consented, next: 'name' });
      if (path === '/me/consents') return Promise.resolve(undefined);
      return Promise.reject(new Error(`unexpected ${path}`));
    });

  it('Default, rows collapsed: step, title, line, seven rows, links, version', async () => {
    serve();
    show(<ConsentScreen />);
    expect(await screen.findByRole('button', { name: 'What we collect' })).toBeTruthy();
    expect(screen.queryByText('Draft pending legal review')).toBeNull();
    expect(screen.getByLabelText('Step 1 of 3')).toBeTruthy();
    expect(screen.getByText('Before we begin: how Tatva uses your information')).toBeTruthy();
    expect(screen.getByText(/Please read what we collect and why/)).toBeTruthy();
    const rows = [
      'What we collect',
      'Why we collect it',
      'Who can see it',
      'Where it is processed',
      'How long we keep it',
      'How to withdraw or delete',
      'Grievance officer',
    ];
    for (const r of rows) {
      expect(screen.getByRole('button', { name: r }).props.accessibilityState).toMatchObject({
        expanded: false,
      });
    }
    expect(screen.getByRole('link', { name: 'Read the full privacy notice' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Read the Terms of Use' })).toBeTruthy();
    expect(screen.getByText('Notice version 1.0 (draft), Thu 1 Oct 2026')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /I have read and agree/ })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('Rows open in place with the plain summary while counsel text is a placeholder (D5)', async () => {
    serve();
    show(<ConsentScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'What we collect' }));
    expect(screen.getByText(/Your name, mobile number, the area you choose/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Where it is processed' }));
    expect(screen.getByText(/Your name, mobile number/)).toBeTruthy();
    expect(screen.getByText("On Tatva's servers in Singapore.")).toBeTruthy();
    expect(screen.getAllByText('Summary. The full notice is being finalised.')).toHaveLength(2);
    expect(screen.queryByText(/\[Counsel text/)).toBeNull();
  });

  it('Checkbox not ticked: Agree stays enabled and says why', async () => {
    serve();
    show(<ConsentScreen />);
    await screen.findByRole('button', { name: 'What we collect' });
    await press('Agree and continue');
    expect(screen.getByText('Tick the box to agree to the Terms of Use.')).toBeTruthy();
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('agrees with the purposes each notice lists, then goes to A-05', async () => {
    serve();
    show(<ConsentScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: /I have read and agree/ }));
    await press('Agree and continue');
    const call = mockRequest.mock.calls.find(([p]) => p === '/me/consents');
    expect(call?.[1]?.body).toEqual({
      action: 'given',
      consents: [
        { notice_id: id(11), purposes: ['account', 'profile', 'messaging'] },
        { notice_id: id(12), purposes: ['terms_acceptance'] },
      ],
    });
    expect(mockAuth.setMe).toHaveBeenCalledWith(consented);
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/name');
  });

  it('Saving: the loading label and Not now locked', async () => {
    mockRequest.mockImplementation((path) =>
      path === '/legal/notices/current'
        ? Promise.resolve({ data: NOTICES })
        : new Promise(() => undefined),
    );
    show(<ConsentScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: /I have read and agree/ }));
    await press('Agree and continue');
    expect(screen.getByText('Saving')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();
  });

  it('Save failed: the tick is kept and the button is live again', async () => {
    mockRequest.mockImplementation((path) =>
      path === '/legal/notices/current'
        ? Promise.resolve({ data: NOTICES })
        : Promise.reject(apiError('UNEXPECTED_RESPONSE', {}, 500)),
    );
    show(<ConsentScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: /I have read and agree/ }));
    await press('Agree and continue');
    expect(
      screen.getByText("We couldn't save your agreement. Nothing has been stored yet. Try again."),
    ).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /I have read and agree/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeEnabled();
  });

  it('Not now: the dialog; Go back stays, Leave declines and returns to Welcome', async () => {
    serve();
    show(<ConsentScreen />);
    await screen.findByRole('button', { name: 'What we collect' });
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByText('Leave without an account?')).toBeTruthy();
    expect(
      screen.getByText(
        "Tatva can't create your account without this agreement. You can come back any time.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByText('Leave without an account?')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await press('Leave');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/welcome'));
    expect(mockRequest.mock.calls.find(([p]) => p === '/me/consents')?.[1]?.body).toEqual({
      action: 'declined',
    });
    expect(mockAuth.forget).toHaveBeenCalled();
  });

  it('Loading skeleton: the footer is off with its reason', () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<ConsentScreen />);
    expect(screen.getByLabelText('Loading the privacy notice')).toBeTruthy();
    expect(screen.getByText('Loading the notice')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled();
  });

  it('Notice failed to load: ErrorState with Try again, and Not now', async () => {
    mockRequest.mockRejectedValueOnce(apiError('UNEXPECTED_RESPONSE', {}, 500));
    show(<ConsentScreen />);
    expect(await screen.findByText("We couldn't load the privacy notice")).toBeTruthy();
    expect(screen.getByText("You can't continue without reading it. Try again.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
    serve();
    await press('Try again');
    expect(await screen.findByRole('button', { name: 'What we collect' })).toBeTruthy();
  });

  it('Notice updated while reading (409): the info banner and a cleared checkbox', async () => {
    let posted = false;
    mockRequest.mockImplementation((path) => {
      if (path === '/legal/notices/current') return Promise.resolve({ data: NOTICES });
      posted = true;
      return Promise.reject(apiError('NOTICE_NOT_CURRENT', {}, 409));
    });
    show(<ConsentScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: /I have read and agree/ }));
    await press('Agree and continue');
    expect(posted).toBe(true);
    expect(await screen.findByText('The privacy notice was updated a moment ago')).toBeTruthy();
    expect(screen.getByText('Please read the new version to continue.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /I have read and agree/ })).not.toBeChecked();
  });

  it('Offline: the loaded notice stays readable; Agree is off with its reason', async () => {
    serve();
    show(<ConsentScreen />);
    await screen.findByRole('button', { name: 'What we collect' });
    goOffline();
    expect(screen.getByText('The notice you loaded stays readable.')).toBeTruthy();
    expect(screen.getByText("You're offline. Connect to read and accept the notice.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeDisabled();
  });

  it('Re-consent, new version: no step indicator, "What changed" open first', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...consented, consent: { required: true, reason: 'material_change', notice_ids: [] } },
    };
    serve();
    show(<ConsentScreen />);
    expect(await screen.findByText("We've updated our privacy notice")).toBeTruthy();
    expect(screen.queryByLabelText('Step 1 of 3')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'What changed' }).props.accessibilityState,
    ).toMatchObject({ expanded: true });
    expect(screen.getByText(/We updated the notice/)).toBeTruthy();
  });
});

describe('A-05 Your name', () => {
  const named = { ...baseMe, name: 'Ananya Mehra' };
  beforeEach(() => {
    mockAuth.state = { kind: 'signed_in', me: { ...baseMe, status: 'active' } };
  });

  it('Default: Step 2 of 3, no back arrow, the line and one field', () => {
    show(<NameScreen />);
    expect(screen.getByLabelText('Step 2 of 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(
      screen.getByText(
        'Professionals and homeowners see this name in messages. Please use your real name.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Letters and spaces only.')).toBeNull();
    expect(screen.queryByText('Pick up where you left off.')).toBeNull();
  });

  it('Validation error: neutral wording, validated on tap', async () => {
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'A');
    await press('Continue');
    expect(screen.getByText('Enter your name using 2 to 60 characters.')).toBeTruthy();
    expect(apiCalls()).toEqual([]);
  });

  it('Long name, counter: shown only past 50 characters, "n of 60"', () => {
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'A'.repeat(50));
    expect(screen.queryByText('50 of 60')).toBeNull();
    const long = 'Venkata Subramanian Lakshminarayanan Krishnamurthy Iyer';
    fireEvent.changeText(screen.getByLabelText('Your name'), long);
    expect(screen.getByText(`${long.length} of 60`)).toBeTruthy();
  });

  it('Filled: trims spaces, saves and goes to A-06', async () => {
    mockRequest.mockResolvedValue(named);
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), '  Ananya   Mehra ');
    await press('Continue');
    expect(mockRequest).toHaveBeenCalledWith('/me', {
      method: 'PATCH',
      body: { name: 'Ananya Mehra' },
      schema: expect.anything() as unknown,
    });
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/role');
  });

  it('Saving: the field is read-only', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'Ananya Mehra');
    await press('Continue');
    expect(screen.getByText('Saving')).toBeTruthy();
    expect(screen.getByLabelText('Your name').props.editable).toBe(false);
  });

  it('Save failed: text kept, button live again', async () => {
    mockRequest.mockRejectedValue(apiError('UNEXPECTED_RESPONSE', {}, 500));
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'Ananya Mehra');
    await press('Continue');
    expect(screen.getByText("We couldn't save your name. Try again.")).toBeTruthy();
    expect(screen.getByDisplayValue('Ananya Mehra')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('Offline: typed text kept, Continue off with its reason', () => {
    show(<NameScreen />);
    fireEvent.changeText(screen.getByLabelText('Your name'), 'Ananya Mehra');
    goOffline();
    expect(screen.getByText('Saving your name needs a connection.')).toBeTruthy();
    expect(screen.getByText("You're offline. Connect to continue.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getByDisplayValue('Ananya Mehra')).toBeTruthy();
  });

  it('Resumed: one quiet caption above the title', () => {
    mockParams = { resumed: '1' };
    show(<NameScreen />);
    expect(screen.getByText('Pick up where you left off.')).toBeTruthy();
  });
});

describe('A-06 Choose role', () => {
  const roleResult = (role: 'homeowner' | 'professional') => ({
    user: { ...baseMe, roles: [role], active_role: role },
    session: { token: 'y'.repeat(48), expires_at: '2026-11-01T00:00:00.000Z' },
  });
  beforeEach(() => {
    mockAuth.state = { kind: 'signed_in', me: { ...baseMe, name: 'Ananya Mehra' } };
  });

  it('Nothing selected: Step 3 of 3, back arrow, two panels, the note; nothing pre-selected', () => {
    show(<RoleScreen />);
    expect(screen.getByLabelText('Step 3 of 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(
      radios.map((r) => (r.props as { accessibilityLabel: string }).accessibilityLabel),
    ).toEqual([
      "I'm planning work on my home. Find verified professionals, see their work and message them.",
      "I'm a home professional. Build a verified profile with your portfolio and receive enquiries from homeowners.",
    ]);
    radios.forEach((r) => expect(r).not.toBeChecked());
    expect(screen.getByText('You can add the other role later from Account.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('Back goes to A-05', () => {
    show(<RoleScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/name');
  });

  it('Nothing selected, error: validated on tap', async () => {
    show(<RoleScreen />);
    await press('Continue');
    expect(screen.getByText('Choose one to continue.')).toBeTruthy();
    expect(apiCalls()).toEqual([]);
  });

  it('Homeowner selected: the bronze edge and check; saves and goes home', async () => {
    mockRequest.mockResolvedValue(roleResult('homeowner'));
    show(<RoleScreen />);
    fireEvent.press(screen.getAllByRole('radio')[0]!);
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
    expect(screen.getByTestId('role-selected-edge')).toBeTruthy();
    await press('Continue');
    expect(mockRequest).toHaveBeenCalledWith('/me/roles', {
      method: 'PATCH',
      body: { add: 'homeowner' },
      schema: expect.anything() as unknown,
    });
    expect(mockReplace).toHaveBeenCalledWith('/home?welcome=1');
  });

  it('Professional selected moves the selection and continues to P-01', async () => {
    mockRequest.mockResolvedValue(roleResult('professional'));
    show(<RoleScreen />);
    fireEvent.press(screen.getAllByRole('radio')[0]!);
    fireEvent.press(screen.getAllByRole('radio')[1]!);
    expect(screen.getAllByRole('radio')[0]).not.toBeChecked();
    expect(screen.getAllByRole('radio')[1]).toBeChecked();
    await press('Continue');
    expect(mockReplace).toHaveBeenCalledWith('/onboarding/pro');
  });

  it('Saving: both panels lock at the current selection', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<RoleScreen />);
    fireEvent.press(screen.getAllByRole('radio')[0]!);
    await press('Continue');
    expect(screen.getByText('Saving')).toBeTruthy();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
  });

  it('Save failed: selection kept; "already held" counts as success', async () => {
    mockRequest.mockRejectedValueOnce(apiError('UNEXPECTED_RESPONSE', {}, 500));
    show(<RoleScreen />);
    fireEvent.press(screen.getAllByRole('radio')[0]!);
    await press('Continue');
    expect(screen.getByText("We couldn't save your choice. Try again.")).toBeTruthy();
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
    mockRequest
      .mockRejectedValueOnce(apiError('ROLE_ALREADY_HELD', {}, 409))
      .mockResolvedValueOnce({ ...baseMe, roles: ['homeowner'], active_role: 'homeowner' });
    await press('Continue');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home?welcome=1'));
  });

  it('Offline: selection kept, Continue off with its reason', () => {
    show(<RoleScreen />);
    fireEvent.press(screen.getAllByRole('radio')[0]!);
    goOffline();
    expect(screen.getByText('Your choice is kept.')).toBeTruthy();
    expect(screen.getByText('Connect to continue.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getAllByRole('radio')[0]).toBeChecked();
  });

  it('Photographs failed: the labels still carry the meaning', () => {
    show(<RoleScreen />);
    expect(screen.getAllByTestId('role-photo')).toHaveLength(2);
    fireEvent(screen.getAllByTestId('role-photo')[0]!, 'error');
    expect(screen.queryAllByTestId('role-photo')).toHaveLength(0);
    expect(screen.getByText("I'm planning work on my home")).toBeTruthy();
    expect(screen.getByText("I'm a home professional")).toBeTruthy();
  });
});
