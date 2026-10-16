import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { Share } from 'react-native';
import DeleteAccountScreen from '@/app/account/delete';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { baseMe, emitConnection, preview, proMe, show } from '@/lib/testing/fixtures';

// Tests live outside src/app so expo-router never treats them as routes.
type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
    back: () => {
      mockBack();
    },
    push: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
}));

const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me },
  signIn: jest.fn(() => Promise.resolve()),
  forget: jest.fn(() => Promise.resolve()),
  signOut: jest.fn(() => Promise.resolve()),
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const scheduled = {
  request_id: '00000000-0000-4000-8000-000000000002',
  status: 'pending',
  requested_at: '2026-10-04T06:00:00.000Z',
  execute_after: '2026-10-17T18:30:00.000Z',
};

function serve(over: Partial<Record<string, () => Promise<unknown>>> = {}, p = preview()) {
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (over[key]) return over[key]();
    if (key === 'GET /me/deletion-preview') return Promise.resolve(p);
    if (key === 'POST /auth/otp/request')
      return Promise.resolve({ resend_after_s: 24, expires_in_s: 300 });
    if (key === 'POST /me/deletion-request') return Promise.resolve(scheduled);
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}

const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  new ApiError(code as never, status, 'req', details);

async function toStep2() {
  fireEvent.press(await screen.findByRole('checkbox', { name: 'I understand' }));
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Continue to delete' }));
    await Promise.resolve();
  });
  await screen.findByText('Enter the code to confirm');
}

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockParams = {};
  mockAuth.state = { kind: 'signed_in', me: baseMe };
});

