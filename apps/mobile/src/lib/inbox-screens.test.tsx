import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ConversationSummary, Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import OnHoldInbox from '@/app/messages/on-hold';
import MessagesTab from '@/app/(tabs)/messages';
import { EnquiryBlock } from '@/components/messaging/EnquiryBlock';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { refreshBadge, resetInbox, useUnreadBadge } from '@/lib/inbox';

/**
 * M-01 Inbox, the tab badge and the P-10 enquiry block (phase 4.7, frames file "M-01" and
 * "P-10"). The app is never run on the laptop: these screen tests are the proof until the
 * TestFlight walk.
 */

type RequestOpts = { method?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockNavigate = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      navigate: (...a: unknown[]) => mockNavigate(...a),
      replace: jest.fn(),
      back: () => mockBack(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOMEOWNER = {
  id: id(1),
  name: 'Priya Malhotra',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
} as unknown as Me;
const PRO = { ...HOMEOWNER, id: id(2), roles: ['professional'], active_role: 'professional' } as Me;
const mockAuth = { state: { kind: 'signed_in', me: HOMEOWNER } as { kind: string; me?: Me } };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const H = 3_600_000;

function row(n: number, over: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: id(100 + n),
    status: 'active',
    origin: 'enquiry',
    counterpart: {
      kind: 'professional',
      professional_id: id(200 + n),
      slug: `pro-${n}`,
      display_name: `Pro ${n}`,
      cover: null,
      is_former_member: false,
      available: true,
    },
    category: null,
    locality: null,
    last_message: {
      snippet: `Message ${n}`,
      kind: 'text',
      sender_is_me: false,
      created_at: ago(n * H),
    },
    last_message_at: ago(n * H),
    unread_count: 0,
    can_send: true,
    read_only_reason: null,
    has_open_consultation: false,
    created_at: ago(n * H),
    enquiry_at: ago(n * H),
    ...over,
  };
}
const enquiry = (n: number, hours: number, over: Partial<ConversationSummary> = {}) =>
  row(n, {
    status: 'new',
    counterpart: { kind: 'homeowner', name: `Homeowner ${n}`, is_former_member: false },
    unread_count: 1,
    enquiry_at: ago(hours * H),
    ...over,
  });

const page = (
  data: ConversationSummary[],
  meta: { unread?: number; newTotal?: number | null; next?: string | null } = {},
) => ({
  data,
  next_cursor: meta.next ?? null,
  meta: {
    unread_conversations: meta.unread ?? data.filter((r) => r.unread_count > 0).length,
    new_total: meta.newTotal ?? null,
  },
});

type Answer = (q: URLSearchParams) => unknown;
let onList: Answer;
let onPro: () => unknown;

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockNavigate.mockReset();
  mockBack.mockReset();
  mockParams = {};
  mockAuth.state = { kind: 'signed_in', me: HOMEOWNER };
  resetInbox();
  onList = () => page([]);
  onPro = () => ({ verification_status: 'verified' });
  mockRequest.mockImplementation((path) => {
    if (path.startsWith('/conversations?')) {
      const v = onList(new URLSearchParams(path.split('?')[1]));
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    if (path === '/professionals/me') {
      const v = onPro();
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const netinfo = () =>
  jest.requireMock<{ __emit: (s: object) => void }>('@react-native-community/netinfo');
afterEach(() => {
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
function BadgeProbe() {
  return <Text testID="badge">{String(useUnreadBadge())}</Text>;
}
const show = (ui: React.ReactElement = <MessagesTab />) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        {ui}
        <BadgeProbe />
      </ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
    await Promise.resolve();
  });
  await flush();
};
const badge = () => screen.getByTestId('badge').props.children as string;
const lists = () => mockRequest.mock.calls.filter(([p]) => p.startsWith('/conversations?'));

describe('M-01 homeowner', () => {
  it('default: a ruled list, latest first, unread counted on the tab badge', async () => {
    onList = () => page([row(1, { unread_count: 2 }), row(2), row(3, { status: 'declined' })]);
    show();
    await flush();
    expect(screen.getByText('Messages')).toBeTruthy();
    expect(screen.getByText('Message 1')).toBeTruthy();
    expect(screen.getByText('Declined')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'All' })).toBeNull();
    expect(badge()).toBe('1');
    const q = new URLSearchParams(lists()[0]![0].split('?')[1]);
    expect(q.get('filter')).toBe('all');
    expect(q.get('limit')).toBe('20');
  });

  it('rows sit on the ivory page ground and a long name wraps to two lines (A11Y-22)', async () => {
    const long = 'Ananya Sethi Venkataraman Subramaniam of the Sethi Design Studio';
    onList = () =>
      page([row(1, { counterpart: { ...row(1).counterpart, display_name: long } as never })]);
    show();
    await flush();
    expect(screen.getByText(long).props.numberOfLines).toBe(2);
    const style = [screen.getByRole('button', { name: new RegExp(`^${long}`) }).props.style]
      .flat(Infinity)
      .filter(Boolean) as { backgroundColor?: string; minHeight?: number }[];
    // The row's own style resolved (padding and height), with no ground of its own.
    expect(style.some((s) => 'minHeight' in s)).toBe(true);
    expect(style.some((s) => s.backgroundColor !== undefined)).toBe(false);
  });

  it('first run: "No messages yet" with Discover professionals', async () => {
    show();
    await flush();
    expect(screen.getByText('No messages yet')).toBeTruthy();
    expect(
      screen.getByText('Find a professional and message them from their profile.'),
    ).toBeTruthy();
    await press('Discover professionals');
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('loading: six row skeletons under one label', () => {
    onList = () => new Promise(() => undefined);
    show();
    expect(screen.getAllByLabelText('Loading')).toHaveLength(6);
  });

  it('opening a row reads it at once, drops the badge, and passes from=M-01', async () => {
    onList = () => page([row(1, { unread_count: 2 })]);
    show();
    await flush();
    expect(badge()).toBe('1');
    await press(/^Pro 1/);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/messages/[id]',
      params: { id: id(101), from: 'M-01' },
    });
    expect(badge()).toBe('0');
  });

  it('error with nothing cached: the region error and Try again', async () => {
    onList = () => Promise.reject(new ApiError('INTERNAL' as never, 503, 'req-1', {}));
    show();
    await flush();
    expect(screen.getByText("We couldn't load your messages")).toBeTruthy();
    expect(screen.queryByText('Code: TVA-MSG-503')).toBeNull();
    onList = () => page([row(1)]);
    await press('Try again');
    expect(screen.getByText('Message 1')).toBeTruthy();
  });

  it('offline with nothing cached: "You\'re offline"', async () => {
    onList = () => Promise.reject(new NetworkError('r', false));
    show();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(
      screen.getByText("Your messages will appear here when you're back online."),
    ).toBeTruthy();
  });

  it('refresh failed: the cached rows stay under the banner', async () => {
    onList = () => page([row(1)]);
    const first = show();
    await flush();
    first.unmount();
    onList = () => Promise.reject(new ApiError('INTERNAL' as never, 503, 'req-1', {}));
    show();
    await flush();
    expect(screen.getByText("We couldn't refresh your messages")).toBeTruthy();
    expect(screen.getByText('Showing what we last loaded.')).toBeTruthy();
    expect(screen.getByText('Message 1')).toBeTruthy();
  });

  it('offline with a cache: the rows and "Last updated {time}"', async () => {
    onList = () => page([row(1)]);
    const first = show();
    await flush();
    first.unmount();
    onList = () => Promise.reject(new NetworkError('r', false));
    show();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getByText('Message 1')).toBeTruthy();
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(screen.queryByText("We couldn't refresh your messages")).toBeNull();
  });

  it('the cache belongs to one member: another account never sees it', async () => {
    onList = () => page([row(1)]);
    const first = show();
    await flush();
    first.unmount();
    mockAuth.state = { kind: 'signed_in', me: { ...HOMEOWNER, id: id(9) } };
    onList = () => Promise.reject(new NetworkError('r', false));
    show();
    await flush();
    expect(screen.queryByText('Message 1')).toBeNull();
  });

  it('Load more ends each page and appends the next', async () => {
    onList = (q) =>
      q.get('cursor') === 'c2'
        ? page([row(1), row(21)])
        : page(
            Array.from({ length: 20 }, (_, i) => row(i + 1)),
            { next: 'c2' },
          );
    show();
    await flush();
    expect(screen.queryByText('Message 21')).toBeNull();
    await press('Load more');
    expect(screen.getByText('Message 21')).toBeTruthy();
    expect(screen.getAllByText('Message 1')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });
});

describe('M-01 professional', () => {
  beforeEach(() => {
    mockAuth.state = { kind: 'signed_in', me: PRO };
  });

  it('All: two chips, the Enquiry tag and the context line', async () => {
    onList = () =>
      page(
        [
          enquiry(1, 1, {
            category: { id: id(5), slug: 'interior-designer', name: 'Interior Designer' },
            locality: { id: id(6), slug: 'sector-56', name: 'Sector 56' },
          }),
          enquiry(2, 2, { locality: { id: id(6), slug: 'sector-45', name: 'Sector 45' } }),
          row(3, {
            counterpart: { kind: 'homeowner', name: 'Arjun Mehta', is_former_member: false },
          }),
        ],
        { newTotal: 3 },
      );
    show();
    await flush();
    expect(screen.getByRole('radio', { name: 'All', checked: true })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'New enquiries 3' })).toBeTruthy();
    expect(screen.getAllByText('Enquiry')).toHaveLength(2);
    expect(screen.getByText('Interior Designer, Sector 56')).toBeTruthy();
    expect(screen.getByText('Sector 45')).toBeTruthy();
    expect(screen.queryByText('Verified')).toBeNull();
  });

  it('New enquiries: asks the new filter and shows "Waiting {age}"', async () => {
    onList = (q) =>
      q.get('filter') === 'new'
        ? page([enquiry(1, 5), enquiry(2, 2)], { newTotal: 2 })
        : page([enquiry(2, 2), enquiry(1, 5)], { newTotal: 2 });
    show();
    await flush();
    await press('New enquiries 2', 'radio');
    expect(lists().at(-1)![0]).toContain('filter=new');
    expect(screen.getByText('Waiting 5 h')).toBeTruthy();
    expect(screen.getByText('Waiting 2 h')).toBeTruthy();
  });

  it('opens on New enquiries when P-10 asks for it', async () => {
    mockParams = { filter: 'new' };
    onList = () => page([]);
    show();
    await flush();
    expect(lists()[0]![0]).toContain('filter=new');
    expect(screen.getByText("No new enquiries. You're up to date.")).toBeTruthy();
    await press('Show all');
    expect(lists().at(-1)![0]).toContain('filter=all');
  });

  it('empty, verified: "Improve your portfolio"', async () => {
    show();
    await flush();
    expect(screen.getByText('No conversations yet')).toBeTruthy();
    expect(screen.getByText('Enquiries from homeowners appear here.')).toBeTruthy();
    await press('Improve your portfolio');
    expect(mockNavigate).toHaveBeenCalledWith('/portfolio');
  });

  it('empty, not verified: "Check verification"', async () => {
    onPro = () => ({ verification_status: 'pending' });
    show();
    await flush();
    expect(screen.getByText("Homeowners can message you once you're verified.")).toBeTruthy();
    await press('Check verification');
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
  });

  it('error with nothing cached carries the code', async () => {
    onList = () => Promise.reject(new ApiError('INTERNAL' as never, 503, 'req-1', {}));
    show();
    await flush();
    expect(screen.getByText('We could not load your messages')).toBeTruthy();
    expect(screen.getByText('Code: TVA-MSG-503')).toBeTruthy();
  });

  it('refresh failed: "Couldn\'t refresh." with the time and Retry', async () => {
    onList = () => page([enquiry(1, 1)], { newTotal: 1 });
    const first = show();
    await flush();
    first.unmount();
    onList = () => Promise.reject(new ApiError('INTERNAL' as never, 503, 'req-1', {}));
    show();
    await flush();
    expect(screen.getByText("Couldn't refresh.")).toBeTruthy();
    expect(
      screen.getByText(/^Showing what we last loaded at \d{1,2}:\d{2} (am|pm)\.$/),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('M-01 on hold (from A-17)', () => {
  it('reads the inbox with the on-hold notice and a back arrow', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...HOMEOWNER, status: 'suspended' } };
    onList = () => page([row(1)]);
    show(<OnHoldInbox />);
    await flush();
    expect(screen.getByText('Your account is on hold')).toBeTruthy();
    expect(screen.getByText("You can read messages but can't reply.")).toBeTruthy();
    expect(screen.getByText('Message 1')).toBeTruthy();
  });
});

describe('the tab badge', () => {
  it('reads unread conversations with the smallest page and keeps the count on failure', async () => {
    onList = () => page([], { unread: 12 });
    show(<></>);
    await act(async () => {
      await refreshBadge();
    });
    expect(lists()[0]![0]).toContain('limit=1');
    expect(badge()).toBe('12');
    onList = () => Promise.reject(new NetworkError('r', false));
    await act(async () => {
      await refreshBadge();
    });
    expect(badge()).toBe('12');
  });
});

describe('P-10 New enquiries block', () => {
  const rows = [enquiry(1, 5), enquiry(2, 2), enquiry(3, 1)];

  it('the count, the oldest, two rows that open M-02, and Reply to New enquiries', async () => {
    show(<EnquiryBlock rows={rows} total={3} offline={false} />);
    expect(screen.getByText('New enquiries')).toBeTruthy();
    expect(screen.getByText('3 waiting for your reply')).toBeTruthy();
    expect(screen.getByText('Oldest: 5 h')).toBeTruthy();
    expect(screen.getByText('Waiting 5 h')).toBeTruthy();
    expect(screen.getByText('Waiting 2 h')).toBeTruthy();
    expect(screen.queryByText('Waiting 1 h')).toBeNull();
    expect(screen.queryByText('Enquiry')).toBeNull();
    await press(/^Homeowner 1/);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/messages/[id]',
      params: { id: id(101), from: 'P-10' },
    });
    await press('Reply');
    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/messages',
      params: { filter: 'new' },
    });
  });

  it('offline: Reply waits with its caption, rows stay readable', () => {
    show(<EnquiryBlock rows={rows} total={3} offline />);
    expect(screen.getByRole('button', { name: /^Reply/ })).toBeDisabled();
    expect(screen.getByText('Connect to the internet to continue.')).toBeTruthy();
    expect(screen.getByText('Waiting 5 h')).toBeTruthy();
  });
});
