import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import DeleteAccountScreen from '@/app/account/delete';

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

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <DeleteAccountScreen />
      </ToastProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
});

it('explains the consequences, sends a step-up code, then schedules deletion', async () => {
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  mockRequest.mockImplementation((path: string, opts?: { method?: string }) => {
    if (path === '/me/deletion-preview')
      return Promise.resolve({
        grace_days: 14,
        execute_after_if_requested_now: '2026-10-15T00:00:00.000Z',
        open_conversations: 0,
        upcoming_consultations: 0,
        requested_consultations: 0,
        is_professional: false,
        published_projects: 0,
        has_verified_email: false,
      });
    if (path === '/auth/otp/request')
      return Promise.resolve({ resend_after_s: 30, expires_in_s: 300 });
    if (path === '/me/deletion-request' && opts?.method === 'POST')
      return Promise.resolve({
        request_id: '00000000-0000-4000-8000-000000000002',
        status: 'pending',
        requested_at: '2026-10-01T06:00:00.000Z',
        execute_after: '2026-10-15T06:00:00.000Z',
      });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  show();
  expect(await screen.findByText(/erased 14 days from today/)).toBeTruthy();

  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Continue to delete' }));
    await Promise.resolve();
  });
  expect(mockRequest).toHaveBeenCalledWith(
    '/auth/otp/request',
    expect.objectContaining({ body: { purpose: 'step_up', step_up_action: 'deletion_request' } }),
  );
  expect(await screen.findByText(/number ending 42/)).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText(/code/i), '123456');
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    await Promise.resolve();
  });
  expect(await screen.findByText(/deleted on 15 October 2026/)).toBeTruthy();
  const call = mockRequest.mock.calls.find(
    ([p, o]) => p === '/me/deletion-request' && o?.method === 'POST',
  );
  expect(call?.[1]).toMatchObject({ body: { otp_code: '123456' } });
  expect(call?.[1]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
});

it('during grace offers Restore, which stores the rotated session', async () => {
  mockAuth.state = {
    kind: 'signed_in',
    me: {
      ...baseMe,
      status: 'deletion_pending',
      deletion: {
        request_id: '00000000-0000-4000-8000-000000000002',
        status: 'pending',
        requested_at: '2026-10-01T06:00:00.000Z',
        execute_after: '2026-10-15T06:00:00.000Z',
      },
    },
  };
  const restored = {
    user: baseMe,
    session: { token: 't'.repeat(43), expires_at: '2026-12-01T00:00:00.000Z' },
  };
  mockRequest.mockResolvedValue(restored);
  show();
  expect(screen.getByText(/deleted on 15 October 2026/)).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Restore my account' }));
    await Promise.resolve();
  });
  expect(mockRequest).toHaveBeenCalledWith(
    '/me/deletion-request',
    expect.objectContaining({ method: 'DELETE' }),
  );
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
  expect(mockAuth.signIn).toHaveBeenCalledWith(restored.session.token, baseMe);
});