describe('A-20 step 1', () => {
  it('shows step 1 of 2, the dated consequences, the counsel placeholder and nothing ticked', async () => {
    serve();
    show(<DeleteAccountScreen />);
    expect(screen.getByLabelText('Step 1 of 2')).toBeTruthy();
    expect(screen.getByText('What happens when you delete your account')).toBeTruthy();
    expect(
      await screen.findByText('Your account and details will be erased on Sun 18 Oct 2026.'),
    ).toBeTruthy();
    expect(
      screen.getByText(/shown as from "Former member". You have 3 conversations./),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'For 14 days you can stop the deletion by contacting Tatva support. After that it cannot be undone.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Counsel copy placeholder').length).toBe(2);
    expect(
      screen.getByText('Some records are kept only for as long as the law requires.'),
    ).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'I understand' })).toHaveProperty(
      'props.accessibilityState.checked',
      false,
    );
    expect(screen.getByRole('button', { name: 'Continue to delete' })).toBeDisabled();
    expect(screen.getByText('Tick "I understand" to continue.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep my account' })).toBeEnabled();
    // No self-restore anywhere (MVP-D-119).
    expect(screen.queryByText(/Restore my account/)).toBeNull();
    expect(screen.queryByText(/Sign in .* to restore/)).toBeNull();
  });

  it('counts load as a skeleton inside the sentence', () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<DeleteAccountScreen />);
    expect(screen.getByText('Your account and details will be erased on')).toBeTruthy();
    expect(screen.getAllByLabelText('Loading').length).toBeGreaterThan(0);
  });

  it('adds the dual-role line for a homeowner who is also a professional', async () => {
    serve();
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...proMe, active_role: 'homeowner' },
    };
    show(<DeleteAccountScreen />);
    expect(
      await screen.findByText(
        'Your professional profile and portfolio will be hidden now and removed on the same date.',
      ),
    ).toBeTruthy();
  });

  it('lists the professional consequences, omitting zero counts', async () => {
    serve({}, preview({ is_professional: true, open_conversations: 7, published_projects: 0 }));
    mockAuth.state = { kind: 'signed_in', me: proMe };
    show(<DeleteAccountScreen />);
    expect(
      await screen.findByText(
        "Your public profile is hidden from today. Homeowners can't find you or send new enquiries.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Your 7 conversations stay with the homeowners/)).toBeTruthy();
    expect(screen.queryByText(/portfolio project/)).toBeNull();
    expect(
      screen.getByText(
        'The deletion runs on Sun 18 Oct 2026, 14 days from today. After that it cannot be undone.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Changed your mind before then? Contact support and we'll restore your account.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('This deletes your whole account, including your homeowner side.'),
    ).toBeTruthy();
    expect(screen.getByText(/What Tatva must keep and why/)).toBeTruthy();
  });

  it('shows the withdraw-consent reason when arriving from A-18', async () => {
    serve();
    mockParams = { from: 'withdraw' };
    show(<DeleteAccountScreen />);
    expect(await screen.findByText('You chose to withdraw consent.')).toBeTruthy();
  });

  it('sends the code with "Sending code", then moves to step 2', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    serve({ 'POST /auth/otp/request': () => new Promise((r) => (resolve = r)) });
    show(<DeleteAccountScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: 'I understand' }));
    fireEvent.press(screen.getByRole('button', { name: 'Continue to delete' }));
    expect(await screen.findByText('Sending code')).toBeTruthy();
    await act(async () => {
      resolve({ resend_after_s: 24, expires_in_s: 300 });
      await Promise.resolve();
    });
    expect(await screen.findByLabelText('Step 2 of 2')).toBeTruthy();
    expect(
      screen.getByText("We've sent a 6-digit code to your mobile number ending 42."),
    ).toBeTruthy();
    expect(screen.getByText('Send a new code in 0:24')).toBeTruthy();
  });

  it('offline: continue is off with "Connect to continue."', async () => {
    serve();
    show(<DeleteAccountScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: 'I understand' }));
    act(() => emitConnection(false, false));
    expect(screen.getByRole('button', { name: 'Continue to delete' })).toBeDisabled();
    expect(screen.getByText('Connect to continue.')).toBeTruthy();
  });

  it('too many requests (429): the warning banner with the server time', async () => {
    jest.useFakeTimers({ now: new Date('2026-10-04T12:00:00.000Z') });
    try {
      serve({
        'POST /auth/otp/request': () =>
          Promise.reject(apiError('RATE_LIMITED', 429, { retry_after_s: 600 })),
      });
      show(<DeleteAccountScreen />);
      fireEvent.press(await screen.findByRole('checkbox', { name: 'I understand' }));
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Continue to delete' }));
        await Promise.resolve();
      });
      // 12:10 UTC is 5:40 pm in India.
      expect(
        await screen.findByText(
          "You've tried this several times. You can try again after 5:40 pm.",
        ),
      ).toBeTruthy();
      expect(screen.getByText('Or contact Tatva support.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Continue to delete' })).toBeDisabled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('"Keep my account" leaves the flow', async () => {
    serve();
    show(<DeleteAccountScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Keep my account' }));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe('A-20 step 2', () => {
  it('asks once more in a dialog, confirms, then shows the scheduled view', async () => {
    serve();
    show(<DeleteAccountScreen />);
    await toStep2();
    const del = screen.getByRole('button', { name: 'Delete my account' });
    expect(del).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    expect(screen.getByText('Delete your account?')).toBeTruthy();
    expect(screen.getByText('This starts a 14-day countdown.')).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith('/me/deletion-request', expect.anything());
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Your account will be deleted on')).toBeTruthy();
    expect(screen.getByText('Sun 18 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText(
        "You're now signed out on all devices. To keep your account, contact Tatva support before that date.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Placeholder: support contact')).toBeTruthy();
    const call = mockRequest.mock.calls.find(([p]) => p === '/me/deletion-request');
    expect(call?.[1]).toMatchObject({ method: 'POST', body: { otp_code: '482913' } });
    expect(call?.[1]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);

    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    fireEvent.press(screen.getByRole('button', { name: 'Copy the date' }));
    expect(share).toHaveBeenCalledWith({ message: 'Sun 18 Oct 2026' });

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Done' }));
      await Promise.resolve();
    });
    expect(mockAuth.forget).toHaveBeenCalled();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
  });

  it('while deleting: "Deleting", "Confirming", both buttons locked', async () => {
    serve({ 'POST /me/deletion-request': () => new Promise(() => undefined) });
    show(<DeleteAccountScreen />);
    await toStep2();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Deleting')).toBeTruthy();
    expect(screen.getByText('Confirming')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep my account' })).toBeDisabled();
  });

  it.each([
    [
      'wrong code',
      apiError('OTP_INVALID', 400, { attempts_left: 2 }),
      "That code doesn't match. You have 2 attempts left.",
    ],
    ['expired code', apiError('OTP_EXPIRED', 400), 'This code has expired. Request a new one.'],
    [
      'locked',
      apiError('OTP_LOCKED', 429, { retry_after_s: 899 }),
      'Too many tries. You can try again in 14:59.',
    ],
    [
      'request failed',
      apiError('INTERNAL', 500),
      "We couldn't submit your request. Your account hasn't changed. Try again.",
    ],
  ])('%s', async (_name, err, text) => {
    serve({ 'POST /me/deletion-request': () => Promise.reject(err) });
    show(<DeleteAccountScreen />);
    await toStep2();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
      await Promise.resolve();
    });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('a request already pending (409) shows the scheduled view with the existing date', async () => {
    serve({
      'POST /me/deletion-request': () =>
        Promise.reject(
          apiError('DELETION_ALREADY_PENDING', 409, {
            execute_after: '2026-10-17T18:30:00.000Z',
          }),
        ),
    });
    show(<DeleteAccountScreen />);
    await toStep2();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Sun 18 Oct 2026')).toBeTruthy();
  });

  it('offline keeps the digits and turns the delete button off with the reason', async () => {
    serve();
    show(<DeleteAccountScreen />);
    await toStep2();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    act(() => emitConnection(false, false));
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    expect(screen.getByText('Connect to continue.')).toBeTruthy();
  });

  it('back returns to step 1', async () => {
    serve();
    show(<DeleteAccountScreen />);
    await toStep2();
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('What happens when you delete your account')).toBeTruthy();
  });

  it('the professional scheduled view says the profile is hidden', async () => {
    serve({}, preview({ is_professional: true }));
    mockAuth.state = { kind: 'signed_in', me: proMe };
    show(<DeleteAccountScreen />);
    await toStep2();
    expect(
      screen.getByText("We've sent a 6-digit code to your mobile number ending 21."),
    ).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482913');
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
      await Promise.resolve();
    });
    expect(
      await screen.findByText(/^Your profile is hidden now\. You're now signed out/),
    ).toBeTruthy();
  });
});

describe('A-20 already pending (signing in during the grace period)', () => {
  it('shows the scheduled state and support only, never a restore control', () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: {
        ...baseMe,
        status: 'deletion_pending',
        deletion: { ...scheduled, execute_after: '2026-10-17T18:30:00.000Z' },
      },
    };
    show(<DeleteAccountScreen />);
    expect(screen.getByText('This account is scheduled for deletion')).toBeTruthy();
    expect(
      screen.getByText(
        "It will be deleted on Sun 18 Oct 2026. To keep your account, contact Tatva support before that date and we'll restore it.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Restore/ })).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});
