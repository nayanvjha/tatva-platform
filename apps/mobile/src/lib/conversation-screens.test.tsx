import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ConversationDetail, Me, Message } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { AppState, Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ConversationRoute from '@/app/messages/[id]';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from '@/lib/boards';
import { resetInbox } from '@/lib/inbox';
import { mergeMessages } from '@/lib/thread';

/**
 * M-02 Conversation and the call link (phase 4.8, frames file "M-02", "Decline sheet", "Call
 * link"): every in-scope state for both roles, optimistic send and retry with the same id, the
 * read marker, the poll, decline and call links on both sides. The app is never run on the
 * laptop: these screen tests are the proof until the TestFlight walk.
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

const mockTrack = jest.fn<void, unknown[]>();
jest.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => mockTrack(...a) }));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('https://meet.google.com/qzt-hbnm-vkd')),
}));

const mockPush = jest.fn<void, unknown[]>();
const mockNavigate = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      navigate: (...a: unknown[]) => mockNavigate(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {}, document: {} },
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

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CID = id(500);
const HOMEOWNER = { id: id(1), roles: ['homeowner'], active_role: 'homeowner' } as unknown as Me;
const PRO = { id: id(2), roles: ['professional'], active_role: 'professional' } as unknown as Me;
const mockAuth = { state: { kind: 'signed_in', me: HOMEOWNER } as { kind: string; me?: Me } };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  new ApiError(code as never, status, 'req-1', details);

const NOW = Date.now();
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const PRO_CP = {
  kind: 'professional' as const,
  professional_id: id(10),
  slug: 'ananya-sethi',
  display_name: 'Ananya Sethi',
  cover: null,
  is_former_member: false,
  available: true,
};
const HO_CP = { kind: 'homeowner' as const, name: 'Ritu Sharma', is_former_member: false };
const CATEGORY = { id: id(20), slug: 'interior-designer', name: 'Interior Designer' };
const LOCALITY = { id: id(21), slug: 'sector-56', name: 'Sector 56' };

function detail(over: Partial<ConversationDetail> = {}): ConversationDetail {
  return {
    id: CID,
    status: 'active',
    origin: 'enquiry',
    counterpart: PRO_CP,
    category: CATEGORY,
    locality: LOCALITY,
    last_message: null,
    last_message_at: at(5),
    unread_count: 1,
    can_send: true,
    has_open_consultation: false,
    created_at: at(60),
    enquiry_at: at(60),
    declined: null,
    reenquiry_after: null,
    read_only_reason: null,
    can_decline: false,
    counterpart_last_read_at: null,
    consultations: [],
    ...over,
  };
}
function msg(n: number, over: Partial<Message> = {}): Message {
  return {
    id: id(600 + n),
    kind: 'text',
    sender: 'counterpart',
    body: `Message ${n}`,
    call_link: null,
    system_event: null,
    attachments: [],
    hidden: false,
    hidden_state: null,
    reported_by_me: false,
    client_msg_id: null,
    created_at: at(60 - n),
    ...over,
  };
}
const FIRST = msg(0, {
  sender: 'me',
  body: 'Hello Ananya, we have a 3 BHK in Sector 56.',
  client_msg_id: id(700),
});

let onDetail: () => unknown;
let onPage: () => unknown;
let onPoll: () => unknown;
let onEarlier: () => unknown;
let onSend: (body: Record<string, unknown>) => unknown;
let onDecline: (body: unknown) => unknown;
let onFlags: () => unknown;
let onBoards: () => unknown;
let onShare: (boardId: string, body: unknown) => unknown;
const page = (data: Message[], next: string | null = null) => ({
  data,
  next_cursor: next,
  server_time: new Date().toISOString(),
});
const answer = (v: unknown) => (v instanceof Promise ? v : Promise.resolve(v));

beforeEach(() => {
  // The app is in front, as on the phone (the poll pauses in the background).
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  mockRequest.mockReset();
  mockPush.mockReset();
  mockNavigate.mockReset();
  mockReplace.mockReset();
  mockTrack.mockReset();
  mockFiles.clear();
  resetInbox();
  resetAppFlags();
  mockParams = { id: CID, from: 'M-01' };
  mockAuth.state = { kind: 'signed_in', me: HOMEOWNER };
  onDetail = () => detail();
  onPage = () => page([FIRST, msg(1)]);
  onPoll = () => page([]);
  onEarlier = () => page([]);
  onSend = (b) =>
    msg(90, {
      sender: 'me',
      body: (b.body as string) ?? null,
      client_msg_id: b.client_msg_id as string,
      created_at: new Date().toISOString(),
    });
  onDecline = () => detail();
  // Amendment A areas are off unless a test turns them on (as the server does by default).
  onFlags = () => Promise.reject(new Error('flags off'));
  onBoards = () => ({ data: [], next_cursor: null });
  onShare = () => Promise.reject(new Error('no share'));
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/app/flags') return answer(onFlags());
    if (path === '/boards?limit=50') return answer(onBoards());
    const share = /^\/boards\/([^/]+)\/shares$/.exec(path);
    if (share && opts?.method === 'POST') return answer(onShare(share[1]!, opts.body));
    const base = `/conversations/${CID}`;
    if (path === base) return answer(onDetail());
    if (path === `${base}/messages` && opts?.method === 'POST')
      return answer(onSend(opts.body as Record<string, unknown>));
    if (path === `${base}/messages`) return answer(onPage());
    if (path.startsWith(`${base}/messages?since=`)) return answer(onPoll());
    if (path.startsWith(`${base}/messages?cursor=`)) return answer(onEarlier());
    if (path === `${base}/read`) return Promise.resolve(undefined);
    if (path === `${base}/decline`) return answer(onDecline(opts?.body));
    if (path.startsWith('/conversations?')) {
      return Promise.resolve({
        data: [],
        next_cursor: null,
        meta: { unread_conversations: 0, new_total: null },
      });
    }
    return Promise.reject(new Error(`unexpected ${opts?.method ?? 'GET'} ${path}`));
  });
});

const netinfo = () =>
  jest.requireMock<{ __emit: (s: object) => void }>('@react-native-community/netinfo');
afterEach(() => {
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
  jest.useRealTimers();
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <ConversationRoute />
      </ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 15; i += 1) await Promise.resolve();
  });
};
const open = async () => {
  show();
  await flush();
};
const press = async (name: string | RegExp, role: 'button' | 'radio' | 'link' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
    await Promise.resolve();
  });
  await flush();
};
const type = (label: string | RegExp, text: string) =>
  act(() => {
    fireEvent.changeText(screen.getByLabelText(label), text);
  });
const sends = () =>
  mockRequest.mock.calls.filter(
    ([p, o]) => p === `/conversations/${CID}/messages` && o?.method === 'POST',
  );
const scrollUp = () =>
  act(() => {
    fireEvent.scroll(screen.getByTestId('thread'), {
      nativeEvent: {
        contentOffset: { y: 0 },
        contentSize: { height: 2000, width: 390 },
        layoutMeasurement: { height: 600, width: 390 },
      },
    });
  });

describe('mergeMessages', () => {
  it('keeps server order and drops the overlap of a poll', () => {
    const a = msg(1);
    const b = msg(2);
    expect(mergeMessages([a, b], [b, msg(3)]).map((m) => m.id)).toEqual([a.id, b.id, msg(3).id]);
  });
});

describe('M-02 homeowner', () => {
  it('default: header, thread, the enquiry-sent line, the read marker and conversation_opened', async () => {
    await open();
    expect(screen.getByText('Ananya Sethi')).toBeTruthy();
    expect(screen.getByText('Interior Designer')).toBeTruthy();
    expect(screen.getByText('Hello Ananya, we have a 3 BHK in Sector 56.')).toBeTruthy();
    expect(screen.getByText('Enquiry sent. Ananya has been notified.')).toBeTruthy();
    expect(screen.getByText('Message 1')).toBeTruthy();
    // The thread's messages are up to 60 minutes old, so in the first hour after midnight IST
    // the day line reads Yesterday.
    expect(screen.getAllByText(/^(Today|Yesterday)$/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Message Ananya')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share a call link' })).toBeNull();
    expect(mockRequest).toHaveBeenCalledWith(
      `/conversations/${CID}/read`,
      expect.objectContaining({ method: 'POST', body: { last_read_message_id: msg(1).id } }),
    );
    expect(mockTrack).toHaveBeenCalledWith(
      'conversation_opened',
      {
        conversation_id: CID,
        source_screen_id: 'M-01',
        unread_count: 1,
        viewer_role: 'homeowner',
        is_read_only: false,
      },
      'M-02',
    );
  });

  it('a deep link has no source screen', async () => {
    mockParams = { id: CID };
    await open();
    expect(mockTrack.mock.calls[0]![1]).toMatchObject({ source_screen_id: null });
  });

  it('loading: skeleton and a disabled composer', () => {
    onDetail = () => new Promise(() => undefined);
    show();
    expect(screen.getByLabelText('Message')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('gone: "This conversation isn\'t available" with Back to messages', async () => {
    onDetail = () => Promise.reject(apiError('NOT_FOUND', 404));
    await open();
    expect(screen.getByText("This conversation isn't available")).toBeTruthy();
    expect(
      screen.getByText('It may have been removed, or you may no longer have access.'),
    ).toBeTruthy();
    await press('Back to messages');
    expect(mockReplace).toHaveBeenCalledWith('/messages');
  });

  it('could not load: Try again reads again', async () => {
    onDetail = () => Promise.reject(apiError('INTERNAL', 503));
    await open();
    expect(screen.getByText("We couldn't load this conversation")).toBeTruthy();
    expect(screen.queryByText('Code: TVA-MSG-504')).toBeNull();
    onDetail = () => detail();
    await press('Try again');
    expect(screen.getByText('Message 1')).toBeTruthy();
  });

  it('no messages to show: the guard line', async () => {
    onPage = () => page([]);
    await open();
    expect(screen.getByText('No messages to show.')).toBeTruthy();
  });

  it('sends optimistically: "Sending", then "Sent", the draft cleared', async () => {
    let release: (v: unknown) => void = () => undefined;
    onSend = (b) =>
      new Promise((r) => {
        release = () =>
          r(
            msg(90, {
              sender: 'me',
              body: b.body as string,
              client_msg_id: b.client_msg_id as string,
              created_at: new Date().toISOString(),
            }),
          );
      });
    await open();
    type('Message Ananya', 'The living room faces east.');
    await press('Send');
    expect(screen.getByText('The living room faces east.')).toBeTruthy();
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.getByLabelText('Message Ananya').props.value).toBe('');
    expect(sends()[0]![1]!.body).toMatchObject({ body: 'The living room faces east.' });
    await act(async () => {
      release(null);
      await Promise.resolve();
    });
    await flush();
    expect(screen.queryByText('Sending')).toBeNull();
    // The first enquiry and the new message both read "Sent · {time}".
    expect(screen.getAllByText(/^Sent · /)).toHaveLength(2);
    expect(screen.getAllByText('The living room faces east.')).toHaveLength(1);
  });

  it('not sent: the bubble stays and a retry reuses the same client_msg_id', async () => {
    onSend = () => Promise.reject(new NetworkError('r', false));
    await open();
    type('Message Ananya', 'Is Saturday fine?');
    await press('Send');
    expect(screen.getByText('Not sent. Tap to retry.')).toBeTruthy();
    const firstId = (sends()[0]![1]!.body as { client_msg_id: string }).client_msg_id;
    onSend = (b) =>
      msg(91, { sender: 'me', body: b.body as string, client_msg_id: b.client_msg_id as string });
    await press('Not sent. Tap to retry.');
    expect((sends()[1]![1]!.body as { client_msg_id: string }).client_msg_id).toBe(firstId);
    expect(screen.queryByText('Not sent. Tap to retry.')).toBeNull();
  });

  it('message limit: the wait counts down, the draft stays and Send waits', async () => {
    onSend = () => Promise.reject(apiError('RATE_LIMITED', 429, { retry_after_s: 760 }));
    await open();
    type('Message Ananya', 'One more thing.');
    await press('Send');
    expect(
      screen.getByText(
        "You've sent a lot of messages in the last hour. You can send more in 12:40.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('declined while typing: the refusal with Edit returns the text', async () => {
    onSend = () => Promise.reject(apiError('CONVERSATION_CLOSED', 409, { reason: 'declined' }));
    await open();
    onDetail = () =>
      detail({
        status: 'declined',
        can_send: false,
        read_only_reason: 'declined',
        reenquiry_after: at(-60 * 24 * 20),
        declined: { reason_code: 'fully_booked', note: null, declined_at: at(1) },
      });
    onPoll = () =>
      page([
        msg(5, {
          kind: 'system',
          sender: 'system',
          body: null,
          system_event: { type: 'enquiry_declined', reason_code: 'fully_booked' },
          created_at: at(1),
        }),
      ]);
    type('Message Ananya', 'Can we start sooner?');
    await press('Send');
    expect(screen.getByText('This enquiry was closed before your message was sent.')).toBeTruthy();
    expect(
      screen.getByText('Ananya declined this enquiry. Reason: Fully booked right now.'),
    ).toBeTruthy();
    expect(
      screen.getByText(/^This enquiry is closed\. You can contact Ananya again from /),
    ).toBeTruthy();
    await press('Edit');
    expect(screen.queryByText('Can we start sooner?')).toBeNull();
  });

  it('links, numbers and hostile text stay plain text', async () => {
    onPage = () =>
      page([
        FIRST,
        msg(1, { body: 'The plan is at https://example.com/plan. Call 98765 43210.' }),
        msg(2, { body: '<script>alert(1)</script> **bold**' }),
      ]);
    await open();
    expect(
      screen.getByText('The plan is at https://example.com/plan. Call 98765 43210.'),
    ).toBeTruthy();
    expect(screen.getByText('<script>alert(1)</script> **bold**')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /example\.com/ })).toBeNull();
  });

  it('earlier messages: "Load earlier messages" asks by cursor and inserts above', async () => {
    onPage = () => page([msg(10), msg(11)], 'c1');
    onEarlier = () => page([msg(1)]);
    await open();
    expect(screen.queryByText('Message 1')).toBeNull();
    await press('Load earlier messages');
    expect(mockRequest).toHaveBeenCalledWith(
      `/conversations/${CID}/messages?cursor=c1`,
      expect.anything(),
    );
    expect(screen.getByText('Message 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
  });

  it('polls with since every 10 s and appends what arrived', async () => {
    // React and the API mock settle through microtasks; only the clock is fake.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    await open();
    onPoll = () => page([msg(20, { created_at: new Date().toISOString() })]);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(mockRequest.mock.calls.some(([p]) => p.includes('/messages?since='))).toBe(true);
    expect(screen.getByText('Message 20')).toBeTruthy();
  });

  it('arrival while scrolled up: nothing moves and the pill counts', async () => {
    // React and the API mock settle through microtasks; only the clock is fake.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    await open();
    scrollUp();
    onPoll = () => page([msg(21, { created_at: new Date().toISOString() })]);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('1 new message')).toBeTruthy();
    await press('1 new message');
    expect(screen.queryByText('1 new message')).toBeNull();
  });

  it('declined: the system line, the note and the footer with the date', async () => {
    onDetail = () =>
      detail({
        status: 'declined',
        can_send: false,
        read_only_reason: 'declined',
        reenquiry_after: at(-60 * 24 * 7),
        declined: {
          reason_code: 'other',
          note: 'I am moving my practice to Jaipur.',
          declined_at: at(2),
        },
      });
    onPage = () =>
      page([
        FIRST,
        msg(3, {
          kind: 'system',
          sender: 'system',
          body: null,
          system_event: { type: 'enquiry_declined', reason_code: 'other' },
        }),
      ]);
    await open();
    expect(screen.getByText('Ananya declined this enquiry. Reason: Other reason.')).toBeTruthy();
    expect(screen.getByText('Ananya: "I am moving my practice to Jaipur."')).toBeTruthy();
    expect(screen.queryByLabelText('Message Ananya')).toBeNull();
    await press('Find other professionals');
    expect(mockNavigate).toHaveBeenCalledWith('/');
    expect(mockTrack.mock.calls[0]![1]).toMatchObject({ is_read_only: true });
  });

  it('re-enquiry open: "Send a new enquiry" opens M-03', async () => {
    onDetail = () =>
      detail({
        status: 'declined',
        can_send: false,
        read_only_reason: 'declined',
        reenquiry_after: at(60),
        declined: { reason_code: 'fully_booked', note: null, declined_at: at(60 * 24 * 31) },
      });
    await open();
    expect(screen.getByText('You can send Ananya a new enquiry.')).toBeTruthy();
    await press('Send a new enquiry');
    expect(mockPush).toHaveBeenCalledWith('/messages/new/ananya-sethi');
  });

  it('closed, former member: no badge, no composer, the footer', async () => {
    onDetail = () =>
      detail({
        status: 'closed',
        can_send: false,
        read_only_reason: 'closed',
        counterpart: { ...PRO_CP, is_former_member: true },
      });
    await open();
    expect(screen.getByText('Former member')).toBeTruthy();
    expect(
      screen.getByText('This member has left Tatva. You can read earlier messages.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Message Ananya')).toBeNull();
  });

  it('counterpart unavailable: the reason is never shown', async () => {
    onDetail = () => detail({ can_send: false, read_only_reason: 'counterpart_unavailable' });
    await open();
    expect(
      screen.getByText("Ananya isn't available on Tatva right now. You can read earlier messages."),
    ).toBeTruthy();
  });

  it('not taking new enquiries: the banner, and the composer stays', async () => {
    onDetail = () => detail({ counterpart: { ...PRO_CP, available: false } });
    await open();
    expect(screen.getByText("Ananya isn't taking new enquiries right now")).toBeTruthy();
    expect(screen.getByText('You can continue this conversation.')).toBeTruthy();
    expect(screen.getByLabelText('Message Ananya')).toBeTruthy();
  });

  it('own account suspended: the banner with See details and the paused footer', async () => {
    onDetail = () => detail({ can_send: false, read_only_reason: 'account_suspended' });
    await open();
    expect(screen.getByText('Your account is suspended')).toBeTruthy();
    expect(
      screen.getByText(
        'You can read this conversation. Sending is paused while your account is suspended.',
      ),
    ).toBeTruthy();
    await press('See details');
    expect(mockPush).toHaveBeenCalledWith('/suspended');
  });

  it('offline: messages stay, Send waits, the draft is kept', async () => {
    await open();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    type('Message Ananya', 'Saved for later.');
    expect(
      screen.getByText("You're offline. Your message will stay here until you're back online."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect([...mockFiles.values()]).toContain('Saved for later.');
  });

  it('the draft comes back when the thread opens again', async () => {
    await open();
    type('Message Ananya', 'Half a thought');
    screen.unmount();
    await open();
    expect(screen.getByLabelText('Message Ananya').props.value).toBe('Half a thought');
  });

  it('the phone notice once, then "Send anyway" sends as typed', async () => {
    await open();
    type('Message Ananya', 'Call me on 98765 43210 after six.');
    await press('Send');
    expect(screen.getByText('Before you share a number')).toBeTruthy();
    expect(sends()).toHaveLength(0);
    await press('Send anyway');
    expect(sends()[0]![1]!.body).toMatchObject({ body: 'Call me on 98765 43210 after six.' });
  });

  it('a long press offers "Copy text"', async () => {
    await open();
    await act(async () => {
      fireEvent(screen.getByText('Message 1'), 'longPress');
      await Promise.resolve();
    });
    expect(screen.getByText('Message from Ananya')).toBeTruthy();
    await press('Copy text');
    expect(screen.getByText('Copied')).toBeTruthy();
  });

  it('a call link received: Join asks first and opens the app; Copy link confirms', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    onPage = () =>
      page([
        FIRST,
        msg(4, {
          kind: 'call_link',
          body: null,
          call_link: {
            url: 'https://meet.google.com/abc-defg-hij',
            host_label: 'Google Meet',
            replaced: false,
          },
        }),
        msg(5, { body: 'https://meet.google.com/typed-link' }),
      ]);
    await open();
    expect(screen.getByText('https://meet.google.com/typed-link')).toBeTruthy();
    await press(/^Join call/);
    expect(screen.getByText("You're leaving Tatva")).toBeTruthy();
    await press('Open Google Meet');
    expect(openURL).toHaveBeenCalledWith('https://meet.google.com/abc-defg-hij');
    await press('Copy link');
    expect(screen.getByText('Link copied')).toBeTruthy();
    openURL.mockRestore();
  });

  it('a link that cannot open says how to recover', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no app'));
    onPage = () =>
      page([
        msg(4, {
          kind: 'call_link',
          body: null,
          call_link: {
            url: 'https://us02web.zoom.us/j/84512067733',
            host_label: 'Zoom',
            replaced: false,
          },
        }),
      ]);
    await open();
    await press(/^Join call/);
    await press('Open Zoom');
    expect(
      screen.getByText("Couldn't open the link. Copy it and try in your browser."),
    ).toBeTruthy();
    openURL.mockRestore();
  });
});

describe('M-02 professional', () => {
  const ENQUIRY = msg(0, {
    body: 'Hello Meera, we have a 3 BHK in Sector 56 and want the kitchen redone.',
  });
  beforeEach(() => {
    mockAuth.state = { kind: 'signed_in', me: PRO };
    onDetail = () =>
      detail({ status: 'new', counterpart: HO_CP, can_decline: true, unread_count: 1 });
    onPage = () => page([ENQUIRY]);
  });

  it('new enquiry: the strip, Decline, the helper and "Reply to Ritu"', async () => {
    await open();
    expect(screen.getByText('Ritu Sharma')).toBeTruthy();
    expect(screen.getAllByText('Sector 56').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('New enquiry')).toBeTruthy();
    expect(screen.getByText('Interior Designer')).toBeTruthy();
    expect(screen.getByText(/^Received /)).toBeTruthy();
    expect(
      screen.getByText(
        'Keep the conversation on Tatva. Tatva never shows your phone number to anyone.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Replying accepts this enquiry. You can decline instead.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Reply to Ritu')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy();
    expect(screen.queryByText('Enquiry sent. Ritu has been notified.')).toBeNull();
    expect(mockTrack.mock.calls[0]![1]).toMatchObject({ viewer_role: 'professional' });
  });

  it('strip with neither trade nor area: the eyebrow and the time only', async () => {
    onDetail = () =>
      detail({
        status: 'new',
        counterpart: HO_CP,
        can_decline: true,
        category: null,
        locality: null,
      });
    await open();
    expect(screen.getByText('New enquiry')).toBeTruthy();
    expect(screen.queryByText('Interior Designer')).toBeNull();
  });

  it('first reply accepts: the strip collapses and Decline goes', async () => {
    await open();
    onDetail = () => detail({ status: 'active', counterpart: HO_CP });
    type('Reply to Ritu', 'Hello Ritu, thank you for writing.');
    await press('Send');
    expect(screen.getByText('Enquiry about Interior Designer, Sector 56')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    expect(
      screen.queryByText('Replying accepts this enquiry. You can decline instead.'),
    ).toBeNull();
    expect(screen.getByLabelText('Message Ritu')).toBeTruthy();
  });

  it('decline: reason, submit, the closed footer', async () => {
    await open();
    const declined = detail({
      status: 'declined',
      counterpart: HO_CP,
      can_send: false,
      read_only_reason: 'declined',
      declined: { reason_code: 'fully_booked', note: null, declined_at: at(0) },
    });
    onDecline = () => declined;
    onDetail = () => declined;
    onPoll = () =>
      page([
        msg(3, {
          kind: 'system',
          sender: 'system',
          body: null,
          system_event: { type: 'enquiry_declined', reason_code: 'fully_booked' },
          created_at: new Date().toISOString(),
        }),
      ]);
    await press('Decline');
    expect(screen.getByText('Decline this enquiry')).toBeTruthy();
    await press('Fully booked', 'radio');
    await press('Decline enquiry');
    expect(mockRequest).toHaveBeenCalledWith(
      `/conversations/${CID}/decline`,
      expect.objectContaining({
        method: 'POST',
        body: { reason_code: 'fully_booked' },
        screenId: 'M-02',
      }),
    );
    expect(
      screen.getByText('You declined this enquiry. Reason: Fully booked right now.'),
    ).toBeTruthy();
    expect(
      screen.getAllByText('You declined this enquiry. This conversation is closed.').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Message Ritu')).toBeNull();
  });

  it('decline after a reply elsewhere: the 409 answer', async () => {
    await open();
    onDecline = () => Promise.reject(apiError('DECLINE_NOT_ALLOWED', 409));
    await press('Decline');
    await press('Fully booked', 'radio');
    await press('Decline enquiry');
    expect(
      screen.getByText("You've already replied, so this enquiry can't be declined."),
    ).toBeTruthy();
  });

  it('send failed and sending quickly: the words and the same id on retry', async () => {
    onDetail = () => detail({ counterpart: HO_CP });
    onSend = () => Promise.reject(apiError('RATE_LIMITED', 429, { retry_after_s: 30 }));
    await open();
    type('Message Ritu', 'Also, please bring the drawing.');
    await press('Send');
    expect(screen.getByText('Not sent. Tap to try again')).toBeTruthy();
    expect(
      screen.getByText("You're sending messages quickly. Wait a moment and try again."),
    ).toBeTruthy();
  });

  it('the counter from 3,500 and the limit at 4,000', async () => {
    onDetail = () => detail({ counterpart: HO_CP });
    await open();
    type('Message Ritu', 'a'.repeat(3600));
    expect(screen.getByText('3,600 / 4,000')).toBeTruthy();
    type('Message Ritu', 'a'.repeat(4100));
    expect(screen.getByText('Messages can be up to 4,000 characters.')).toBeTruthy();
  });

  it('call link: the sheet sends a call_link and the card shows with Edit link', async () => {
    onDetail = () => detail({ counterpart: HO_CP });
    onSend = (b) =>
      msg(92, {
        sender: 'me',
        kind: 'call_link',
        body: null,
        client_msg_id: b.client_msg_id as string,
        call_link: { url: b.url as string, host_label: 'Google Meet', replaced: false },
        created_at: new Date().toISOString(),
      });
    await open();
    await press('Tools');
    await press(/^Share a call link/);
    await press('Paste');
    await press('Send link');
    expect(sends()[0]![1]!.body).toMatchObject({
      kind: 'call_link',
      url: 'https://meet.google.com/qzt-hbnm-vkd',
    });
    expect(screen.getByRole('button', { name: 'Edit link' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Join call/ })).toBeTruthy();
  });

  it('call link closed meanwhile: the sheet says so', async () => {
    onDetail = () => detail({ counterpart: HO_CP });
    onSend = () => Promise.reject(apiError('CONVERSATION_CLOSED', 409, { reason: 'closed' }));
    await open();
    await press('Tools');
    await press(/^Share a call link/);
    await press('Paste');
    await press('Send link');
    expect(screen.getAllByText('This conversation is closed.').length).toBeGreaterThan(0);
  });

  it('failed to load carries the code; gone says "no longer available"', async () => {
    onDetail = () => Promise.reject(apiError('INTERNAL', 503));
    await open();
    expect(screen.getByText('We could not load this conversation')).toBeTruthy();
    expect(screen.getByText('Code: TVA-MSG-504')).toBeTruthy();
    screen.unmount();
    onDetail = () => Promise.reject(apiError('NOT_FOUND', 404));
    await open();
    expect(screen.getByText('This conversation is no longer available.')).toBeTruthy();
    await press('All messages');
    expect(mockReplace).toHaveBeenCalledWith('/messages');
  });

  it('verification paused: the banner and an open composer', async () => {
    onDetail = () => detail({ counterpart: HO_CP });
    onPage = () =>
      page([
        ENQUIRY,
        msg(2, {
          kind: 'system',
          sender: 'system',
          body: null,
          system_event: { type: 'professional_unavailable' },
        }),
      ]);
    await open();
    expect(
      screen.getByText(
        "Your profile is hidden, so you won't receive new enquiries. This conversation stays open.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Message Ritu')).toBeTruthy();
  });

  it('former member (the homeowner left): the footer and no composer', async () => {
    onDetail = () =>
      detail({
        status: 'closed',
        can_send: false,
        read_only_reason: 'closed',
        counterpart: { ...HO_CP, is_former_member: true },
      });
    await open();
    expect(screen.getByText('Former member')).toBeTruthy();
    expect(
      screen.getByText('This person is no longer on Tatva. You can still read this conversation.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share a call link' })).toBeNull();
  });

  it('a re-enquiry after a decline reads as a new enquiry with the line', async () => {
    onPage = () =>
      page([
        ENQUIRY,
        msg(3, {
          kind: 'system',
          sender: 'system',
          body: null,
          system_event: { type: 'enquiry_reopened' },
        }),
        msg(4, { body: 'Hello again, are you free in December?' }),
      ]);
    await open();
    expect(screen.getByText('Ritu sent a new enquiry.')).toBeTruthy();
    expect(screen.getByText('New enquiry')).toBeTruthy();
  });
});

describe('M-02 block and report (P10, phase 5.6)', () => {
  let onReport: (body: Record<string, unknown>) => unknown;
  let onBlock: (body: Record<string, unknown>) => unknown;
  beforeEach(() => {
    onReport = () => ({ report_id: id(800), status: 'open' });
    onBlock = () => ({
      blocked_user_id: id(10),
      created_at: at(0),
      blocked_user: {
        user_id: id(10),
        display_name: 'Ananya Sethi',
        is_professional: true,
        avatar: null,
        blocked_at: at(0),
      },
    });
    const base = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path, opts) => {
      if (path === '/reports') return answer(onReport(opts?.body as Record<string, unknown>));
      if (path === '/blocks') return answer(onBlock(opts?.body as Record<string, unknown>));
      return base(path, opts);
    });
  });
  const calls = (path: string) => mockRequest.mock.calls.filter(([p]) => p === path);

  it('the header overflow opens A-22 for the person and reports them by conversation', async () => {
    await open();
    await press('More options');
    expect(screen.getByText('View profile')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Block or report'));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Report Ananya'));
      await Promise.resolve();
    });
    await press('Spam', 'radio');
    await press('Send report');
    const [[, opts]] = calls('/reports') as [[string, RequestOpts & { idempotencyKey?: string }]];
    expect(opts.body).toEqual({
      target_type: 'user',
      conversation_id: CID,
      reason: 'spam',
      source_screen_id: 'M-02',
    });
    expect(opts.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByText('Thanks. Our team will review this.')).toBeTruthy();
  });

  it('blocks from the overflow: the toast, then the thread refreshes', async () => {
    await open();
    await press('More options');
    await act(async () => {
      fireEvent.press(screen.getByText('Block or report'));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Block Ananya'));
      await Promise.resolve();
    });
    const detailsBefore = calls(`/conversations/${CID}`).length;
    onDetail = () => detail({ can_send: false, read_only_reason: 'blocked' });
    await press('Block Ananya');
    expect(calls('/blocks')[0]![1]).toMatchObject({
      method: 'POST',
      body: { conversation_id: CID, source_screen_id: 'M-02' },
    });
    expect(screen.getByText("Blocked. You won't get messages from Ananya.")).toBeTruthy();
    expect(screen.queryByText('Undo')).toBeNull();
    expect(calls(`/conversations/${CID}`).length).toBeGreaterThan(detailsBefore);
    expect(screen.getByText("You can't message this person.")).toBeTruthy();
  });

  it('a long press on their message offers "Report message" with the quote', async () => {
    await open();
    act(() => {
      fireEvent(screen.getByText('Message 1'), 'longPress');
    });
    await press('Report message');
    expect(screen.getByText('Report this message')).toBeTruthy();
    expect(screen.getAllByText('Message 1').length).toBeGreaterThan(1);
    await press('Abuse or harassment', 'radio');
    await press('Send report');
    expect(calls('/reports')[0]![1]?.body).toEqual({
      target_type: 'message',
      target_id: id(601),
      reason: 'abuse',
      source_screen_id: 'M-02',
    });
  });

  it("a long press on one's own message offers Copy only", async () => {
    await open();
    act(() => {
      fireEvent(screen.getByText('Hello Ananya, we have a 3 BHK in Sector 56.'), 'longPress');
    });
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.queryByText('Report message')).toBeNull();
  });

  it('shows the blocked footer for both people and no composer (SAFETY-003)', async () => {
    onDetail = () => detail({ can_send: false, read_only_reason: 'blocked' });
    await open();
    expect(screen.getByText("You can't message this person.")).toBeTruthy();
    expect(screen.queryByLabelText(/Message Ananya/)).toBeNull();
  });

  it('a send refused with BLOCKED keeps the draft and reads the conversation again', async () => {
    onSend = () => Promise.reject(apiError('BLOCKED', 403));
    await open();
    const before = calls(`/conversations/${CID}`).length;
    onDetail = () => detail({ can_send: false, read_only_reason: 'blocked' });
    type(/Message Ananya/, 'Are you there?');
    await press('Send');
    expect(calls(`/conversations/${CID}`).length).toBeGreaterThan(before);
    expect(screen.getByText("You can't message this person.")).toBeTruthy();
  });

  it("shows a held message as under review and the reporter's line (SRS C-27)", async () => {
    onPage = () =>
      page([
        FIRST,
        msg(1, { hidden: true, hidden_state: 'under_review', body: null, reported_by_me: true }),
      ]);
    await open();
    expect(screen.getByText('This message is under review.')).toBeTruthy();
    expect(screen.getByText('You reported this message.')).toBeTruthy();
  });

  it('offers no overflow for a former member', async () => {
    onDetail = () => detail({ counterpart: { ...PRO_CP, is_former_member: true } });
    await open();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });
});

describe('M-02 composer menus (Amendment A, D-NG-21 to D-NG-24)', () => {
  const B1 = id(800);
  const B2 = id(801);
  const board = (n: string, boardId: string, items: number) => ({
    id: boardId,
    name: n,
    room_type: 'living',
    cover: null,
    cover_kind: 'auto',
    cover_swatches: [],
    thumbs: [],
    item_count: items,
    tag: null,
    last_edited_at: at(10),
  });
  const BOARDS_ON = { canvas: false, boards: true, canvas_prefs: false, ai: false };
  const boardsOn = () => {
    onFlags = () => BOARDS_ON;
    onBoards = () => ({
      data: [board('Living room, Sector 56', B1, 9), board('Kitchen', B2, 0)],
      next_cursor: null,
    });
  };
  const shares = () =>
    mockRequest.mock.calls.filter(([p, o]) => p.endsWith('/shares') && o?.method === 'POST');
  const menuRow = (name: RegExp) => screen.queryByRole('button', { name });

  describe('homeowner', () => {
    it('boards off: no menu button, the field and Send only', async () => {
      await open();
      expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
      expect(screen.getByLabelText('Message Ananya')).toBeTruthy();
    });

    it('boards on: the plus opens "Add to this conversation" with Share a board only', async () => {
      boardsOn();
      await open();
      await press('More actions');
      expect(screen.getByText('Add to this conversation')).toBeTruthy();
      expect(menuRow(/^Share a board, Ananya can view it, not change it\.$/)).toBeTruthy();
      expect(menuRow(/^Share a call link/)).toBeNull();
    });

    it('board picker loading: three row skeletons', async () => {
      boardsOn();
      onBoards = () => new Promise(() => undefined);
      await open();
      await press('More actions');
      await press(/^Share a board/);
      expect(screen.getByText('Choose a board')).toBeTruthy();
      expect(screen.getByTestId('board-picker-loading')).toBeTruthy();
    });

    it('board picker empty: "no boards yet" and a way to Canvas', async () => {
      boardsOn();
      onBoards = () => ({ data: [], next_cursor: null });
      await open();
      await press('More actions');
      await press(/^Share a board/);
      expect(screen.getByText('You have no boards yet.')).toBeTruthy();
      expect(screen.getByText('Make one in Canvas, then share it here.')).toBeTruthy();
      await press('Go to Canvas');
      expect(mockNavigate).toHaveBeenCalledWith('/canvas');
      expect(screen.queryByText('Choose a board')).toBeNull();
    });

    it('board picker error: Try again reads the boards again', async () => {
      boardsOn();
      let fail = true;
      onBoards = () =>
        fail
          ? Promise.reject(apiError('INTERNAL', 503))
          : { data: [board('Kitchen', B2, 0)], next_cursor: null };
      await open();
      await press('More actions');
      await press(/^Share a board/);
      expect(screen.getByText("We couldn't load your boards.")).toBeTruthy();
      fail = false;
      await press('Try again');
      expect(screen.getByRole('radio', { name: 'Kitchen, 0 items' })).toBeTruthy();
    });

    it('sends a board: the share is posted and the card arrives in the thread', async () => {
      boardsOn();
      onShare = () => ({});
      const CARD_MSG = msg(95, {
        kind: 'board',
        sender: 'me',
        body: null,
        card: {
          board_id: B1,
          title: 'Living room, Sector 56',
          item_count: 9,
          room_type: 'living',
          cover: null,
          share_id: id(900),
          state: 'active',
        },
        created_at: new Date().toISOString(),
      });
      await open();
      await press('More actions');
      await press(/^Share a board/);
      // Nothing is sent until a board is chosen and confirmed.
      expect(screen.queryByRole('button', { name: 'Send board' })).toBeNull();
      await press('Living room, Sector 56, 9 items', 'radio');
      expect(screen.getByRole('radio', { name: 'Living room, Sector 56, 9 items' })).toBeChecked();
      onPoll = () => page([CARD_MSG]);
      await press('Send board');
      expect(shares()).toHaveLength(1);
      expect(shares()[0]![0]).toBe(`/boards/${B1}/shares`);
      expect(shares()[0]![1]!.body).toEqual({ kind: 'conversation', conversation_id: CID });
      expect(screen.getByText('Board shared with Ananya Sethi')).toBeTruthy();
      expect(screen.queryByText('Choose a board')).toBeNull();
      expect(screen.getByText('Living room, Sector 56')).toBeTruthy();
    });

    it('a refused share says why and keeps the sheet open', async () => {
      boardsOn();
      onShare = () =>
        Promise.reject(apiError('BOARD_SHARE_TARGET_INVALID', 422, { reason: 'closed' }));
      await open();
      await press('More actions');
      await press(/^Share a board/);
      await press('Kitchen, 0 items', 'radio');
      await press('Send board');
      expect(screen.getByText('This conversation is closed.')).toBeTruthy();
      expect(screen.getByText('Choose a board')).toBeTruthy();
    });

    it('a failed share shows the B-05 line', async () => {
      boardsOn();
      onShare = () => Promise.reject(apiError('INTERNAL', 503));
      await open();
      await press('More actions');
      await press(/^Share a board/);
      await press('Kitchen, 0 items', 'radio');
      await press('Send board');
      expect(
        screen.getByText("We couldn't send the board. Check your connection and try again."),
      ).toBeTruthy();
    });
  });

  describe('professional', () => {
    beforeEach(() => {
      mockAuth.state = { kind: 'signed_in', me: PRO };
      onDetail = () => detail({ counterpart: HO_CP });
    });

    it('the circle-plus "Tools" replaces the call link button', async () => {
      await open();
      expect(screen.getByRole('button', { name: 'Tools' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Share a call link' })).toBeNull();
    });

    it('boards off: Tools holds the call link only, and no Tatva AI draft rows', async () => {
      await open();
      await press('Tools');
      expect(screen.getByText('Add to this conversation')).toBeTruthy();
      expect(menuRow(/^Share a call link, Paste a Google Meet or Zoom link$/)).toBeTruthy();
      expect(menuRow(/^Share a board/)).toBeNull();
      expect(screen.queryByText(/^Draft a /)).toBeNull();
    });

    it('Tatva AI on still draws no Tatva AI rows: drafting is not built', async () => {
      onFlags = () => ({ ...BOARDS_ON, ai: true });
      await open();
      await press('Tools');
      expect(screen.queryByText('Draft a client brief')).toBeNull();
      expect(screen.queryByText('Draft a quotation')).toBeNull();
      expect(screen.queryByText('Draft a client update')).toBeNull();
    });

    it('boards on: Share a board opens the picker', async () => {
      boardsOn();
      await open();
      await press('Tools');
      expect(menuRow(/^Share a board, Choose one of your boards$/)).toBeTruthy();
      await press(/^Share a board/);
      expect(screen.getByRole('radio', { name: 'Living room, Sector 56, 9 items' })).toBeTruthy();
    });

    it('a new enquiry: the board row waits for the first reply', async () => {
      boardsOn();
      onDetail = () => detail({ status: 'new', counterpart: HO_CP, can_decline: true });
      await open();
      await press('Tools');
      expect(menuRow(/^Share a board/)).toBeDisabled();
      expect(screen.getByText('You can share a board after your first reply.')).toBeTruthy();
      expect(menuRow(/^Share a call link/)).toBeTruthy();
    });
  });
});
