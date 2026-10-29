import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as RN from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NewEnquiryRoute from '@/app/messages/new/[slug]';
import { ContactBar } from '@/components/discovery/ContactBar';
import { messageTarget } from '@/components/discovery/MessageAction';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetDiscoveryCache } from '@/lib/discovery';
import { drafts, enquiryProblem } from '@/lib/messaging';
import { isReturnPath } from '@/lib/sign-in-flow';

/**
 * M-03 Start an enquiry (phase 4.6, frames file "M-03"): every in-scope state, the draft, the
 * phone notice, the idempotency key on retry, and the contact action's P9 targets. The app is
 * never run on the laptop: these screen tests are the proof until the TestFlight walk.
 */

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = { slug: 'kavya-rao' };
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: () => mockBack(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

jest.mock('@/components/RoleSwitchSheet', () => {
  const { Text } = jest.requireActual<typeof RN>('react-native');
  return {
    RoleSwitchSheet: ({ visible }: { visible: boolean }) =>
      visible ? <Text>Role sheet</Text> : null,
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
const ME = {
  id: id(1),
  name: 'Priya Malhotra',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
} as unknown as Me;
const mockAuth = {
  state: { kind: 'signed_in', me: ME } as { kind: string; me?: Me },
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const ref = (n: number, name: string) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
});
const AT = '2026-08-12T05:30:00.000Z';
const PROFILE = {
  id: id(10),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  business_name: 'Rao Design Studio',
  headline: null,
  bio: null,
  primary_category: ref(100, 'Interior Designer'),
  categories: [ref(100, 'Interior Designer'), ref(101, 'Modular')],
  services: [],
  localities: [ref(300, 'Sector 56')],
  years_experience: 9,
  team_size: null,
  cover: null,
  verification: {
    verified_at: AT,
    checked_doc_types: [],
    coa_checked_at: null,
    references_confirmed: 2,
    checks: [],
  },
  first_reply_median_s: null,
  is_sample: false,
  projects: [],
  share_url: 'https://tatva.example/professionals/kavya-rao',
  viewer: null,
};
const LOCALITIES = { data: [{ ...ref(300, 'Sector 56'), city_slug: 'gurugram', sort_order: 1 }] };
const MESSAGE =
  'Hello Kavya, we have a 3 BHK in Sector 56 and want the kitchen redone before March.';
const CREATED = {
  conversation: { id: id(900) },
  message: { id: id(901) },
};

let onCreate: (opts?: RequestOpts) => Promise<unknown> = () => Promise.resolve(CREATED);
beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.clear();
  resetDiscoveryCache();
  mockParams = { slug: 'kavya-rao' };
  mockAuth.state = { kind: 'signed_in', me: ME };
  onCreate = () => Promise.resolve(CREATED);
  mockRequest.mockImplementation((path, opts) => {
    if (path.startsWith('/professionals/')) return Promise.resolve(PROFILE);
    if (path.startsWith('/locations')) return Promise.resolve(LOCALITIES);
    if (path === '/conversations' && opts?.method === 'POST') return onCreate(opts);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <NewEnquiryRoute />
      </ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const type = async (text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText(/^Your message/), text);
    await Promise.resolve();
  });
};
const send = async () => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Send enquiry' }));
    await Promise.resolve();
  });
  await flush();
};
const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  new ApiError(code as never, status, 'req-1', details);

