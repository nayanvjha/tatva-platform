import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PrivacyScreen from '@/app/account/privacy';
import SuspendedScreen from '@/app/suspended';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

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
jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
    back: jest.fn(),
    push: jest.fn(),
  },
}));

const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me },
  signIn: jest.fn(() => Promise.resolve()),
  forget: jest.fn(() => Promise.resolve()),
  signOut: jest.fn(() => Promise.resolve()),
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const baseMe: Me = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Asha',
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
    homeowner_done: false,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: '2026-10-01T00:00:00.000Z',
};
const suspendedMe: Me = {
  ...baseMe,
  status: 'suspended',
  suspension: { reason_code: 'spam', since: '2026-10-01T00:00:00.000Z' },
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

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
});

describe('A-17 account on hold', () => {
  it('names the reason in plain words and offers deletion and sign-out', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedMe };
    mockRequest.mockResolvedValue(suspendedMe);
    show(<SuspendedScreen />);
    expect(screen.getByText(/because of reports of spam from other members/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    await waitFor(() => expect(mockAuth.setMe).toHaveBeenCalledWith(suspendedMe));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('returns a reinstated person to their home', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedMe };
    mockRequest.mockResolvedValue(baseMe);
    show(<SuspendedScreen />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
  });
});

describe('A-18 view mode: privacy and consent', () => {
  const history = {
    data: [],
    next_cursor: null,
    current: [
      {
        notice: {
          id: '00000000-0000-4000-8000-0000000000aa',
          kind: 'privacy',
          version: '0.0-placeholder',
          effective_at: '2026-10-01T00:00:00.000Z',
        },
        purposes: ['account', 'analytics'],
        essential_purposes: ['account'],
        given_at: '2026-10-01T00:00:00.000Z',
      },
    ],
  };

  it('withdrawing an essential purpose warns, then continues to A-20', async () => {
    mockAuth.state = { kind: 'signed_in', me: baseMe };
    mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
      if (path === '/me/consents' && opts?.method === 'POST')
        return Promise.resolve({ consents: [], me: baseMe, next: 'delete_account' });
      return Promise.resolve(history);
    });
    show(<PrivacyScreen />);
    fireEvent.press(await screen.findByRole('checkbox', { name: 'Running your account' }));
    fireEvent.press(screen.getByRole('button', { name: 'Withdraw selected' }));
    expect(screen.getByText('This ends your account')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Withdraw' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/account/delete'));
    const post = mockRequest.mock.calls.find(([p, o]) => p === '/me/consents' && o?.method);
    expect(post?.[1]?.body).toEqual({
      action: 'withdrawn',
      consents: [{ notice_id: history.current[0]!.notice.id, purposes: ['account'] }],
    });
  });
});
