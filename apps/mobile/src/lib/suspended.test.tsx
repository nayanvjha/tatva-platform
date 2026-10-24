import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import SuspendedScreen from '@/app/suspended';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { baseMe, emitConnection, proMe, show } from '@/lib/testing/fixtures';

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
    canGoBack: () => false,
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

// 3 Oct 2026 06:30 UTC is Sat 3 Oct in India.
const hold = { reason_code: 'spam', since: '2026-10-03T06:30:00.000Z' };
const suspendedPro: Me = { ...proMe, status: 'suspended', suspension: hold };
const suspendedHomeowner: Me = { ...baseMe, status: 'suspended', suspension: hold };

beforeEach(() => {
  mockRequest.mockReset();
  mockReplace.mockReset();
  mockPush.mockReset();
  mockAuth.signOut.mockClear();
});

describe('A-17 suspended account', () => {
  it('professional: the pill, the reason with its start date, what is paused and the sections', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedPro };
    mockRequest.mockResolvedValue(suspendedPro);
    show(<SuspendedScreen />);
    expect(screen.getByText('Suspended')).toBeTruthy();
    expect(screen.getByText('Your account is on hold')).toBeTruthy();
    expect(
      screen.getByText(
        'Our team has paused your account because of reports of spam from other members. This started on Sat 3 Oct 2026.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('While it is on hold')).toBeTruthy();
    expect(screen.getByText('Your public profile is hidden.')).toBeTruthy();
    expect(screen.getByText('You cannot send messages or enquiries.')).toBeTruthy();
    expect(screen.getByText('What you can still do')).toBeTruthy();
    expect(screen.getByText('Think this is a mistake?')).toBeTruthy();
    expect(screen.getByText('Contact Tatva support and mention the date above.')).toBeTruthy();
    expect(screen.getByText(/Placeholder: support contact/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    expect(mockPush).toHaveBeenCalledWith('/account/delete');
    // Messages stay readable (MVP-D-080): the read-only M-01.
    fireEvent.press(screen.getByRole('button', { name: 'Read your messages' }));
    expect(mockPush).toHaveBeenCalledWith('/messages/on-hold');
    await waitFor(() => expect(mockAuth.setMe).toHaveBeenCalledWith(suspendedPro));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('homeowner: no hidden-profile line', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedHomeowner };
    mockRequest.mockResolvedValue(suspendedHomeowner);
    show(<SuspendedScreen />);
    expect(screen.queryByText('Your public profile is hidden.')).toBeNull();
    await waitFor(() => expect(mockAuth.setMe).toHaveBeenCalled());
  });

  it('a missing or unknown category reads "a review by our team"', async () => {
    const odd = { ...suspendedHomeowner, suspension: { ...hold, reason_code: 'other' } };
    mockAuth.state = { kind: 'signed_in', me: odd };
    mockRequest.mockResolvedValue(odd);
    show(<SuspendedScreen />);
    expect(screen.getByText(/because of a review by our team\. This started on/)).toBeTruthy();
    await waitFor(() => expect(mockAuth.setMe).toHaveBeenCalled());
  });

  it('loading the reason: the title at once and a text skeleton', () => {
    mockAuth.state = { kind: 'signed_in', me: { ...suspendedHomeowner, suspension: null } };
    mockRequest.mockReturnValue(new Promise(() => undefined));
    show(<SuspendedScreen />);
    expect(screen.getByText('Your account is on hold')).toBeTruthy();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });

  it('details failed: the sheet copy and a tertiary Try again that reloads', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...suspendedHomeowner, suspension: null } };
    mockRequest.mockRejectedValueOnce(new ApiError('INTERNAL' as never, 500, 'r'));
    show(<SuspendedScreen />);
    expect(
      await screen.findByText(
        "We couldn't load the details of this hold. Your account is still on hold.",
      ),
    ).toBeTruthy();
    mockRequest.mockResolvedValue(suspendedHomeowner);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await Promise.resolve();
    });
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it('offline keeps the cached text and turns delete off with "You are offline"', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedPro };
    mockRequest.mockRejectedValue(new NetworkError('r', false));
    show(<SuspendedScreen />);
    act(() => emitConnection(false, false));
    expect(screen.getByText(/because of reports of spam/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    expect(screen.getByText('You are offline')).toBeTruthy();
    await waitFor(() => expect(mockRequest).toHaveBeenCalled());
  });

  it('a deletion also scheduled shows the warning banner above the sections', async () => {
    const both: Me = {
      ...suspendedPro,
      status: 'deletion_pending',
      deletion: {
        request_id: '00000000-0000-4000-8000-000000000002',
        status: 'pending',
        requested_at: '2026-10-03T06:30:00.000Z',
        execute_after: '2026-10-16T18:30:00.000Z',
      },
    };
    mockAuth.state = { kind: 'signed_in', me: both };
    mockRequest.mockResolvedValue(both);
    show(<SuspendedScreen />);
    expect(screen.getByText('Deletion scheduled')).toBeTruthy();
    expect(screen.getByText('Your account will be deleted on Sat 17 Oct 2026.')).toBeTruthy();
    await waitFor(() => expect(mockAuth.setMe).toHaveBeenCalled());
  });

  it('log out asks first in a dialog', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedPro };
    mockRequest.mockResolvedValue(suspendedPro);
    show(<SuspendedScreen />);
    fireEvent.press(screen.getAllByRole('button', { name: 'Log out' })[0]!);
    expect(screen.getByText('Log out of Tatva?')).toBeTruthy();
    expect(
      screen.getByText('Your account stays on hold. You can sign in again at any time.'),
    ).toBeTruthy();
    expect(mockAuth.signOut).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Log out' }).at(-1)!);
      await Promise.resolve();
    });
    expect(mockAuth.signOut).toHaveBeenCalled();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
  });

  it('reinstated: back to the role home with one toast', async () => {
    mockAuth.state = { kind: 'signed_in', me: suspendedPro };
    mockRequest.mockResolvedValue(proMe);
    show(<SuspendedScreen />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
    expect(await screen.findByText('Your account is active again.')).toBeTruthy();
  });
});