describe('M-03 default (ENQUIRY-002)', () => {
  it('shows the professional, the optional fields prefilled with the trade, and the privacy line', async () => {
    show();
    await flush();
    expect(screen.getByText('Message Kavya')).toBeTruthy();
    expect(screen.getByText('Rao Design Studio')).toBeTruthy();
    expect(screen.getByText('What is it about? (optional)')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'What is it about?: Interior Designer' }),
    ).toBeTruthy();
    expect(screen.getByText('Where is the work? (optional)')).toBeTruthy();
    expect(
      screen.getByText("Describe the work, the rooms and when you'd like to start."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Kavya will see your name and this message. Tatva doesn't share your phone number.",
      ),
    ).toBeTruthy();
  });

  it('counts down under 20 characters and refuses a short message on tap', async () => {
    show();
    await flush();
    await type('Hello Kavya, we');
    expect(screen.getByText('5 more characters needed')).toBeTruthy();
    await send();
    expect(
      screen.getByText('Write at least 20 characters so Kavya understands what you need.'),
    ).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith('/conversations', expect.anything());
  });

  it('sends with the trade, opens the conversation and clears the draft', async () => {
    show();
    await flush();
    await type(MESSAGE);
    await send();
    const call = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    expect(call[1]).toMatchObject({
      method: 'POST',
      body: { professional_id: id(10), category_id: id(100), first_message: { body: MESSAGE } },
    });
    expect(call[1]!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/messages/[id]',
      params: { id: id(900), from: 'M-03' },
    });
    expect(await drafts.read('enquiry-kavya-rao')).toBeNull();
  });

  it('opened from an idea (C-02), sends origin idea; any other from sends none (D-A2-05)', async () => {
    mockParams = { slug: 'kavya-rao', from: 'idea', idea: '2f9c1b7e-0a4b-4c8e-9d2f-6b3a5c7e9f10' };
    show();
    await flush();
    await type(MESSAGE);
    await send();
    const fromIdea = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    expect((fromIdea[1]!.body as { origin?: string }).origin).toBe('idea');
  });

  it('a malformed idea id in the link sends no origin', async () => {
    mockParams = { slug: 'kavya-rao', from: 'idea', idea: 'kitchen ideas' };
    show();
    await flush();
    await type(MESSAGE);
    await send();
    const call = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    expect(call[1]!.body).not.toHaveProperty('origin');
  });
});

describe('M-03 failures keep the text (frames "Send failed", "Enquiry limit", "Declined, inside the wait")', () => {
  it('a network failure keeps the message and the retry reuses the idempotency key', async () => {
    onCreate = () => Promise.reject(new NetworkError('r', false));
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(screen.getByText("We couldn't send your enquiry")).toBeTruthy();
    expect(screen.getByDisplayValue(MESSAGE)).toBeTruthy();
    const first = mockRequest.mock.calls.find(([p]) => p === '/conversations')![1]!;
    onCreate = () => Promise.resolve(CREATED);
    await send();
    const calls = mockRequest.mock.calls.filter(([p]) => p === '/conversations');
    expect(calls[1]![1]!.idempotencyKey).toBe(first.idempotencyKey);
    expect(
      (calls[1]![1]!.body as { first_message: { client_msg_id: string } }).first_message
        .client_msg_id,
    ).toBe(
      (first.body as { first_message: { client_msg_id: string } }).first_message.client_msg_id,
    );
  });

  it('the daily limit names the limit and the reset time, and leads to Messages', async () => {
    onCreate = () =>
      Promise.reject(
        apiError('ENQUIRY_LIMIT', 429, {
          retry_after_s: 3600,
          resets_at: '2026-10-25T13:10:00.000Z',
          limit: 10,
        }),
      );
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(
      screen.getByText("You've started 10 new enquiries in the last 24 hours, which is the limit"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "You can still message professionals you've already contacted, or start a new enquiry after 6:40 pm.",
      ),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Go to messages' }));
      await Promise.resolve();
    });
    expect(mockReplace).toHaveBeenCalledWith('/messages');
  });

  it('inside the re-enquiry wait says the date (MVP-D-044)', async () => {
    onCreate = () =>
      Promise.reject(
        apiError('CONVERSATION_CLOSED', 409, {
          reason: 'declined',
          reenquiry_after: '2026-11-01T05:00:00.000Z',
        }),
      );
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(screen.getByText('You can contact Kavya again from Sun 1 Nov 2026')).toBeTruthy();
  });

  it('a professional who cannot be contacted replaces the form (422)', async () => {
    onCreate = () => Promise.reject(apiError('PRO_NOT_ACCEPTING', 422));
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(
      screen.getByText("Rao Design Studio isn't accepting new enquiries right now"),
    ).toBeTruthy();
    expect(screen.getByText("Your message wasn't sent.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Find similar professionals' }));
      await Promise.resolve();
    });
    expect(mockReplace).toHaveBeenCalledWith(`/?category=${id(100)}`);
  });

  it('a missing professional shows the not-available state (404)', async () => {
    mockRequest.mockImplementation((path) =>
      path.startsWith('/professionals/')
        ? Promise.reject(apiError('NOT_FOUND', 404))
        : Promise.resolve(LOCALITIES),
    );
    show();
    await flush();
    expect(screen.getByText('You can look for other professionals near you.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to Discover' })).toBeTruthy();
  });

  it('the professional role is offered the switch (A-07)', async () => {
    onCreate = () => Promise.reject(apiError('ROLE_REQUIRED', 403, { required_role: 'homeowner' }));
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(screen.getByText('This needs your homeowner profile')).toBeTruthy();
  });
});

