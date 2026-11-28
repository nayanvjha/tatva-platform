import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PrivacyScreen from '@/app/account/privacy';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import type * as RN from 'react-native';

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

let mockFlags = { ai: false };
jest.mock('@/lib/boards', () => ({ useAppFlags: () => mockFlags }));
// The AIConsentSheet review has its own tests (ai-screens); here it only needs to open.
jest.mock('@/components/ai/AiProcessingReview', () => ({
  AiProcessingReview: () => {
    const { Text: MockText } = jest.requireActual<typeof RN>('react-native');
    return <MockText>Tatva AI review open</MockText>;
  },
}));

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
const show = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockFlags = { ai: false };
  mockAuth.state = { kind: 'signed_in', me: baseMe };
});

describe('Privacy and consent: the ruled page', () => {
  const notice = (n: string, kind: string, version = '1.0') => ({
    id: `00000000-0000-4000-8000-0000000000${n}`,
    kind,
    version,
    effective_at: '2026-10-01T00:00:00.000Z',
  });
  const PRIV = notice('aa', 'privacy');
  const TERMS = notice('ab', 'terms');
  const AI = notice('ac', 'ai_processing');
  const held = (
    n: ReturnType<typeof notice>,
    purposes: string[],
    essential: string[],
    at: string,
  ) => ({
    notice: n,
    purposes,
    essential_purposes: essential,
    given_at: at,
  });
  const history = (over: { current?: unknown[]; data?: unknown[] } = {}) => ({
    data: over.data ?? [],
    next_cursor: null,
    current: over.current ?? [
      held(PRIV, ['account', 'analytics'], ['account'], '2026-10-01T00:00:00.000Z'),
      held(TERMS, ['terms_acceptance'], ['terms_acceptance'], '2026-10-01T00:00:00.000Z'),
    ],
  });
  function serve(h: unknown, next: string | null = 'delete_account') {
    mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
      if (path === '/me/consents' && opts?.method === 'POST')
        return Promise.resolve({ consents: [], me: baseMe, next });
      if (path === '/me/consents') return Promise.resolve(h);
      return Promise.reject(new Error(`unexpected ${path}`));
    });
  }

  it('default: what you agreed to with versions and dates, then the grievance officer', async () => {
    serve(history());
    show(<PrivacyScreen />);
    expect(await screen.findByText('What you agreed to')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Privacy notice, Version 1.0, accepted Thu 1 Oct 2026' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Terms, Version 1.0, accepted Thu 1 Oct 2026' }),
    ).toBeTruthy();
    expect(screen.getByText('Questions or complaints')).toBeTruthy();
    // No site URL in tests: the website row is drawn but off, like the Account website rows.
    expect(
      screen.getByRole('button', { name: 'Grievance officer, opens the Tatva website' }),
    ).toBeDisabled();
    // AI processing is a choice only while features.ai is on; no checkbox form any more.
    expect(screen.queryByText('Choices you can change')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('features.ai on: Tatva AI processing On with its date, opening the review', async () => {
    mockFlags = { ai: true };
    serve(
      history({
        current: [
          held(PRIV, ['account'], ['account'], '2026-10-01T00:00:00.000Z'),
          held(AI, ['ai_processing'], [], '2026-10-03T06:00:00.000Z'),
        ],
      }),
    );
    show(<PrivacyScreen />);
    expect(await screen.findByText('Choices you can change')).toBeTruthy();
    expect(
      screen.getByText(
        'You can withdraw consent here at any time. It takes one step, the same as giving it.',
      ),
    ).toBeTruthy();
    // EC-008 (EC-X-01): where AI photos may be processed.
    expect(
      screen.getByText('Photos you use with Design with Tatva AI may be processed outside India.'),
    ).toBeTruthy();
    // The AI notice is a choice, not a row under "What you agreed to".
    expect(screen.getAllByRole('button', { name: /accepted/ })).toHaveLength(1);
    fireEvent.press(
      screen.getByRole('button', {
        name: 'Tatva AI processing, Used for Design with Tatva AI. Agreed Sat 3 Oct 2026, On',
      }),
    );
    expect(screen.getByText('Tatva AI review open')).toBeTruthy();
  });

  it('features.ai on, withdrawn: Off with the withdrawal date', async () => {
    mockFlags = { ai: true };
    serve(
      history({
        current: [held(PRIV, ['account'], ['account'], '2026-10-01T00:00:00.000Z')],
        data: [
          {
            id: '00000000-0000-4000-8000-0000000000d1',
            notice: AI,
            purposes: ['ai_processing'],
            action: 'withdrawn',
            channel: 'app',
            created_at: '2026-10-05T06:00:00.000Z',
          },
        ],
      }),
    );
    show(<PrivacyScreen />);
    expect(
      await screen.findByRole('button', {
        name: 'Tatva AI processing, Withdrawn Mon 5 Oct 2026, Off',
      }),
    ).toBeTruthy();
  });

  it('A-18 view mode: the pinned Withdraw consent, the dialog, then A-20', async () => {
    serve(history());
    show(<PrivacyScreen />);
    fireEvent.press(await screen.findByRole('button', { name: /^Privacy notice, / }));
    expect(screen.getByText('Version 1.0. You accepted this on Thu 1 Oct 2026.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read the full privacy notice' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Withdraw consent' }));
    expect(screen.getByText('Withdraw your consent?')).toBeTruthy();
    expect(
      screen.getByText(
        "Tatva can't run your account without this consent. Your account and details will be deleted after 14 days.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep my consent' })).toBeTruthy();
    // Nothing is written until the member continues.
    expect(mockRequest.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue to delete account' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/account/delete?from=withdraw'));
    const post = mockRequest.mock.calls.find(([p, o]) => p === '/me/consents' && o?.method);
    expect(post?.[1]?.body).toEqual({
      action: 'withdrawn',
      consents: [{ notice_id: PRIV.id, purposes: ['account', 'analytics'] }],
    });
    expect(post?.[1]?.idempotencyKey).toEqual(expect.any(String));
  });

  it('professional consequence names the public profile first', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: {
        ...baseMe,
        roles: ['homeowner', 'professional'],
        professional: {
          id: '00000000-0000-4000-8000-0000000000b1',
          slug: 'khanna-design-studio',
          verification_status: 'verified',
        },
      },
    };
    serve(history());
    show(<PrivacyScreen />);
    fireEvent.press(await screen.findByRole('button', { name: /^Terms, / }));
    fireEvent.press(screen.getByRole('button', { name: 'Withdraw consent' }));
    expect(
      screen.getByText(
        "Tatva can't run your account without this consent. Your public profile and portfolio will be removed from Tatva and your account will be deleted after 14 days.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Keep my consent' }));
    expect(screen.queryByText('Withdraw your consent?')).toBeNull();
  });
});
