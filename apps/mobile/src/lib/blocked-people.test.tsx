import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { BlockedUser } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import BlockedPeopleScreen from '@/app/account/blocked';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { onSafetyChange } from '@/lib/safety';

/**
 * A-09 Blocked people (P10 phase 5.7; tatva-account section `blocked`; SAFETY-004): every frame,
 * default, empty, loading, load failed, unblock dialog, unblocking, unblocked, unblock failed,
 * offline and a long list. The app is never run on the laptop: these tests are the proof until
 * the TestFlight walk.
 */

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() },
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = (n: number, name: string, pro = true): BlockedUser => ({
  user_id: id(n),
  display_name: name,
  is_professional: pro,
  avatar: null,
  blocked_at: '2026-10-20T10:00:00.000Z',
});
const PEOPLE = [person(1, 'Rohit Yadav'), person(2, 'Sunita', false), person(3, 'Arjun Kapoor')];

let onList: (path: string) => unknown;
let onDelete: (path: string) => unknown;
beforeEach(() => {
  mockRequest.mockReset();
  onList = () => ({ data: PEOPLE, next_cursor: null });
  onDelete = () => undefined;
  mockRequest.mockImplementation((path, opts) => {
    const answer = (v: unknown) => (v instanceof Promise ? v : Promise.resolve(v));
    if (opts?.method === 'DELETE') return answer(onDelete(path));
    if (path.startsWith('/blocks')) return answer(onList(path));
    if (path.startsWith('/conversations?'))
      return Promise.resolve({
        data: [],
        next_cursor: null,
        meta: { unread_conversations: 0, new_total: null },
      });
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
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <BlockedPeopleScreen />
      </ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (name: string) => {
  await act(async () => {
    // The dialog's "Unblock" renders after the rows, whose visible text is also "Unblock".
    fireEvent.press(screen.getAllByRole('button', { name }).at(-1)!);
    await Promise.resolve();
  });
  await flush();
};

describe('A-09 Blocked people (P10)', () => {
  it("lists the member's own blocks with the intro line", async () => {
    show();
    await flush();
    expect(screen.getByText('Blocked people')).toBeTruthy();
    expect(screen.getByText("People you block can't message you. They aren't told.")).toBeTruthy();
    for (const name of ['Rohit Yadav', 'Sunita', 'Arjun Kapoor'])
      expect(screen.getByRole('button', { name: `Unblock ${name}` })).toBeTruthy();
    expect(screen.getByText('Homeowner')).toBeTruthy();
  });

  it('shows the loading skeleton until the list arrives', () => {
    onList = () => new Promise(() => undefined);
    show();
    expect(screen.getByLabelText('Loading blocked people')).toBeTruthy();
  });

  it('says when nobody is blocked', async () => {
    onList = () => ({ data: [], next_cursor: null });
    show();
    await flush();
    expect(screen.getByText("You haven't blocked anyone.")).toBeTruthy();
    expect(
      screen.getByText('You can block someone from a conversation or their profile.'),
    ).toBeTruthy();
  });

  it('offers Try again when the list fails to load', async () => {
    onList = () => Promise.reject(new ApiError('INTERNAL' as never, 500, 'r'));
    show();
    await flush();
    expect(screen.getByText("We couldn't load your blocked list")).toBeTruthy();
    expect(screen.getByText('Nothing has changed. Try again.')).toBeTruthy();
    onList = () => ({ data: PEOPLE, next_cursor: null });
    await press('Try again');
    expect(screen.getByText('Rohit Yadav')).toBeTruthy();
  });

  it('unblocks after the confirm: the row leaves, Unblocked, and other screens refresh', async () => {
    const changed = jest.fn();
    const stop = onSafetyChange(changed);
    show();
    await flush();
    await press('Unblock Rohit Yadav');
    expect(screen.getByText('Unblock Rohit Yadav?')).toBeTruthy();
    expect(
      screen.getByText("You'll be able to message each other again. They won't be told."),
    ).toBeTruthy();
    await press('Unblock');
    expect(mockRequest).toHaveBeenCalledWith(
      `/blocks/${id(1)}`,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(screen.queryByText('Rohit Yadav')).toBeNull();
    expect(screen.getByText('Unblocked')).toBeTruthy();
    expect(changed).toHaveBeenCalled();
    stop();
  });

  it('keeps the row and says so when the unblock fails', async () => {
    onDelete = () => Promise.reject(new NetworkError('r', false));
    show();
    await flush();
    await press('Unblock Sunita');
    await press('Unblock');
    expect(screen.getByText("Couldn't unblock. Try again.")).toBeTruthy();
    expect(screen.getByText('Sunita')).toBeTruthy();
  });

  it('turns Unblock off while offline with the reason', async () => {
    show();
    await flush();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getAllByText('Connect to make changes.').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: 'Unblock Rohit Yadav' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it('pages a long list with Show more', async () => {
    onList = (path) =>
      path.includes('cursor=')
        ? { data: [person(9, 'Neha Jain')], next_cursor: null }
        : { data: PEOPLE, next_cursor: 'next.page' };
    show();
    await flush();
    await press('Show more');
    expect(screen.getByText('Neha Jain')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});
