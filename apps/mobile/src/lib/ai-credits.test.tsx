import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type {
  AppFeatures,
  CreditBalance,
  CreditLedgerEntry,
  FeatureFlagId,
  Me,
} from '@tatva/contracts';
import type * as Zod from 'zod';
import { AiCredits } from '@/components/ai/AiCredits';
import { AiHub } from '@/components/ai/AiHub';
import type * as ApiModule from '@/lib/api';
import { NetworkError } from '@/lib/api';
import { baseMe, emitConnection, show } from '@/lib/testing/fixtures';
import { resetFeatures } from './features';

// Design parity P2.7 (screens 042-043): the Tatva AI credits ledger, a read over `GET /me/credits`
// and `GET /me/credits/ledger`, with the offline copy. Tests live outside src/app (expo-router).

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});

const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  },
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    name: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    write(s: string) {
      mockFiles.set(this.name, s);
    }
    text() {
      return Promise.resolve(mockFiles.get(this.name) ?? '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  },
}));

const RUN = '00000000-0000-4000-8000-0000000003aa';
const balance: CreditBalance = {
  balance: 12,
  held: 2,
  available: 10,
  enabled: true,
  prices: { room_redesign: 2 },
};
let currentBalance: CreditBalance = balance;
const entry = (n: number, over: Partial<CreditLedgerEntry>): CreditLedgerEntry => ({
  id: `00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`,
  kind: 'grant',
  amount: 14,
  balance_after: 14,
  capability: null,
  ai_run_id: null,
  reason: null,
  created_at: '2026-12-14T06:00:00.000Z',
  ...over,
});
const CHARGE = entry(1, {
  kind: 'charge',
  amount: -2,
  balance_after: 12,
  capability: 'room_redesign',
  ai_run_id: RUN,
  created_at: '2026-12-14T08:00:00.000Z',
});
const GRANT = entry(2, {});

const features = (on: FeatureFlagId[]): AppFeatures => ({
  flags: Object.fromEntries(on.map((id) => [id, { state: 'on', missing: [] }])),
});

type Routes = Record<string, () => Promise<unknown>>;
function serve(routes: Routes = {}, on: FeatureFlagId[] = ['ai', 'credits']) {
  mockRequest.mockImplementation((path: string, opts?: Opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(routes).find((k) => key.startsWith(k));
    if (hit) return routes[hit]!();
    if (path === '/app/features') return Promise.resolve(features(on));
    if (path === '/me/credits') return Promise.resolve(currentBalance);
    if (path.startsWith('/me/credits/ledger'))
      return Promise.resolve({ data: [CHARGE, GRANT], next_cursor: null });
    if (path === '/ai/status')
      return Promise.resolve({
        enabled: true,
        paused: false,
        consent: {
          required: false,
          given_at: '2026-09-29T06:00:00.000Z',
          notice_id: '00000000-0000-4000-8000-0000000000a1',
          notice_version: '1',
        },
        active_run_id: null,
        capabilities: {},
        data_processing_regions: [],
      });
    return new Promise(() => undefined);
  });
}

const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockFiles.clear();
  currentBalance = balance;
  resetFeatures();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  emitConnection(true, true);
});

describe('AiCredits (042)', () => {
  it('shows the balance, what runs hold, what is ready, and the real entries', async () => {
    serve();
    show(<AiCredits />);
    await screen.findByText('Entries');
    const summary = within(screen.getByTestId('credits-summary'));
    expect(summary.getByText('Balance')).toBeTruthy();
    expect(summary.getByText('12')).toBeTruthy();
    expect(summary.getByText('Held by runs going now')).toBeTruthy();
    expect(summary.getByText('2')).toBeTruthy();
    expect(summary.getByText('Ready to use')).toBeTruthy();
    expect(summary.getByText('10')).toBeTruthy();
    expect(screen.getByText('Used, Redesign')).toBeTruthy();
    expect(screen.getByText('Used 2')).toBeTruthy();
    expect(screen.getByText('Added by Tatva support')).toBeTruthy();
    expect(screen.getByText('Added 14')).toBeTruthy();
    expect(screen.getByText('Payments are not set up yet.')).toBeTruthy();
    // No price in rupees and no way to buy.
    expect(screen.queryByText(/₹|Rs|rupee|buy|top up|top-up/i)).toBeNull();
  });

  it("a run's entry opens that run in My Tatva AI designs", async () => {
    serve();
    show(<AiCredits />);
    await screen.findByText('Used, Redesign');
    fireEvent.press(screen.getByText('Used, Redesign'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/ai/history', params: { focus: RUN } });
  });

  it('Refresh reads both routes again', async () => {
    serve();
    show(<AiCredits />);
    await screen.findByText('Entries');
    const before = mockRequest.mock.calls.filter(([p]) => p === '/me/credits').length;
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    });
    await flush();
    expect(mockRequest.mock.calls.filter(([p]) => p === '/me/credits').length).toBe(before + 1);
  });

  it('says so when credits are off, without inventing a balance', async () => {
    currentBalance = { balance: 0, held: 0, available: 0, enabled: false, prices: {} };
    serve({ 'GET /me/credits/ledger': () => Promise.resolve({ data: [], next_cursor: null }) });
    show(<AiCredits />);
    expect(await screen.findByText('Tatva AI does not use credits at the moment.')).toBeTruthy();
    expect(screen.getByText('Nothing yet.')).toBeTruthy();
  });
});

describe('AiCredits offline (043)', () => {
  it('offline shows the last cached list with the time read, and Refresh is off', async () => {
    serve();
    const first = show(<AiCredits />);
    await screen.findByText('Used, Redesign');
    first.unmount();

    serve({
      'GET /me/credits': () => Promise.reject(new NetworkError('r', false)),
    });
    show(<AiCredits />);
    expect(await screen.findByText("Couldn't refresh.")).toBeTruthy();
    act(() => emitConnection(false, false));
    expect(screen.getByText("You're offline.")).toBeTruthy();
    expect(screen.getByText(/^Showing what was last read, at /)).toBeTruthy();
    expect(screen.getByText('Used, Redesign')).toBeTruthy();
    expect(within(screen.getByTestId('credits-summary')).getByText('10')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    expect(screen.getByText("You're offline. Try again when connected")).toBeTruthy();
  });

  it('no copy and no answer: the error with Try again', async () => {
    serve({ 'GET /me/credits': () => Promise.reject(new NetworkError('r', false)) });
    show(<AiCredits />);
    expect(await screen.findByText("We couldn't load your Tatva AI credits")).toBeTruthy();
  });
});

describe('AiHub credits entry', () => {
  it('shows "Tatva AI credits" only while features.credits is on', async () => {
    serve({}, ['ai', 'credits']);
    const on = show(<AiHub />);
    fireEvent.press(await screen.findByText('Tatva AI credits'));
    expect(mockPush).toHaveBeenCalledWith('/ai/credits');
    on.unmount();

    resetFeatures();
    serve({}, ['ai']);
    show(<AiHub />);
    await flush();
    expect(screen.queryByText('Tatva AI credits')).toBeNull();
  });
});