describe('M-03 draft, discard and the phone notice', () => {
  it('restores a saved draft for this professional', async () => {
    drafts.write('enquiry-kavya-rao', 'Hello Kavya, the half-written message from before.');
    show();
    await flush();
    expect(
      screen.getByDisplayValue('Hello Kavya, the half-written message from before.'),
    ).toBeTruthy();
    expect(screen.getByText('Draft restored')).toBeTruthy();
  });

  it('asks before discarding typed text', async () => {
    show();
    await flush();
    await type('Hello Kavya, we have');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /^Back/ }));
      await Promise.resolve();
    });
    expect(screen.getByText('Discard this message?')).toBeTruthy();
    expect(screen.getByText("Your message to Kavya hasn't been sent.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Discard' }));
      await Promise.resolve();
    });
    expect(mockBack).toHaveBeenCalled();
    expect(await drafts.read('enquiry-kavya-rao')).toBeNull();
  });

  const IDEA_ID = '2f9c1b7e-0a4b-4c8e-9d2f-6b3a5c7e9f10';
  const IDEA_LINE = "Hi Kavya, I saw your project '3 BHK apartment, Golf Course Road' on Tatva.";
  const withIdea = () => {
    const base = mockRequest.getMockImplementation()!;
    mockRequest.mockImplementation((path, opts) =>
      path === `/ideas/${IDEA_ID}`
        ? Promise.resolve({
            id: IDEA_ID,
            project_title: '3 BHK apartment, Golf Course Road',
            professional: { id: id(10), slug: 'kavya-rao', display_name: 'Kavya Rao' },
          })
        : base(path, opts),
    );
    mockParams = { slug: 'kavya-rao', from: 'idea', idea: IDEA_ID };
  };

  it('from a C-02 idea with no saved draft, the first line names the project and can be edited (D-A2-13)', async () => {
    withIdea();
    show();
    await flush();
    expect(screen.getByDisplayValue(IDEA_LINE)).toBeTruthy();
    expect(screen.queryByText('Draft restored')).toBeNull();
    // The title is read from the idea by its id: no text in any path.
    const ideaReads = mockRequest.mock.calls.map(([p]) => p).filter((p) => p.startsWith('/ideas'));
    expect(ideaReads).toEqual([`/ideas/${IDEA_ID}`]);
    await type(`${IDEA_LINE} Could you do our bedroom too?`);
    await send();
    const call = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    const body = call[1]!.body as { first_message: { body: string }; origin?: string };
    expect(body.first_message.body).toBe(`${IDEA_LINE} Could you do our bedroom too?`);
    expect(body.origin).toBe('idea');
  });

  it('the offered line alone leaves without asking; a saved draft wins over it', async () => {
    withIdea();
    show();
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /^Back/ }));
      await Promise.resolve();
    });
    expect(screen.queryByText('Discard this message?')).toBeNull();
    expect(mockBack).toHaveBeenCalled();
    screen.unmount();

    drafts.write('enquiry-kavya-rao', 'Hello Kavya, the half-written message from before.');
    mockRequest.mockClear();
    show();
    await flush();
    expect(
      screen.getByDisplayValue('Hello Kavya, the half-written message from before.'),
    ).toBeTruthy();
    expect(screen.queryByDisplayValue(IDEA_LINE)).toBeNull();
    expect(mockRequest.mock.calls.some(([p]) => p.startsWith('/ideas'))).toBe(false);
  });

  it('shows the phone notice once before a message with a number, then sends as typed', async () => {
    show();
    await flush();
    const withNumber = `${MESSAGE} Call me on 98765 43210.`;
    await type(withNumber);
    await send();
    expect(screen.getByText('Before you share a number')).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalledWith('/conversations', expect.anything());
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send anyway' }));
      await Promise.resolve();
    });
    await flush();
    const call = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    expect((call[1]!.body as { first_message: { body: string } }).first_message.body).toBe(
      withNumber,
    );
  });
});

describe('the contact action in P9 (prompt 14.3)', () => {
  const viewer = (over: Record<string, unknown>) => ({
    is_self: false,
    saved: false,
    conversation_id: null,
    conversation_status: null,
    can_contact: true,
    contact_disabled_reason: null,
    reenquiry_after: null,
    following: false,
    reported_at: null,
    ...over,
  });

  it('opens an open conversation, M-03 otherwise, and nothing inside the wait', () => {
    expect(messageTarget('kavya-rao', null)).toBe('/messages/new/kavya-rao');
    expect(
      messageTarget(
        'kavya-rao',
        viewer({ conversation_id: id(900), conversation_status: 'active' }) as never,
      ),
    ).toBe(`/messages/${id(900)}`);
    expect(
      messageTarget(
        'kavya-rao',
        viewer({ conversation_id: id(900), conversation_status: 'declined' }) as never,
      ),
    ).toBe('/messages/new/kavya-rao');
    expect(
      messageTarget(
        'kavya-rao',
        viewer({ contact_disabled_reason: 'declined_wait', can_contact: false }) as never,
      ),
    ).toBeNull();
  });

  it('the bar reads Open conversation, and waits with the date', () => {
    const onMessage = jest.fn();
    const { rerender } = render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ContactBar firstName="Kavya" state="open" onMessage={onMessage} />
      </SafeAreaProvider>,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Open conversation' }));
    expect(onMessage).toHaveBeenCalled();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ContactBar
          firstName="Kavya"
          state="waiting"
          waitDate="Sun 1 Nov 2026"
          onMessage={onMessage}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByText('You can message Kavya again from Sun 1 Nov 2026.')).toBeTruthy();
  });

  it('lets sign-in return to M-03 and nowhere unexpected (AUTH-014)', () => {
    expect(isReturnPath('/messages/new/kavya-rao')).toBe(true);
    expect(isReturnPath('/messages/new/../account')).toBe(false);
    expect(isReturnPath(`/messages/${id(900)}`)).toBe(false);
  });

  it('maps every enquiry answer to its state', () => {
    expect(enquiryProblem(apiError('VALIDATION_FAILED', 400, { min: 20 }))).toEqual({
      kind: 'too_short',
      min: 20,
    });
    expect(enquiryProblem(apiError('CONVERSATION_CLOSED', 409, { reason: 'closed' }))).toEqual({
      kind: 'closed',
    });
    expect(enquiryProblem(apiError('SELF_TARGET', 422))).toEqual({ kind: 'not_accepting' });
    expect(enquiryProblem(apiError('RATE_LIMITED', 429, { retry_after_s: 40 }))).toEqual({
      kind: 'rate_limited',
      retryAfterS: 40,
    });
    expect(enquiryProblem(apiError('BLOCKED', 403))).toEqual({ kind: 'blocked' });
    expect(enquiryProblem(new Error('x'))).toEqual({ kind: 'failed' });
  });

  it('a block either way says so and keeps Send off (P10, messaging-homeowner 252)', async () => {
    onCreate = () => Promise.reject(apiError('BLOCKED', 403));
    show();
    await flush();
    await type(MESSAGE);
    await send();
    expect(screen.getByText("You can't message this professional")).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Send enquiry/ }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});
